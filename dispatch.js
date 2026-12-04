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

function orderStage(order) {
  if (!order.decision) return 'new';
  return order.decision === 'declined' ? 'declined' : order.stage || 'packing';
}

function renderBoard() {
  const counts = Object.fromEntries(stages.map(([key]) => [key, 0]));
  for (const order of orderList) counts[orderStage(order)]++;
  for (const button of get('stages').children) {
    const key = button.dataset.stage;
    button.lastElementChild.textContent = counts[key];
    button.setAttribute('aria-pressed', String(key === selectedStage));
  }
  const visible = focusedOrder ? orderList : orderList.filter(order => orderStage(order) === selectedStage);
  const oldFocus = document.activeElement?.closest('#orders article');
  const focusKey = document.activeElement?.dataset.focus;
  orders.replaceChildren(...visible.map(orderCard));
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
  const button = element('button', label);
  button.dataset.stage = key;
  button.append(element('span', '0'));
  button.onclick = () => {
    selectedStage = key;
    renderBoard();
  };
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
  expanded.clear();
  selectedStage = 'new';
  renderBoard();
  queue.hidden = true;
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
      if (value === 'declined' && !confirm('Decline order ' + order.id + '?')) return;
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
}

function viewControls() {
  get('queue-title').textContent = focusedOrder ? 'Order ' + focusedOrder :
    historyMode ? 'Order history' : 'Today’s deliveries';
  get('history-toggle').textContent = historyMode ? 'Back to shift' : 'Order history';
  get('history-toggle').hidden = Boolean(focusedOrder);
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
  const date = historyMode ? day.value : today();
  const id = focusedOrder;
  const view = id ? 'order:' + id : (historyMode ? 'placed:' : 'shift:') + date;
  if (clear || lastView !== view) {
    lastView = view;
    lastSync = null;
    viewError = '';
    orderList = [];
    expanded.clear();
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
    const changed = !lastSync || viewError || JSON.stringify(list) !== JSON.stringify(orderList);
    lastSync = new Date();
    viewError = '';
    if (changed) {
      orderList = list;
      renderBoard();
    }
    setSync('Up to date · ' + indiaTime.format(lastSync) + ' IST', 'ok');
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
