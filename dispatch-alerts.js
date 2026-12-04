'use strict';
(() => {
  if (document.documentElement.dataset.dispatchNative === 'true') return;
  const board = document.getElementById('dispatch');
  const button = document.getElementById('dispatch-alerts');
  const feedback = document.getElementById('dispatch-alerts-status');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  const test = document.createElement('button');
  test.type = 'button';
  test.hidden = true;
  test.textContent = 'Send test alert';
  button.after(test);
  let registration, publicKey, enabled = false, revision = 0;
  async function request(path, data) {
    const options = { cache: 'no-store' };
    if (data) Object.assign(options, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const response = await fetch('/api/dispatch/' + path, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Notifications could not be updated. Try again.');
    return result;
  }
  function showState() {
    button.textContent = enabled ? 'Turn off order alerts' : 'Enable order alerts';
    test.hidden = !enabled;
  }
  async function registerWorker() {
    await navigator.serviceWorker.register('/dispatch-alerts-sw.js', { scope: '/dispatch' });
    return navigator.serviceWorker.ready;
  }
  async function sync() {
    const version = ++revision;
    button.hidden = true;
    test.hidden = true;
    feedback.textContent = '';
    enabled = false;
    publicKey = null;
    if (board.hidden) return;
    try {
      const result = await request('push-key');
      if (version !== revision || !result.publicKey) return;
      publicKey = result.publicKey;
      if (Notification.permission === 'granted') {
        registration = await registerWorker();
        const subscription = await registration.pushManager.getSubscription();
        if (version !== revision) return;
        if (subscription) {
          await request('push-subscription', { endpoint: subscription.endpoint });
          if (version !== revision) return;
          enabled = true;
        }
      }
    } catch {
      if (version === revision && publicKey) feedback.textContent = 'Could not check order alerts.';
    }
    if (version === revision && publicKey) {
      showState();
      button.hidden = false;
    }
  }
  button.addEventListener('click', async () => {
    if (!publicKey || board.hidden) return;
    const version = revision;
    button.disabled = true;
    feedback.textContent = '';
    try {
      if (!enabled && await Notification.requestPermission() !== 'granted') {
        feedback.textContent = 'Allow notifications in Android or Chrome settings to receive order alerts.';
        return;
      }
      if (version !== revision) return;
      registration ||= await registerWorker();
      const existing = await registration.pushManager.getSubscription();
      if (version !== revision) return;
      if (enabled && existing) {
        await request('push-subscription', { endpoint: existing.endpoint, remove: true });
        await existing.unsubscribe();
        enabled = false;
      } else {
        const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
        const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        if (version !== revision) return;
        await request('push-subscription', { endpoint: subscription.endpoint });
        enabled = true;
      }
      if (version === revision) showState();
    } catch {
      if (version === revision) feedback.textContent = 'Could not update order alerts. Try again.';
    } finally {
      button.disabled = false;
    }
  });
  test.addEventListener('click', async () => {
    if (!enabled || board.hidden) return;
    test.disabled = true;
    feedback.textContent = 'Preparing a test alert…';
    try {
      const current = await registration?.pushManager.getSubscription();
      if (!current) throw new Error('Enable order alerts on this device first.');
      const result = await request('push-test', { endpoint: current.endpoint });
      feedback.textContent = 'Test queued. Go to your Home screen now and check notifications in about ' +
        result.delaySeconds + ' seconds. No order was placed.';
    } catch (error) {
      feedback.textContent = error.message || 'Could not queue the test alert. Try again.';
    } finally {
      setTimeout(() => { test.disabled = false; }, 10_000);
    }
  });
  new MutationObserver(sync).observe(board, { attributes: true, attributeFilter: ['hidden'] });
  void sync();
})();
