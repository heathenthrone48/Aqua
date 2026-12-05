'use strict';
(() => {
  let deviceToken = null;
  try { deviceToken = sessionStorage.getItem('neerbeku-native-dispatch'); } catch {}

  function captureDeviceHint() {
    const params = new URLSearchParams(location.hash.slice(1));
    const hint = params.get('native-alerts');
    if (hint !== null) {
      // Drop the device token without discarding the notification's order link.
      params.delete('native-alerts');
      history.replaceState(history.state, '', location.pathname + location.search + (params.size ? '#' + params : ''));
      try { sessionStorage.setItem('neerbeku-native-dispatch', hint); } catch {}
      deviceToken = hint;
    }
  }

  const board = document.getElementById('dispatch');
  const settings = document.getElementById('dispatch-alerts-settings');
  const feedback = document.getElementById('dispatch-alerts-status');
  const result = document.getElementById('dispatch-alerts-result');
  const test = document.getElementById('dispatch-alerts-test');
  captureDeviceHint();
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
    result.textContent = '';
    settings.hidden = deviceToken === null;
    if (deviceToken !== null) document.getElementById('install').hidden = true;
    if (board.hidden || deviceToken === null) return;
    if (deviceToken === 'off') {
      feedback.textContent = 'Alerts off. In Android Settings, allow notifications for NeerBeku Team, then reopen the app.';
      return;
    }
    if (!/^[A-Za-z0-9_.:-]{30,4096}$/.test(deviceToken)) {
      feedback.textContent = 'Alerts not connected. Reopen NeerBeku Team to retry.';
      return;
    }
    try {
      await send('native-device');
      if (current !== revision) return;
      feedback.textContent = 'Alerts on for this device.';
      test.hidden = false;
    } catch (error) {
      if (current === revision) feedback.textContent = 'Alerts not connected. ' + (error.message || 'Reopen the app to retry.');
    }
  }

  test.addEventListener('click', async () => {
    const current = revision;
    if (board.hidden || test.hidden) return;
    test.disabled = true;
    result.textContent = 'Sending an Android test alert…';
    try {
      await send('native-test');
      if (current === revision) result.textContent = 'Google accepted the test. Check your Android notification tray.';
    } catch (error) {
      if (current === revision) result.textContent = error.message || 'Could not send the Android test.';
    } finally {
      setTimeout(() => { test.disabled = false; }, 20_000);
    }
  });
  window.addEventListener('hashchange', () => {
    const previous = deviceToken;
    captureDeviceHint();
    if (previous !== deviceToken) void sync();
  });
  new MutationObserver(sync).observe(board, { attributes: true, attributeFilter: ['hidden'] });
  void sync();
})();
