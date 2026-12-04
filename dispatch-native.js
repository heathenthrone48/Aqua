'use strict';
(() => {
  const hint = new URLSearchParams(location.hash.slice(1)).get('native-alerts');
  if (hint !== null) {
    // Strip the device registration token from the visible address and history immediately.
    history.replaceState(history.state, '', location.pathname + location.search);
    try { sessionStorage.setItem('neerbeku-native-dispatch', hint); } catch {}
  }
  let deviceToken = hint;
  if (deviceToken === null) {
    try { deviceToken = sessionStorage.getItem('neerbeku-native-dispatch'); } catch {}
  }
  if (deviceToken === null) return;
  const diagnostic = new URLSearchParams(location.search).get('androidPushTest') === '1';

  const board = document.getElementById('dispatch');
  const feedback = document.getElementById('dispatch-alerts-status');
  const test = document.createElement('button');
  test.type = 'button';
  test.hidden = true;
  test.textContent = 'Send Android test alert';
  document.getElementById('today').before(test);
  let revision = 0;
  async function send(path) {
    const response = await fetch('/api/dispatch/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      cache: 'no-store', body: JSON.stringify({ deviceToken })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not set up Android alerts.');
    return data;
  }

  async function sync() {
    const current = ++revision;
    test.hidden = true;
    feedback.textContent = '';
    if (board.hidden) return;
    if (deviceToken === 'off') {
      feedback.textContent = 'Open Android Settings for NeerBeku Dispatch if notifications are off, then reopen the app.';
      return;
    }
    if (!/^[A-Za-z0-9_.:-]{30,4096}$/.test(deviceToken)) {
      feedback.textContent = 'Android alerts could not start. Reopen NeerBeku Dispatch to retry.';
      return;
    }
    try {
      await send('native-device');
      if (current !== revision) return;
      if (diagnostic) {
        feedback.textContent = 'Android order alerts are on.';
        test.hidden = false;
      }
    } catch (error) {
      if (current === revision) feedback.textContent = error.message || 'Could not set up Android alerts.';
    }
  }

  test.addEventListener('click', async () => {
    const current = revision;
    if (board.hidden || test.hidden) return;
    test.disabled = true;
    feedback.textContent = 'Sending an Android test alert…';
    try {
      await send('native-test');
      if (current === revision) feedback.textContent = 'Google accepted the test. Check your Android notification tray.';
    } catch (error) {
      if (current === revision) feedback.textContent = error.message || 'Could not send the Android test.';
    } finally {
      setTimeout(() => { test.disabled = false; }, 20_000);
    }
  });
  new MutationObserver(sync).observe(board, { attributes: true, attributeFilter: ['hidden'] });
  void sync();
})();
