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
const states = { accepted: 'Accepted', declined: 'Declined' };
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
  orders.replaceChildren();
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

function orderCard(order, expanded) {
  const card = element('article');
  card.dataset.id = order.id;
  const top = element('div', '', 'order-top');
  const badge = element('span', states[order.decision] || 'Pending', 'badge');
  badge.dataset.state = order.decision || 'pending';
  top.append(element('h3', order.name), badge);
  const timing = [order.id, order.window, indiaTime.format(order.createdAt * 1000)].filter(Boolean);
  const info = element('details');
  info.open = expanded;
  info.append(element('summary', 'Order details'), element('p', order.address));
  const items = element('ul');
  for (const item of order.items) items.append(element('li', item.name + ' × ' + item.quantity));
  info.append(items, element('p', price.format(order.total)));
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
  card.append(top, element('p', timing.join(' · '), 'muted'), info);
  if (!order.decision) {
    const actions = element('div', '', 'actions');
    const accept = element('button', 'Accept', 'accept');
    const decline = element('button', 'Decline', 'decline');
    accept.onclick = () => decide(order, 'accepted', [accept, decline]);
    decline.onclick = () => {
      if (confirm('Decline order ' + order.id + '?')) decide(order, 'declined', [accept, decline]);
    };
    actions.append(accept, decline);
    card.append(actions);
  }
  return card;
}

async function decide(order, decision, buttons) {
  const version = sessionVersion;
  for (const button of buttons) button.disabled = true;
  try {
    await api('/api/dispatch/decision', { orderId: order.id, decision });
    if (version === sessionVersion) await refresh();
  } catch (error) {
    if (version !== sessionVersion) return;
    if (error.status === 409) {
      await refresh();
      if (version === sessionVersion) status.textContent = 'Another staff member already handled this order.';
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

async function refresh({ clear = false } = {}) {
  const version = ++requestVersion;
  const date = day.value;
  if (clear) orders.replaceChildren();
  if (!date) {
    status.textContent = 'Choose an order date.';
    return;
  }
  status.textContent = 'Refreshing orders…';
  try {
    const list = [];
    let offset = 0;
    do {
      const page = await api('/api/dispatch/orders?' + new URLSearchParams({ day: date, offset }));
      if (version !== requestVersion) return;
      list.push(...page.orders);
      offset = page.nextOffset;
    } while (offset !== null);
    const expanded = new Set([...orders.querySelectorAll('details[open]')].map(node => node.closest('article').dataset.id));
    orders.replaceChildren(...list.map(order => orderCard(order, expanded.has(order.id))));
    status.textContent = list.length ? list.length + (list.length === 1 ? ' order' : ' orders') : 'No orders for this date.';
  } catch (error) {
    if (version === requestVersion) handleError(error);
  }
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
setInterval(() => { if (!document.hidden && !queue.hidden) refresh(); }, 300000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !queue.hidden) refresh();
});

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
