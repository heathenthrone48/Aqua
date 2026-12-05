'use strict';
(() => {
  const storageKey = 'neerbeku-latest-tracking';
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
    card.href = '/track-order#' + new URLSearchParams({ ref: entry.orderId, token: entry.token });
    caption.textContent = Object.hasOwn(labels, entry.status) ? labels[entry.status] : 'View order status';
    if (remaining !== null) timer = setTimeout(refresh, remaining);
  }

  async function refresh() {
    if (document.hidden) return;
    clearTimeout(timer);
    const entry = read();
    show(entry);
    if (loading || card.hidden || entry.finishedAt) return;

    loading = true;
    try {
      const response = await fetch('/api/orders/track', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: entry.orderId, token: entry.token })
      });
      if (!sameOrder(read(), entry)) return;
      if (response.status === 404) {
        try { localStorage.removeItem(storageKey); } catch {}
      } else if (response.ok) {
        const { status } = await response.json();
        window.neerbekuTracking.recordStatus(entry, status);
      }
    } catch {
      // Keep the link visible when the connection drops.
    } finally {
      loading = false;
      clearTimeout(timer);
      const current = read();
      show(current);
      if (!card.hidden && !current.finishedAt) timer = setTimeout(refresh, 20000);
    }
  }

  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', event => { if (!event.key || event.key === storageKey) void refresh(); });
  document.addEventListener('visibilitychange', refresh);
  void refresh();
})();
