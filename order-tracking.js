'use strict';
(() => {
  const storageKey = 'neerbeku-latest-tracking';
  const accountFinishedKey = 'neerbeku-account-tracking-finished';
  const keepFinishedMs = 24 * 60 * 60 * 1000;
  const labels = {
    received: 'Order received',
    packing: 'Preparing your order',
    out: 'Out for delivery',
    done: 'Delivered',
    declined: 'Order declined'
  };

  const stages = ['received', 'packing', 'out', 'done'];
  const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
  const displayDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
  function indiaDay(date) {
    const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
    return parts.year + '-' + parts.month + '-' + parts.day;
  }
  function schedule(order, now = new Date()) {
    const window = order.deliveryWindow || '';
    const explicit = /^(\d{4}-\d{2}-\d{2}) - /.exec(window)?.[1] ||
      / - (\d{4}-\d{2}-\d{2}) \(IST\)$/.exec(window)?.[1];
    const date = explicit || (Number.isFinite(order.createdAt) ? indiaDay(new Date(order.createdAt * 1000)) : '');
    const today = indiaDay(now);
    const tomorrow = indiaDay(new Date(now.getTime() + 86400000));
    const time = window.replace(/^(?:(?:Today|Tomorrow|\d{4}-\d{2}-\d{2}) - )+/i, '')
      .replace(/ - \d{4}-\d{2}-\d{2} \(IST\)$| \(IST\)$/g, '');
    const day = date === today ? 'today' : date === tomorrow ? 'tomorrow' :
      date && Number.isFinite(Date.parse(date)) ? displayDate.format(new Date(date + 'T12:00:00Z')) : '';
    const slot = /^(Morning|Midday|Afternoon|Evening) \((.+)\)$/.exec(time);
    const hours = slot?.[2].replace(/(\d) (AM|PM)–(\d[^ ]*) \2$/, '$1–$3 $2');
    const asap = /^ASAP/i.test(time);
    const arrival = order.status === 'out' && date >= today && Boolean(day);
    return {
      title: arrival ? 'Arriving ' + day : labels[order.status],
      detail: slot ? slot[1] + ' slot · ' + hours : asap ? (order.status === 'out' ? '' : 'ASAP delivery') : time,
      short: arrival ? ['Arriving ' + day, hours].filter(Boolean).join(' · ') :
        [day && !asap ? day[0].toUpperCase() + day.slice(1) : '', hours || (asap ? 'ASAP delivery' : time)].filter(Boolean).join(' · ')
    };
  }

  function read() {
    try {
      const entry = JSON.parse(localStorage.getItem(storageKey));
      return /^[A-Za-z0-9_-]{3,80}$/.test(entry?.orderId || '') &&
        /^[a-f0-9]{64}$/.test(entry?.token || '') ? entry : null;
    } catch { return null; }
  }

  function write(entry) {
    try { localStorage.setItem(storageKey, JSON.stringify(entry)); } catch {}
  }

  function sameOrder(a, b) {
    return a?.orderId === b.orderId && a?.token === b.token;
  }

  window.neerbekuTracking = {
    schedule,
    accountFinishedAt(order) {
      if (order.status !== 'done' && order.status !== 'declined') return null;
      const now = Date.now();
      try {
        const previous = JSON.parse(localStorage.getItem(accountFinishedKey));
        if (previous?.orderId === order.orderId && Number.isFinite(previous.finishedAt)) {
          return previous.finishedAt;
        }
        localStorage.setItem(accountFinishedKey, JSON.stringify({ orderId: order.orderId, finishedAt: now }));
      } catch {}
      return now;
    },
    remember(entry) {
      if (!sameOrder(read(), entry)) write({ ...entry, status: 'received' });
    },
    recordStatus(entry, status, deliveryWindow, createdAt) {
      const current = read();
      if (!sameOrder(current, entry) || !Object.hasOwn(labels, status)) return;
      const finishedAt = status === 'done' || status === 'declined'
        ? current.finishedAt || Date.now() : null;
      if (current.status !== status || current.finishedAt !== finishedAt || current.deliveryWindow !== deliveryWindow || current.createdAt !== createdAt) {
        write({ ...current, status, finishedAt, deliveryWindow, createdAt });
      }
    }
  };

  const card = document.getElementById('home-tracking');
  if (!card) return;
  const caption = document.getElementById('home-tracking-status');
  const windowLabel = document.getElementById('home-tracking-window');
  const steps = card.querySelector('.tracking-card-steps');
  let timer;
  let loading = false;

  function show(entry) {
    const remaining = entry?.finishedAt ? entry.finishedAt + keepFinishedMs - Date.now() : null;
    card.hidden = !entry || (remaining !== null && remaining <= 0);
    if (card.hidden) return;
    const params = new URLSearchParams({ ref: entry.orderId });
    if (entry.token) params.set('token', entry.token);
    card.href = '/track-order#' + params;
    caption.textContent = Object.hasOwn(labels, entry.status) ? labels[entry.status] : 'View order status';
    windowLabel.textContent = schedule(entry).short;
    windowLabel.hidden = !windowLabel.textContent;
    const stage = stages.indexOf(entry.status);
    steps.hidden = stage < 0;
    Array.from(steps.children).forEach((step, index) => {
      step.classList.toggle('complete', index < stage || entry.status === 'done');
      if (index === stage) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
  }

  async function refresh() {
    if (document.hidden || loading) return;
    clearTimeout(timer);
    loading = true;
    try {
      const latest = await fetch('/api/orders/tracking-account', { cache: 'no-store' });
      if (!latest.ok) throw new Error('Tracking unavailable');
      const account = await latest.json();
      if (account.signedIn) {
        const order = account.order;
        show(order && { ...order, finishedAt: window.neerbekuTracking.accountFinishedAt(order) });
        return;
      }

      const entry = read();
      show(entry);
      if (card.hidden || entry.finishedAt) return;
      const response = await fetch('/api/orders/track', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: entry.orderId, token: entry.token })
      });
      if (!sameOrder(read(), entry)) return;
      if (response.status === 404) {
        try { localStorage.removeItem(storageKey); } catch {}
        show(null);
      } else if (response.ok) {
        const { status, deliveryWindow, createdAt } = await response.json();
        window.neerbekuTracking.recordStatus(entry, status, deliveryWindow, createdAt);
        show(read());
      }
    } catch {
      // Keep the last confirmed state while the connection recovers.
    } finally {
      clearTimeout(timer);
      loading = false;
      timer = setTimeout(refresh, 20000);
    }
  }

  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', event => { if (!event.key || event.key === storageKey) void refresh(); });
  document.addEventListener('visibilitychange', refresh);
  void refresh();
})();
