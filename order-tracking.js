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
    recordStatus(entry, status) {
      const current = read();
      if (!sameOrder(current, entry) || !Object.hasOwn(labels, status)) return;
      const finishedAt = status === 'done' || status === 'declined'
        ? current.finishedAt || Date.now() : null;
      if (current.status !== status || current.finishedAt !== finishedAt) {
        write({ ...current, status, finishedAt });
      }
    }
  };

  const card = document.getElementById('home-tracking');
  if (!card) return;
  const caption = document.getElementById('home-tracking-status');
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
        const { status } = await response.json();
        window.neerbekuTracking.recordStatus(entry, status);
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
