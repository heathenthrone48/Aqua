'use strict';

const get = id => document.getElementById(id);
const status = get('status');
const day = get('day');
const queue = get('dispatch');
const orders = get('orders');
const indiaDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
});
const indiaTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit'
});
const price = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const stages = [['new', 'New'], ['packing', 'Packing'], ['out', 'Out'], ['done', 'Done'], ['declined', 'Declined']];
const stageNames = { new: 'New', packing: 'Packing', out: 'Out for delivery', done: 'Delivered', declined: 'Declined' };
const emptyStage = {
  new: 'No new orders', packing: 'Nothing to pack', out: 'No orders out for delivery',
  done: 'No delivered orders', declined: 'No declined orders'
};
const orderIdPattern = /^[A-Za-z0-9_-]{3,80}$/;
const requestedOrder = new URLSearchParams(location.hash.slice(1)).get('order');
let focusedOrder = orderIdPattern.test(requestedOrder || '') ? requestedOrder : '';
let historyMode = false;
let selectedStage = 'new';
let orderList = [];
let lastSync = null;
let lastView = '';
let viewError = '';
const expanded = new Set();
const pendingOrders = new Set();

const markedOrders = new Set();
const openGroups = new Set();
let selectMode = false;
let visibleGroups = 1;
let overdueFirst = true;
let expandEverything = false;
let sheetRequest = null;
let compactMode = false;
let recentAcceptance = null;
let undoTimer;
let undoPending = false;
const packingPending = new Map();
const packingControls = new WeakMap();
let mutationVersion = 0;

function showStage(stage) {
  const changed = selectedStage !== stage;
  if (changed) resetQueueSelection();
  selectedStage = stage;
  renderBoard();
  if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    orders.getAnimations().forEach(animation => animation.cancel());
    orders.animate([{ opacity: 0.65, transform: 'translateY(4px)' },
      { opacity: 1, transform: 'translateY(0)' }], { duration: 150, easing: 'ease-out' });
  }
}
try { compactMode = localStorage.getItem('dispatch-compact') === 'true'; } catch {}

function orderStage(order) {
  if (!order.decision) return 'new';
  return order.decision === 'declined' ? 'declined' : order.stage || 'packing';
}

function renderBoard() {
  const counts = Object.fromEntries(stages.map(([key]) => [key, 0]));
  for (const order of orderList) counts[orderStage(order)]++;
  for (const button of get('stages').children) {
    const key = button.dataset.stage;
    button.firstElementChild.textContent = counts[key];
    button.setAttribute('aria-label', stageNames[key] + ', ' + counts[key] + (counts[key] === 1 ? ' order' : ' orders'));
    button.setAttribute('aria-pressed', String(key === selectedStage));
  }
  const visible = focusedOrder ? orderList : orderList.filter(order => orderStage(order) === selectedStage);
  const oldFocus = document.activeElement?.closest('#orders article');
  const focusKey = document.activeElement?.dataset.focus;
  get('stages').dataset.active = selectedStage;
  const packingView = !focusedOrder && selectedStage === 'packing';
  document.body.classList.toggle('packing-view', packingView && !historyMode && !queue.hidden);
  renderAcceptanceFeedback();
  const actionable = !focusedOrder && !historyMode && selectedStage === 'new';
  if (actionable && visible.length) renderLiveQueue(visible);
  else {
    renderQueueTools([]);
    const boxes = packingView || visible.some(order => focusedOrder && orderStage(order) === 'packing');
    if (boxes && visible.length) {
      const byCustomer = new Map();
      for (const order of visible) {
        const key = historyMode || focusedOrder ? order.id : groupingKey(order);
        if (!byCustomer.has(key)) byCustomer.set(key, []);
        byCustomer.get(key).push(order);
      }
      orders.replaceChildren(...Array.from(byCustomer.values(), packingCard));
    } else orders.replaceChildren(...visible.map(orderCard));
  }
  if (!visible.length && viewError) orders.append(element('p', viewError, 'empty'));
  else if (!visible.length && lastSync) {
    orders.append(element('p', emptyStage[selectedStage] + (historyMode ? ' on this date.' : '.'), 'empty'));
  }
  if (oldFocus && focusKey) {
    const matchingCard = Array.from(orders.children).find(card => card.dataset.order === oldFocus.dataset.order);
    const target = matchingCard && Array.from(matchingCard.querySelectorAll('[data-focus]'))
      .find(node => node.dataset.focus === focusKey && !node.disabled);
    const fallback = focusedOrder ? get('close-order') : get('stages').querySelector('[aria-pressed="true"]');
    (target || fallback)?.focus({ preventScroll: true });
  }
}

for (const [key, label] of stages) {
  const button = element('button');
  button.type = 'button';
  button.dataset.stage = key;
  button.append(element('span', '0', 'stage-count'), element('span', label, 'stage-label'));
  button.onclick = () => showStage(key);
  get('stages').append(button);
}
let requestVersion = 0;
let sessionVersion = 0;
let googleReady;
let googleClientId;
let installPrompt;
let signingIn = false;

