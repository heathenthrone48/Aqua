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
let selectedStage = 'new';
let orderList = [];
const expanded = new Set();

function orderStage(order) {
  if (!order.decision) return 'new';
  return order.decision === 'declined' ? 'declined' : order.stage || 'packing';
}

function renderBoard() {
  const counts = Object.fromEntries(stages.map(([key]) => [key, 0]));
  for (const order of orderList) counts[orderStage(order)]++;
  for (const key of ['new', 'out', 'done']) get('count-' + key).textContent = counts[key];
  for (const button of get('stages').children) {
    const key = button.dataset.stage;
    button.lastElementChild.textContent = counts[key];
    button.setAttribute('aria-pressed', String(key === selectedStage));
  }
  const visible = orderList.filter(order => orderStage(order) === selectedStage);
  orders.replaceChildren(...visible.map(orderCard));
  if (!visible.length) orders.append(element('p', 'No orders in this stage.', 'empty'));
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
  get('logout').hidden = true;
  get('login').hidden = false;
  status.textContent = message || '';
}

async function connect() {
  const session = await api('/api/dispatch/session');
  if (session.signedIn) {
    get('login').hidden = true;
    get('switch-account').hidden = true;
    get('logout').hidden = false;
    queue.hidden = false;
    await refresh();
    return;
  }
  showLogin();
  if (!session.clientId) throw new Error('Google sign-in is unavailable.');
  googleReady ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Google sign-in could not load. Refresh to retry.'));
    document.head.append(script);
  });
  await googleReady;
  const button = get('google-login');
  if (button.childElementCount) return;
  google.accounts.id.initialize({ client_id: session.clientId, callback: signIn });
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
  return link;
}

function orderCard(order) {
  const card = element('article');
  const stage = orderStage(order);
  const meta = element('div', '', 'order-top muted');
  meta.append(element('span', order.id, 'badge'),
    element('span', order.window || indiaTime.format(order.createdAt * 1000)));
  const top = element('div', '', 'order-top');
  top.append(element('h3', order.name), element('strong', price.format(order.total)));
  const items = element('p', order.items.map(item => item.name + ' × ' + item.quantity).join(', '), 'muted');
  const info = element('details');
  info.open = expanded.has(order.id);
  info.ontoggle = () => {
    if (!info.isConnected) return;
    if (info.open) expanded.add(order.id);
    else expanded.delete(order.id);
  };
  info.append(element('summary', 'Order details'), element('p', order.address));
  const contact = element('div', '', 'actions');
  const phone = (order.phone || '').replace(/[^0-9+]/g, '');
  if (/^\+?\d{5,20}$/.test(phone)) contact.append(actionLink('Call', 'tel:' + phone));
  const location = Number.isFinite(order.latitude) && Number.isFinite(order.longitude)
    ? order.latitude + ',' + order.longitude : order.address;
  if (location) {
    const map = actionLink('Maps', 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(location));
    map.target = '_blank';
    map.rel = 'noopener';
    contact.append(map);
  }
  info.append(contact);
  card.append(meta, top, items);
  if (stage !== 'declined') {
    const progress = element('div', '', 'progress');
    const step = stages.findIndex(([key]) => key === stage);
    progress.setAttribute('role', 'img');
    progress.setAttribute('aria-label', 'Order stage: ' + stages[step][1]);
    for (let index = 0; index < 4; index++) progress.append(element('span', '', index <= step ? 'filled' : ''));
    card.append(progress);
  }
  const actions = element('div', '', 'actions order-actions');
  if (stage === 'new') {
    const accept = element('button', 'Accept and start packing', 'primary');
    const decline = element('button', 'Decline', 'decline');
    accept.onclick = () => updateOrder('decision', { orderId: order.id, decision: 'accepted' }, actions);
    decline.onclick = () => {
      if (confirm('Decline order ' + order.id + '?')) {
        updateOrder('decision', { orderId: order.id, decision: 'declined' }, actions);
      }
    };
    actions.append(accept, decline);
  } else if (stage === 'packing' || stage === 'out') {
    const button = element('button', stage === 'packing' ? 'Mark out for delivery' : 'Mark delivered', 'primary');
    button.onclick = () => updateOrder('stage', { orderId: order.id, stage: stage === 'packing' ? 'out' : 'done' }, actions);
    actions.append(button);
  }
  if (actions.childElementCount) card.append(actions);
  card.append(info);
  return card;
}

async function updateOrder(endpoint, payload, actions) {
  const buttons = actions.querySelectorAll('button');
  const version = sessionVersion;
  for (const button of buttons) button.disabled = true;
  try {
    await api('/api/dispatch/' + endpoint, payload);
    if (version === sessionVersion) await refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    if (error.status === 409) {
      await refresh();
      if (version === sessionVersion) status.textContent = 'The order changed. The board has been refreshed.';
    } else {
      handleError(error);
    }
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

function handleError(error) {
  if (error.status === 401) {
    showLogin('Your staff session ended. Sign in again.');
    get('switch-account').hidden = false;
  } else {
    status.textContent = error.message;
  }
}

const AUTO_REFRESH_MS = 20_000;
let activeRefresh = null;

async function refresh({ clear = false, quiet = false } = {}) {
  if (quiet && activeRefresh !== null) return;
  const version = ++requestVersion;
  const date = day.value;
  get('queue-title').textContent = date === today() ? 'Today’s orders' : 'Orders by date';
  if (clear) {
    orderList = [];
    expanded.clear();
    renderBoard();
  }
  if (!date) {
    if (!quiet) status.textContent = 'Choose an order date.';
    return;
  }
  activeRefresh = version;
  if (!quiet) status.textContent = 'Refreshing orders…';
  try {
    const list = [];
    let offset = 0;
    do {
      const page = await api('/api/dispatch/orders?' + new URLSearchParams({ day: date, offset }));
      if (version !== requestVersion) return;
      list.push(...page.orders);
      offset = page.nextOffset;
    } while (offset !== null);
    const changed = JSON.stringify(list) !== JSON.stringify(orderList);
    if (!quiet || changed) {
      orderList = list;
      renderBoard();
    }
    const message = list.length ? list.length + (list.length === 1 ? ' order' : ' orders') : 'No orders for this date.';
    if (status.textContent !== message) status.textContent = message;
  } catch (error) {
    if (version !== requestVersion) return;
    if (!quiet || error.status === 401) {
      handleError(error);
    } else {
      const message = 'Could not check for new orders. Retrying automatically.';
      if (status.textContent !== message) status.textContent = message;
    }
  } finally {
    if (activeRefresh === version) activeRefresh = null;
  }
}

function refreshVisibleQueue() {
  if (!document.hidden && !queue.hidden && day.value) void refresh({ quiet: true });
}

day.value = today();
day.onchange = () => refresh({ clear: true });
get('today').onclick = () => {
  const previous = day.value;
  day.value = today();
  refresh({ clear: previous !== day.value });
};
get('refresh').onclick = () => refresh();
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