function today() {
  const parts = Object.fromEntries(indiaDate.formatToParts().map(part => [part.type, part.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

async function api(path, data) {
  const options = { cache: 'no-store' };
  if (data !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Could not complete the request.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function showLogin(message) {
  sessionVersion++;
  requestVersion++;
  orderList = [];
  packingPending.clear();
  pendingOrders.clear();
  expanded.clear();
  resetQueueSelection();
  clearRecentAcceptance();
  document.body.classList.remove('packing-view');
  if (get('decision-sheet').open) get('decision-sheet').close();
  get('history-toggle').hidden = true;
  selectedStage = 'new';
  renderBoard();
  queue.hidden = true;
  document.body.classList.remove('compact-shift');
  get('compact-sync').hidden = true;
  get('staff-settings').hidden = true;
  get('staff-settings').open = false;
  lastView = '';
  lastSync = null;
  viewError = '';
  get('login').hidden = false;
  status.textContent = message || '';
}

async function connect() {
  const session = await api('/api/dispatch/session');
  googleClientId = session.clientId;
  if (session.signedIn) {
    get('login').hidden = true;
    get('switch-account').hidden = true;
    get('staff-settings').hidden = false;
    get('history-toggle').hidden = false;
    queue.hidden = false;
    status.textContent = '';
    await refresh();
    return;
  }
  showLogin();
  await mountGoogleLogin();
}

async function mountGoogleLogin() {
  if (!googleClientId) throw new Error('Google sign-in is unavailable.');
  googleReady ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Google sign-in could not load. Reopen Dispatch to retry.'));
    document.head.append(script);
  });
  await googleReady;
  const button = get('google-login');
  if (button.childElementCount) return;
  google.accounts.id.initialize({ client_id: googleClientId, callback: signIn });
  google.accounts.id.renderButton(button, { type: 'standard', size: 'large', text: 'continue_with' });
}

async function signIn({ credential }) {
  if (signingIn) return;
  signingIn = true;
  status.textContent = 'Checking staff access…';
  try {
    await api('/api/auth/google', { credential });
    await connect();
    if (queue.hidden) {
      get('switch-account').hidden = false;
      status.textContent = 'This Google account has no dispatch access. Choose an approved account.';
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    signingIn = false;
  }
}

async function signOut() {
  const priorVersion = sessionVersion;
  if (focusedOrder) clearFocusedOrder();
  showLogin('Signing out…');
  try {
    await api('/api/auth/logout', {});
    if (sessionVersion !== priorVersion + 1) return;
    if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
    get('switch-account').hidden = true;
    await connect();
  } catch (error) {
    status.textContent = 'Could not sign out. Try again when connected.';
    get('switch-account').hidden = false;
  }
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function actionLink(text, href) {
  const link = element('a', text);
  link.href = href;
  link.dataset.focus = text;
  return link;
}

function orderCard(order) {
  const card = element('article');
  card.dataset.order = order.id;
  const stage = orderStage(order);
  const meta = element('div', '', 'order-top muted');
  const window = (order.window || '').replace(/^(?:Today - |Tomorrow - |\d{4}-\d{2}-\d{2} - )/, '')
    .replace(/ - \d{4}-\d{2}-\d{2} \(IST\)$/, '').replace(/ \(IST\)$/, '')
    .replace(/^ASAP - Within 1-2 Hours$/, 'ASAP · within 1–2 hours');
  meta.append(element('strong', window || 'Delivery time not set', 'delivery-window'),
    element('span', stageNames[stage], 'badge stage-badge'));
  card.append(meta);
  if (order.carryover) card.append(element('p', 'Carryover · due ' + readableDate(order.deliveryDay), 'carryover'));
  else if (focusedOrder || historyMode) card.append(element('p', order.window ? 'Delivery: ' + order.window :
    'Placed at ' + indiaTime.format(order.createdAt * 1000) + ' IST', 'muted'));

  const itemList = element('ul', '', 'order-items');
  for (const item of order.items) itemList.append(element('li', item.quantity + ' × ' + item.name));
  const top = element('div', '', 'order-top order-identity');
  top.append(element('h3', order.name), element('strong', price.format(order.total)));
  card.append(itemList, top, element('p', order.id, 'muted order-reference'));

  const info = element('details');
  info.open = expanded.has(order.id) || Boolean(focusedOrder);
  info.ontoggle = () => {
    if (!info.isConnected) return;
    if (info.open) expanded.add(order.id);
    else expanded.delete(order.id);
  };
  const summary = element('summary', stage === 'out' ? 'Delivery address' : 'Address and contact');
  summary.dataset.focus = 'details';
  info.append(summary, element('p', order.address));
  const contact = element('div', '', 'actions contact-actions');
  const phone = (order.phone || '').replace(/[^0-9+]/g, '');
  const location = Number.isFinite(order.latitude) && Number.isFinite(order.longitude)
    ? order.latitude + ',' + order.longitude : order.address;
  if (location) {
    const map = actionLink('Maps', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location));
    map.target = '_blank';
    map.rel = 'noopener';
    contact.append(map);
  }
  if (/^\+?\d{5,20}$/.test(phone)) contact.append(actionLink('Call', 'tel:' + phone));
  if (contact.childElementCount) (stage === 'out' ? card : info).append(contact);

  const actions = element('div', '', 'actions order-actions');
  const addAction = (text, style, value, endpoint) => {
    const button = element('button', text, style);
    button.type = 'button';
    button.dataset.focus = value;
    button.disabled = pendingOrders.has(order.id);
    button.onclick = () => {
      if (value === 'declined') return showDecisionSheet([order], value);
      void updateOrder(endpoint, { orderId: order.id, [endpoint]: value });
    };
    actions.append(button);
  };
  if (stage === 'new') {
    addAction('Accept and pack', 'primary', 'accepted', 'decision');
    addAction('Decline', 'decline', 'declined', 'decision');
  } else if (stage === 'packing') addAction('Mark out for delivery', 'primary', 'out', 'stage');
  else if (stage === 'out') addAction('Mark delivered', 'primary', 'done', 'stage');
  if (actions.childElementCount) card.append(actions);
  card.append(info);
  return card;
}

async function updateOrder(endpoint, payload) {
  if (pendingOrders.has(payload.orderId)) return;
  const version = sessionVersion;
  pendingOrders.add(payload.orderId);
  renderBoard();
  status.textContent = 'Saving order…';
  try {
    await api('/api/dispatch/' + endpoint, payload);
    if (version !== sessionVersion) return;
    // Update the visible card immediately after the server confirms the change.
    const order = orderList.find(row => row.id === payload.orderId);
    if (order) {
      if (payload.decision) order.decision = payload.decision;
      if (payload.stage) order.stage = payload.stage;
    }
    const label = { accepted: 'Moved to Packing', declined: 'Order declined',
      out: 'Marked out for delivery', done: 'Marked delivered' };
    status.textContent = label[payload.decision || payload.stage] + '.';
    await refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    if (error.status === 409) {
      await refresh();
      if (version === sessionVersion) status.textContent = 'Another update changed this order. Check its current stage.';
    } else {
      handleError(error);
    }
  } finally {
    pendingOrders.delete(payload.orderId);
    if (version === sessionVersion) renderBoard();
  }
}

function resetQueueSelection() {
  markedOrders.clear();
  openGroups.clear();
  selectMode = false;
  expandEverything = false;
  visibleGroups = 1;
}

function queueButton(label, className, action) {
  const button = element('button', label, className);
  button.type = 'button';
  button.onclick = action;
  return button;
}

const queueIconPaths = {
  call: 'M6 3H3c-1 0-1 1-1 2 0 9 8 17 17 17 1 0 2 0 2-1v-3l-5-3-2 2c-3-1-6-4-7-7l2-2-3-5Z',
  maps: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z'
};

function contactIcon(label, href, mark) {
  const link = actionLink('', href);
  link.className = 'contact-icon';
  link.setAttribute('aria-label', label);
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', queueIconPaths[mark]);
  svg.append(path);
  link.append(svg);
  return link;
}

const labelForOrders = count => count === 1 ? '1 order' : count + ' orders';
const displayName = order => order.name || 'Customer';
const shortArea = address => String(address || '').split(',').map(part => part.trim())
  .filter(Boolean).slice(-3, -1).join(', ').replace(/\b\d{6}\b/g, '').trim();
const dayNumber = day => Date.parse(day + 'T00:00:00Z') / 86_400_000;
const daysPast = order => Math.max(0, dayNumber(today()) - dayNumber(order.deliveryDay)) || 0;
const intPrice = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const totalFor = rows => rows.reduce((acc, order) => acc + order.total, 0);
const formatWindow = order => (order.window || '').replace(/^(?:Today - |Tomorrow - |\d{4}-\d{2}-\d{2} - )/, '')
  .replace(/ - \d{4}-\d{2}-\d{2} \(IST\)$/, '').replace(/ \(IST\)$/, '')
  .replace('ASAP - Within 1-2 Hours', 'ASAP · 1–2 hours');
let activeNew = [];

function renderQueueTools(visible) {
  activeNew = visible;
  const valid = new Set(visible.map(order => order.id));
  for (const id of markedOrders) if (!valid.has(id)) markedOrders.delete(id);
  get('queue-tools').hidden = !visible.length;
  const compactShift = compactMode && !focusedOrder && !historyMode && !queue.hidden;
  document.body.classList.toggle('compact-shift', compactShift);
  get('compact-sync').hidden = !compactShift && !document.body.classList.contains('packing-view');
  get('expand-all').hidden = !compactMode;
  get('expand-all').textContent = expandEverything ? 'Collapse all' : 'Expand all';
  get('sort-queue').setAttribute('aria-pressed', String(overdueFirst));
  get('sort-queue').textContent = overdueFirst ? 'Overdue first' : 'Newest first';
  const banner = get('overdue-banner');
  const late = visible.filter(order => order.carryover && order.deliveryDay).sort((a, b) => a.deliveryDay.localeCompare(b.deliveryDay));
  banner.hidden = !late.length;
  if (late.length) {
    const oldest = late[0];
    const count = late.length;
    const sameDate = late.every(order => order.deliveryDay === oldest.deliveryDay);
    const when = (sameDate ? 'Due ' : 'Oldest due ') + readableDate(oldest.deliveryDay);
    const all = count === visible.length && count > 1 ? 'All ' : '';
    banner.textContent = compactMode ? count + ' overdue · ' + when :
      all + labelForOrders(count) + (count === 1 ? ' is overdue. ' : ' are overdue. ') +
      when + ', ' + daysPast(oldest) + (daysPast(oldest) === 1 ? ' day late.' : ' days late.');
  }
  updateBulkBar();
}

function updateBulkBar() {
  const count = markedOrders.size;
  const eligible = activeNew.length;
  get('bulk-bar').hidden = !eligible;
  document.body.classList.toggle('has-bulk', Boolean(eligible));
  const select = get('select-mode');
  select.textContent = selectMode ? 'Clear' : 'Select';
  select.setAttribute('aria-pressed', String(selectMode));
  get('bulk-decline').hidden = !count;
  get('bulk-accept').disabled = Boolean(pendingOrders.size || (!count && (selectMode || eligible > 200)));
  get('bulk-accept').textContent = count ? 'Accept ' + labelForOrders(count) :
    eligible > 200 ? 'Select up to 200' : 'Accept all ' + labelForOrders(eligible);
}

function markGroup(rows, control) {
  const checked = control.checked;
  selectMode = true;
  if (checked && markedOrders.size + rows.filter(row => !markedOrders.has(row.id)).length > 200) {
    status.textContent = 'Select at most 200 orders at once.';
  } else {
    for (const row of rows) checked ? markedOrders.add(row.id) : markedOrders.delete(row.id);
  }
  control.checked = rows.every(row => markedOrders.has(row.id));
  control.indeterminate = !control.checked && rows.some(row => markedOrders.has(row.id));
  updateBulkBar();
}

function groupingKey(order) {
  const phone = String(order.phone || '').replace(/\D/g, '');
  const address = String(order.address || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const name = displayName(order).trim().toLowerCase().replace(/\s+/g, ' ');
  // Never combine customers just because their name, phone or neighborhood matches.
  return get('group-orders').checked && phone.length >= 7 && address && order.name ?
    JSON.stringify([name, phone, address]) : order.id;
}

function renderLiveQueue(visible) {
  renderQueueTools(visible);
  const list = overdueFirst ? visible : [...visible].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const groups = new Map();
  for (const order of list) {
    const key = groupingKey(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }
  const sets = [...groups.values()];
  const shown = compactMode || expandEverything ? sets : sets.slice(0, visibleGroups);
  orders.replaceChildren(...shown.map(rows => groupedCard(rows, compactMode && !expandEverything && !openGroups.has(rows[0].id))));
  const left = sets.slice(shown.length).flat();
  if (left.length) {
    const more = element('div', '', 'show-more');
    const copy = element('div');
    copy.append(element('strong', labelForOrders(left.length).replace(' order', ' more order')),
      element('span', (left.every(order => order.carryover) ? 'All overdue · ' : '') +
        (get('group-orders').checked ? 'Grouped by customer' : 'Individual orders'), 'muted'));
    more.append(copy, queueButton('Show', '', () => { visibleGroups = sets.length; renderBoard(); }));
    orders.append(more);
  }
}

function groupedCard(rows, compact) {
  const first = rows[0], late = rows.filter(row => row.carryover), pending = rows.some(row => pendingOrders.has(row.id));
  const card = element('article', '', 'group-card' + (compact ? ' compact-card' : '') + (late.length ? ' overdue-card' : ''));
  card.dataset.order = first.id;
  const heading = element('div', '', 'group-heading');
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.dataset.focus = 'select';
  checkbox.setAttribute('aria-label', 'Select ' + labelForOrders(rows.length) + ' for ' + displayName(first));
  checkbox.checked = rows.every(row => markedOrders.has(row.id));
  checkbox.indeterminate = !checkbox.checked && rows.some(row => markedOrders.has(row.id));
  checkbox.disabled = pending;
  checkbox.onchange = () => markGroup(rows, checkbox);
  const person = element('div', '', 'group-person');
  const area = shortArea(first.address);
  person.append(element('h3', displayName(first)), element('p', [area, labelForOrders(rows.length)].filter(Boolean).join(' · '), 'muted'));
  heading.append(checkbox, person);
  const open = () => {
    if (openGroups.has(first.id)) openGroups.delete(first.id);
    else openGroups.add(first.id);
    renderBoard();
  };
  if (compact) {
    const summary = element('div', '', 'compact-total');
    summary.append(element('strong', intPrice.format(totalFor(rows))), element('span', /^ASAP/.test(first.window) ? 'ASAP' :
      late.length ? 'Overdue' : 'Scheduled'));
    const disclosure = queueButton('⌄', 'compact-disclosure', open);
    disclosure.dataset.focus = 'disclosure';
    disclosure.setAttribute('aria-label', 'Expand ' + displayName(first));
    disclosure.setAttribute('aria-expanded', 'false');
    const accept = queueButton('✓', 'primary quick-accept', () => showDecisionSheet(rows, 'accepted'));
    accept.setAttribute('aria-label', 'Accept and pack ' + labelForOrders(rows.length));
    accept.disabled = pending;
    heading.append(summary, disclosure, accept);
    card.append(heading);
    return card;
  }
  const phone = (first.phone || '').replace(/[^0-9+]/g, '');
  if (/^\+?\d{5,20}$/.test(phone)) heading.append(contactIcon('Call', 'tel:' + phone, 'call'));
  const location = Number.isFinite(first.latitude) && Number.isFinite(first.longitude) ?
    first.latitude + ',' + first.longitude : first.address;
  if (location) {
    const map = contactIcon('Maps', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location), 'maps');
    map.target = '_blank';
    map.rel = 'noopener';
    heading.append(map);
  }
  if (compactMode && !expandEverything) {
    const collapse = queueButton('⌃', 'compact-disclosure', open);
    collapse.dataset.focus = 'disclosure';
    collapse.setAttribute('aria-label', 'Collapse ' + displayName(first));
    collapse.setAttribute('aria-expanded', 'true');
    heading.append(collapse);
  }
  card.append(heading);
  const badges = element('div', '', 'order-badges');
  if (late.length) {
    const days = Math.max(...late.map(daysPast));
    badges.append(element('span', 'Overdue · ' + days + (days === 1 ? ' day' : ' days'), 'warning-pill'));
  }
  for (const window of new Set(rows.map(formatWindow).filter(Boolean))) badges.append(element('span', window, 'slot-pill'));
  card.append(badges);
  const lines = element('div', '', 'group-lines');
  for (const order of rows) {
    const line = element('div', '', 'group-line');
    const details = element('div');
    const items = element('ul', '', 'order-items');
    for (const item of order.items) items.append(element('li', item.quantity + ' × ' + item.name));
    details.append(items, element('small', order.id, 'muted'));
    line.append(details, element('strong', price.format(order.total)));
    lines.append(line);
  }
  card.append(lines);
  const units = rows.flatMap(row => row.items).reduce((a, item) => {
    const label = /\bcase\b/i.test(item.name) ? 'case' : /\b(?:can|jar|20\s*l)\b/i.test(item.name) ? 'can' : 'item';
    a[label] += item.quantity;
    return a;
  }, { can:0, case:0, item:0 });
  const unitsText = Object.entries(units).filter(([,n]) => n)
    .map(([unit,n]) => n + ' ' + unit + (n === 1 ? '' : 's')).join(' · ');
  const total = element('div', '', 'group-total');
  total.append(element('span', unitsText || labelForOrders(rows.length), 'muted'), element('strong', price.format(totalFor(rows))));
  card.append(total);
  const address = element('details', '', 'group-address');
  address.open = expanded.has(first.id);
  address.ontoggle = () => {
    if (!address.isConnected) return;
    if (address.open) expanded.add(first.id); else expanded.delete(first.id);
  };
  const summary = element('summary', first.address || 'Delivery address');
  summary.dataset.focus = 'details';
  address.append(summary, element('p', first.address));
  card.append(address);
  const actions = element('div', '', 'actions order-actions');
  const accept = queueButton('✓  Accept and pack' + (rows.length === 2 ? ' both' : rows.length > 2 ? ' ' + rows.length : ''),
    'primary', () => showDecisionSheet(rows, 'accepted'));
  const decline = queueButton('Decline…', 'decline', () => showDecisionSheet(rows, 'declined'));
  accept.disabled = decline.disabled = pending || rows.length > 200;
  actions.append(accept, decline);
  card.append(actions);
  return card;
}

function showDecisionSheet(rows, decision) {
  if (get('decision-sheet').open || pendingOrders.size || !rows.length || rows.length > 200) return;
  const decline = decision === 'declined';
  const copy = labelForOrders(rows.length);
  sheetRequest = { rows: [...rows], decision };
  const title = get('sheet-title');
  title.textContent = (decline ? 'Decline ' : 'Accept ') + copy + '?';
  const names = [...new Set(rows.map(displayName))];
  const refs = rows.slice(0, 3).map(row => row.id).join(' and ') + (rows.length > 3 ? ' and ' + (rows.length - 3) + ' more' : '');
  get('sheet-orders').textContent = (names.length === 1 ? names[0] : names.length + ' customers') + ' · ' + refs +
    ' · ' + price.format(totalFor(rows));
  get('decision-form').reset();
  get('sheet-reasons').hidden = !decline;
  get('sheet-reasons').disabled = !decline;
  get('sheet-cancel').textContent = decline ? (rows.length === 1 ? 'Keep order' : 'Keep orders') : 'Cancel';
  const confirmButton = get('sheet-submit');
  confirmButton.textContent = (decline ? 'Decline ' : 'Accept ') + copy;
  confirmButton.classList.toggle('destructive', decline);
  get('decision-sheet').showModal();
  get('sheet-cancel').focus();
}

async function submitBatch(event) {
  event.preventDefault();
  const request = sheetRequest;
  if (!request) return;
  const reason = new FormData(event.currentTarget).get('decline-reason');
  const ids = request.rows.map(row => row.id);
  const acceptedIds = new Set(ids);
  const view = lastView;
  const stage = selectedStage;
  const version = sessionVersion;
  get('decision-sheet').close();
  for (const id of ids) pendingOrders.add(id);
  updateBulkBar();
  renderBoard();
  status.textContent = 'Saving ' + labelForOrders(ids.length) + '…';
  try {
    const result = await api('/api/dispatch/batch-decision', { orderIds: ids, decision: request.decision, reason });
    if (version !== sessionVersion) return;
    mutationVersion++;
    for (const order of orderList) {
      if (acceptedIds.has(order.id)) order.decision = request.decision;
    }
    for (const id of ids) {
      markedOrders.delete(id);
      pendingOrders.delete(id);
    }
    if (!markedOrders.size) selectMode = false;
    const goToPacking = request.decision === 'accepted' && !historyMode && !focusedOrder &&
      lastView === view && selectedStage === stage;
    if (request.decision === 'declined') {
      status.textContent = 'Declined ' + labelForOrders(ids.length) + '.';
    } else if (!goToPacking) {
      status.textContent = 'Moved ' + labelForOrders(ids.length) + ' to Packing.';
    } else {
      status.textContent = '';
      clearRecentAcceptance();
      if (result.receipt) {
        recentAcceptance = { receipt: result.receipt, ids: acceptedIds, count: result.updated, expires: Date.now() + result.undoSeconds * 1000 };
        undoTimer = setTimeout(renderAcceptanceFeedback, result.undoSeconds * 1000);
      }
    }
    showStage(goToPacking ? 'packing' : selectedStage);
    void refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    for (const id of ids) pendingOrders.delete(id);
    renderBoard();
    handleError(error);
    if (error.status === 409) void refresh();
  }
}

function clearRecentAcceptance() {
  clearTimeout(undoTimer);
  recentAcceptance = null;
  renderAcceptanceFeedback();
}

function renderAcceptanceFeedback() {
  const box = get('packing-feedback');
  const current = recentAcceptance;
  box.hidden = !current || focusedOrder || historyMode || selectedStage !== 'packing' || queue.hidden;
  if (!box.hidden) {
    get('packing-feedback-text').textContent = labelForOrders(current.count) + ' accepted and moved to Packing';
    const undo = get('packing-undo');
    undo.hidden = Date.now() >= current.expires;
    undo.disabled = undoPending;
  }
}

get('packing-undo').onclick = async () => {
  const current = recentAcceptance;
  if (!current || Date.now() >= current.expires || undoPending) return;
  const version = sessionVersion;
  undoPending = true;
  renderAcceptanceFeedback();
  try {
    const result = await api('/api/dispatch/undo-accept', { receipt: current.receipt });
    if (version !== sessionVersion) return;
    mutationVersion++;
    for (const order of orderList) {
      if (current.ids.has(order.id)) order.decision = null;
    }
    if (current === recentAcceptance) clearRecentAcceptance();
    status.textContent = 'Returned ' + labelForOrders(result.updated) + ' to New.';
    showStage(selectedStage === 'packing' && !historyMode && !focusedOrder ? 'new' : selectedStage);
    void refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    if (error.status === 409 && current === recentAcceptance) clearRecentAcceptance();
    handleError(error);
    if (error.status === 409) await refresh();
  } finally {
    undoPending = false;
    renderAcceptanceFeedback();
  }
};

function packingCard(rows) {
  const first = rows[0], late = rows.filter(order => order.carryover);
  const items = rows.flatMap(order => order.items.map((item, index) => ({ order, item, index })));
  const card = element('article', '', 'packing-card');
  card.dataset.order = first.id;
  const progress = element('progress', '', 'pack-progress');
  progress.max = items.length || 1;
  card.append(progress);
  const body = element('div', '', 'packing-card-body');
  const top = element('div', '', 'pack-top');
  const person = element('div', '', 'group-person');
  person.append(element('h3', displayName(first)), element('p', [
    shortArea(first.address), labelForOrders(rows.length), price.format(totalFor(rows))
  ].filter(Boolean).join(' · '), 'muted'));
  top.append(person);
  const phone = (first.phone || '').replace(/[^0-9+]/g, '');
  if (/^\+?\d{5,20}$/.test(phone)) top.append(contactIcon('Call', 'tel:' + phone, 'call'));
  const location = Number.isFinite(first.latitude) && Number.isFinite(first.longitude) ?
    first.latitude + ',' + first.longitude : first.address;
  if (location) {
    const map = contactIcon('Maps', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location), 'maps');
    map.target = '_blank';
    map.rel = 'noopener';
    top.append(map);
  }
  body.append(top);
  const counts = element('div', '', 'pack-counts');
  if (late.length) {
    const days = Math.max(...late.map(daysPast));
    counts.append(element('span', 'Overdue · ' + days + (days === 1 ? ' day' : ' days'), 'warning-pill'));
  }
  const countLabel = element('strong');
  counts.append(countLabel);
  body.append(counts, element('p', 'Tick each item as it is packed', 'pack-label'));
  const controls = [];
  for (const { order, item, index } of items) {
    const line = element('label', '', 'pack-line');
    const control = element('input');
    control.type = 'checkbox';
    control.dataset.focus = order.id + ':' + index;
    controls.push({ order, index, line, control });
    control.onchange = () => void savePackedItem(order.id, index, control.checked);
    const copy = element('span');
    copy.append(element('strong', item.quantity + ' × ' + item.name), element('small', order.id));
    line.append(control, copy);
    body.append(line);
  }
  const action = queueButton('', 'primary packing-out', () => void sendPackedGroup(rows));
  action.dataset.focus = 'pack-out';
  const actionLabel = element('span');
  action.append(actionLabel);
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M2 5h12v10H2zM14 9h4l4 4v2h-8M6 17a2 2 0 1 0 0 .1Zm12 0a2 2 0 1 0 0 .1Z');
  icon.append(path);
  action.prepend(icon);
  const help = element('p', '', 'pack-help muted');
  body.append(action, help);
  card.append(body);
  const paint = () => {
    let count = 0;
    for (const { order, index, line, control } of controls) {
      const queued = packingPending.get(order.id);
      const checked = queued?.get(index) ?? (order.packed || []).includes(index);
      control.checked = checked;
      control.disabled = pendingOrders.has(order.id);
      line.classList.toggle('packed', checked);
      if (checked) count++;
    }
    const missing = items.length - count;
    const pending = rows.some(order => packingPending.has(order.id) || pendingOrders.has(order.id));
    const label = count + ' of ' + items.length + ' items packed';
    progress.value = count;
    progress.setAttribute('aria-label', label);
    countLabel.textContent = label;
    actionLabel.textContent = missing || !items.length ? 'Pack all items to continue' :
      pending ? 'Saving packing…' : 'Mark out for delivery';
    action.disabled = Boolean(missing || !items.length || pending || rows.length > 200);
    help.textContent = missing ? missing + (missing === 1 ? ' item left to pack' : ' items left to pack') :
      items.length ? 'All items packed' : 'No items are available to pack';
  };
  packingControls.set(card, paint);
  paint();
  return card;
}

function paintPackingItem(orderId, itemIndex) {
  const control = orders.querySelector('[data-focus="' + orderId + ':' + itemIndex + '"]');
  if (control) packingControls.get(control.closest('article'))?.();
}

async function savePackedItem(orderId, itemIndex, packed) {
  if (pendingOrders.has(orderId)) return;
  const version = sessionVersion;
  let queued = packingPending.get(orderId);
  if (!queued) {
    queued = new Map();
    packingPending.set(orderId, queued);
  }
  const alreadySaving = queued.has(itemIndex);
  queued.set(itemIndex, packed);
  paintPackingItem(orderId, itemIndex);
  if (alreadySaving) return;

  try {
    let target;
    do {
      target = queued.get(itemIndex);
      const result = await api('/api/dispatch/pack-item', { orderId, itemIndex, packed: target });
      if (version !== sessionVersion) return;
      mutationVersion++;
      const current = orderList.find(order => order.id === orderId);
      if (current) {
        const confirmed = new Set(current.packed || []);
        if (result.packed.includes(itemIndex)) confirmed.add(itemIndex);
        else confirmed.delete(itemIndex);
        current.packed = [...confirmed].sort((a, b) => a - b);
      }
    } while (queued.get(itemIndex) !== target);
  } catch (error) {
    if (version !== sessionVersion) return;
    handleError(error);
    if (!queue.hidden) void refresh();
  } finally {
    if (version === sessionVersion) {
      queued.delete(itemIndex);
      if (!queued.size) packingPending.delete(orderId);
      paintPackingItem(orderId, itemIndex);
    }
  }
}

async function sendPackedGroup(rows) {
  if (rows.some(order => packingPending.has(order.id) || pendingOrders.has(order.id))) return;
  const version = sessionVersion, orderIds = rows.map(order => order.id);
  for (const id of orderIds) pendingOrders.add(id);
  renderBoard();
  try {
    const response = await api('/api/dispatch/packing-out', { orderIds });
    if (version !== sessionVersion) return;
    mutationVersion++;
    for (const order of orderList) {
      if (orderIds.includes(order.id)) order.stage = 'out';
    }
    status.textContent = 'Marked ' + labelForOrders(response.updated) + ' out for delivery.';
    void refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    handleError(error);
    if (error.status === 409) await refresh();
  } finally {
    for (const id of orderIds) pendingOrders.delete(id);
    if (version === sessionVersion) renderBoard();
  }
}

get('compact-mode').checked = compactMode;
document.body.classList.toggle('compact-queue', compactMode);
get('compact-mode').onchange = event => {
  compactMode = event.target.checked;
  try { localStorage.setItem('dispatch-compact', String(compactMode)); } catch {}
  document.body.classList.toggle('compact-queue', compactMode);
  expandEverything = false;
  openGroups.clear();
  get('staff-settings').open = false;
  renderBoard();
};
get('group-orders').onchange = () => { visibleGroups = 1; openGroups.clear(); renderBoard(); };
get('sort-queue').onclick = () => { overdueFirst = !overdueFirst; renderBoard(); };
get('expand-all').onclick = () => { expandEverything = !expandEverything; openGroups.clear(); renderBoard(); };
get('select-mode').onclick = () => { selectMode = !selectMode; markedOrders.clear(); renderBoard(); };
const selectedOrders = () => activeNew.filter(row => markedOrders.has(row.id));
get('bulk-decline').onclick = () => showDecisionSheet(selectedOrders(), 'declined');
get('bulk-accept').onclick = () => showDecisionSheet(selectMode ? selectedOrders() : activeNew, 'accepted');
get('sheet-cancel').onclick = () => get('decision-sheet').close();
get('decision-sheet').addEventListener('close', () => { sheetRequest = null; });
get('decision-form').onsubmit = submitBatch;

function handleError(error) {
  if (error.status === 401) {
    showLogin('Your staff session ended. Sign in again.');
    get('switch-account').hidden = false;
    void mountGoogleLogin().catch(loginError => { status.textContent = loginError.message; });
  } else {
    status.textContent = error.message;
  }
}

const AUTO_REFRESH_MS = 20_000;
let activeRefresh = null;

function readableDate(value) {
  if (!value) return 'earlier';
  const date = new Date(value + 'T12:00:00Z');
  return new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' }).format(date);
}

function setSync(message, state) {
  const sync = get('sync-status');
  if (sync.textContent !== message) sync.textContent = message;
  sync.dataset.state = state;
  const compactSync = get('compact-sync');
  compactSync.textContent = message.replace(/ IST$/, '');
  compactSync.dataset.state = state;
}

function viewControls() {
  get('queue-title').textContent = focusedOrder ? 'Order ' + focusedOrder :
    historyMode ? 'Order history' : 'Today’s deliveries';
  get('history-toggle').setAttribute('aria-label', historyMode ? 'Back to shift' : 'Order history');
  get('history-toggle').title = historyMode ? 'Back to shift' : 'Order history';
  get('history-toggle').setAttribute('aria-pressed', String(historyMode));
  get('history-toggle').hidden = Boolean(focusedOrder) || queue.hidden;
  get('close-order').hidden = !focusedOrder;
  get('history-controls').hidden = !historyMode || Boolean(focusedOrder);
  get('stages').hidden = Boolean(focusedOrder);
}

function clearFocusedOrder() {
  focusedOrder = '';
  const params = new URLSearchParams(location.hash.slice(1));
  params.delete('order');
  history.replaceState(history.state, '', location.pathname + location.search + (params.size ? '#' + params : ''));
}

async function refresh({ clear = false, quiet = false } = {}) {
  if (quiet && activeRefresh !== null) return;
  const version = ++requestVersion;
  const revision = mutationVersion;
  const date = historyMode ? day.value : today();
  const id = focusedOrder;
  const view = id ? 'order:' + id : (historyMode ? 'placed:' : 'shift:') + date;
  if (clear || lastView !== view) {
    lastView = view;
    lastSync = null;
    viewError = '';
    orderList = [];
    expanded.clear();
    resetQueueSelection();
    renderBoard();
  }
  viewControls();
  if (!id && !date) {
    setSync('Choose an order date', '');
    orders.setAttribute('aria-busy', 'false');
    return;
  }
  activeRefresh = version;
  if (!lastSync) {
    setSync('Checking orders…', '');
    orders.setAttribute('aria-busy', 'true');
  }
  try {
    const list = [];
    if (id) {
      list.push((await api('/api/dispatch/order?' + new URLSearchParams({ id }))).order);
    } else {
      let offset = 0;
      do {
        const page = await api('/api/dispatch/orders?' + new URLSearchParams({
          day: date, offset, view: historyMode ? 'placed' : 'shift'
        }));
        if (version !== requestVersion) return;
        list.push(...page.orders);
        offset = page.nextOffset;
      } while (offset !== null);
    }
    if (version !== requestVersion) return;
    if (revision !== mutationVersion) return;
    const changed = !lastSync || viewError || JSON.stringify(list) !== JSON.stringify(orderList);
    lastSync = new Date();
    viewError = '';
    if (changed) {
      orderList = list;
      renderBoard();
    }
    setSync('Live · ' + indiaTime.format(lastSync) + ' IST', 'ok');
  } catch (error) {
    if (version !== requestVersion) return;
    if (error.status === 401) return handleError(error);
    if (id && error.status === 404) {
      lastSync = null;
      orderList = [];
      viewError = 'This order is no longer available.';
      setSync('Order unavailable', 'warning');
    } else {
      viewError = lastSync ? '' : 'Could not load orders. Retrying automatically.';
      setSync((navigator.onLine ? 'Sync paused' : 'Offline') +
        (lastSync ? ' · last synced ' + indiaTime.format(lastSync) + ' IST' : ''), 'warning');
    }
    if (!lastSync) renderBoard();
  } finally {
    if (activeRefresh === version) {
      activeRefresh = null;
      orders.setAttribute('aria-busy', 'false');
    }
  }
}

function refreshVisibleQueue() {
  if (!document.hidden && !queue.hidden) void refresh({ quiet: true });
}

day.value = today();
day.onchange = () => { status.textContent = ''; void refresh({ clear: true }); };
get('history-toggle').onclick = () => {
  historyMode = !historyMode;
  status.textContent = '';
  void refresh({ clear: true });
  if (historyMode) day.focus();
};
get('close-order').onclick = () => {
  clearFocusedOrder();
  status.textContent = '';
  void refresh({ clear: true });
  get('history-toggle').focus();
};
// A running Trusted Web Activity can reuse the same page for another alert.
window.addEventListener('hashchange', () => {
  const hint = new URLSearchParams(location.hash.slice(1)).get('order');
  const next = orderIdPattern.test(hint || '') ? hint : '';
  if (next === focusedOrder) return;
  focusedOrder = next;
  if (next) historyMode = false;
  status.textContent = '';
  if (!queue.hidden) void refresh({ clear: true });
});
window.addEventListener('online', refreshVisibleQueue);
window.addEventListener('offline', () => {
  if (!queue.hidden) setSync('Offline' +
    (lastSync ? ' · last synced ' + indiaTime.format(lastSync) + ' IST' : ''), 'warning');
});
get('logout').onclick = signOut;
get('switch-account').onclick = signOut;
setInterval(refreshVisibleQueue, AUTO_REFRESH_MS);
document.addEventListener('visibilitychange', refreshVisibleQueue);

if (!matchMedia('(display-mode: standalone)').matches) get('install').hidden = false;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});
get('install').onclick = async () => {
  if (!installPrompt) {
    status.textContent = 'In Chrome, open the menu and choose Add to Home screen or Install app.';
    return;
  }
  const prompt = installPrompt;
  installPrompt = undefined;
  await prompt.prompt();
};
window.addEventListener('appinstalled', () => { get('install').hidden = true; });

connect().catch(handleError);
