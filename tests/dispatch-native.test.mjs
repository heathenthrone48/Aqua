import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const workerCode = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const token = 'android_registration_token_for_test_only_12345';
const other = 'android_registration_token_for_other_phone_123';
const primary = 'https://oauth2.googleapis.com/token';
const fcm = 'https://fcm.googleapis.com/v1/projects/test-project/messages:send';
const success = () => Response.json({ access_token: 'test_access_token', expires_in: 3600 });

async function run({ oauth, send, path = 'native-test', user = 'staff@gmail.com', cookie = true, eligible = true }) {
  // A fresh instance per scenario prevents token-cache leakage between tests.
  const instance = (await import('data:text/javascript,' + encodeURIComponent(workerCode) + '#' + crypto.randomUUID())).default;
  const calls = [];
  let registered = false;
  const env = {
    DISPATCH_GOOGLE_EMAILS: 'staff@gmail.com',
    DISPATCH_FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
      type: 'service_account', project_id: 'test-project',
      client_email: 'push@test-project.iam.gserviceaccount.com', private_key_id: 'mock-key',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    }),
    DB: { prepare(sql) { return { bind(...args) { return {
      async first() { assert.match(sql, /FROM auth_sessions/); return { google_sub: 'test', email: user }; },
      async run() {
        if (sql.startsWith('INSERT INTO dispatch_native_devices')) { registered = true; assert.equal(args[0], token); }
        else assert.match(sql, /UPDATE dispatch_native_devices SET last_test_at/);
        return { meta: { changes: Number(eligible) } };
      },
      async all() {
        assert.match(sql, /s.expires_at > \? AND p.device_token = \? AND p.token_hash = \?/);
        return { results: [token, other].filter(value => value === args[1]).map(device_token => ({ device_token, email: user })) };
      }
    }; } }; } },
    TELEGRAM_ORDERS: { fetch() { assert.fail('Test must not notify Telegram'); } }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push(url);
    if (url === primary) {
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'manual');
      const form = new URLSearchParams(options.body);
      assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const [header, claims, signature] = form.get('assertion').split('.');
      assert.equal(JSON.parse(Buffer.from(header, 'base64url')).kid, 'mock-key');
      assert.deepEqual(Object.fromEntries(Object.entries(JSON.parse(Buffer.from(claims, 'base64url'))).filter(([k]) => ['aud', 'iss', 'scope'].includes(k))), {
        aud: primary, iss: 'push@test-project.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/firebase.messaging'
      });
      assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + claims), publicKey, Buffer.from(signature, 'base64url')));
      return oauth(url);
    }
    assert.equal(url, fcm);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers.Authorization, 'Bearer test_access_token');
    assert.deepEqual(JSON.parse(options.body), {
      message: { token, data: { kind: 'dispatch_test', order_ref: 'NB-TEST-PREVIEW', order_items: '2 × Bisleri 20L Can', order_total: '₹232.00', delivery_window: '10 AM–12 PM IST (sample)' }, android: { priority: 'HIGH', ttl: '60s' } }
    });
    return send ? send() : Response.json({ name: 'projects/test-project/messages/test' });
  };
  try {
    const response = await instance.fetch(new Request('https://neerbeku.test/api/dispatch/' + path, {
      method: 'POST', headers: { Origin: 'https://neerbeku.test', ...(cookie ? { Cookie: '__Host-neerbeku_session=test-session' } : {}) },
      body: JSON.stringify({ deviceToken: token })
    }), env, { waitUntil: () => assert.fail('The Android test must not start order side effects') });
    return { status: response.status, body: await response.json(), calls, registered };
  } finally { globalThis.fetch = originalFetch; }
}

test('authorized enrollment does not contact Google or Telegram', async () => {
  assert.deepEqual(await run({ path: 'native-device' }), { status: 200, body: { registered: true }, calls: [], registered: true });
});
test('unsigned, unauthorized and rate-limited requests cannot send', async () => {
  for (const [options, status] of [[{ cookie: false }, 401], [{ user: 'other@gmail.com' }, 401], [{ eligible: false }, 409]]) {
    const result = await run(options);
    assert.equal(result.status, status);
    assert.deepEqual(result.calls, []);
  }
});
test('primary authorization sends exactly one alert to the enrolled phone', async () => {
  const result = await run({ oauth: success });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { accepted: true });
  assert.deepEqual(result.calls, [primary, fcm]);
});
test('a transient authorization failure retries only the official token endpoint', async () => {
  for (const failure of [() => { throw new TypeError('mock network failure'); }, () => new Response(null, { status: 503 })]) {
    let count = 0;
    const result = await run({ oauth: () => count++ ? success() : failure() });
    assert.equal(result.status, 200);
    assert.deepEqual(result.calls, [primary, primary, fcm]);
  }
});
test('OAuth and Firebase redirects are rejected without forwarding credentials', async () => {
  const redirect = () => Response.redirect('https://example.test/');
  const oauth = await run({ oauth: redirect });
  assert.match(oauth.body.error, /unexpected redirect/);
  assert.deepEqual(oauth.calls, [primary]);
  const send = await run({ oauth: success, send: redirect });
  assert.match(send.body.error, /unexpected redirect/);
  assert.deepEqual(send.calls, [primary, fcm]);
});
test('a rejected key is not retried; two failed attempts cannot trigger a push', async () => {
  const rejected = await run({ oauth: () => Response.json({ error: 'invalid_grant' }, { status: 400 }) });
  assert.match(rejected.body.error, /invalid_grant/);
  assert.deepEqual(rejected.calls, [primary]);
  const down = await run({ oauth: () => { throw new TypeError('mock network failure'); } });
  assert.match(down.body.error, /after retrying/);
  assert.deepEqual(down.calls, [primary, primary]);
});
test('FCM sender mismatch is distinct from OAuth failure', async () => {
  const result = await run({ oauth: success, send: () => Response.json({ error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } }, { status: 403 }) });
  assert.equal(result.status, 502);
  assert.match(result.body.error, /different Firebase projects/);
  assert.deepEqual(result.calls, [primary, fcm]);
});
test('a saved order queues Android independently of Telegram; duplicates do not resend', async () => {
  const instance = (await import('data:text/javascript,' + encodeURIComponent(workerCode) + '#' + crypto.randomUUID())).default;
  const trackingToken = 'a'.repeat(64);
  const trackingHash = createHash('sha256').update(trackingToken).digest('hex');
  let saved = false, telegram = 0, send = 0, auth = 0;
  const background = [];
  const env = {
    ORS_API_KEY: 'test',
    DISPATCH_GOOGLE_EMAILS: 'staff@gmail.com',
    DISPATCH_FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
      type: 'service_account', project_id: 'test-project',
      client_email: 'push@test-project.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    }),
    DB: { prepare(sql) { return {
      async all() { return { results: [] }; },
      bind() { return {
        async first() {
          if (sql.includes('INSERT INTO orders')) { saved = true; return { order_id: 'NB-1001' }; }
          if (sql.includes('COUNT(*) AS open')) return { open: 0 };
          return saved && /FROM orders/.test(sql) ? { order_id: 'NB-1001', telegram_status: 'sent', order_json: JSON.stringify({ trackingHash }) } : null;
        },
        async run() { return { meta: { changes: 1 } }; },
        async all() { return { results: [{ device_token: token, email: 'staff@gmail.com' }, { device_token: other, email: 'removed@gmail.com' }] }; }
      }; }
    }; } },
    TELEGRAM_ORDERS: { async fetch() { assert.ok(saved); telegram++; return Response.json({ success: true }); } }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (url.startsWith('https://api.heigit.org/')) {
      return Response.json({ features: [{ properties: { summary: { distance: 500 } }, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } }] });
    }
    assert.ok(saved);
    if (url === primary) { if (auth++ === 0) throw new TypeError('mock network failure'); return success(); }
    assert.equal(url, fcm);
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(JSON.parse(options.body), {
      message: { token, data: { kind: 'dispatch_order', order_ref: 'NB-1001', order_items: '1 × Bisleri 10L Can', order_total: '₹150.00', delivery_window: 'Morning (8 AM–11 AM) - 2026-12-05 (IST)' }, android: { priority: 'HIGH', ttl: '300s' } }
    });
    send++;
    return Response.json({ name: 'projects/test-project/messages/mock' });
  };
  try {
    const request = () => new Request('https://neerbeku.test/api/orders', {
      method: 'POST', headers: { Origin: 'https://neerbeku.test' },
      body: JSON.stringify({
        trackingToken, name: 'Local test only', phone: '9000000001', address: 'Test fixture',
        deliveryWindow: 'Today - Morning (8 AM–11 AM) - 2026-12-05 (IST)', latitude: 12.8, longitude: 77.7, bill: '₹150',
        items: [{ productId: 'Bisleri 10L Can', name: 'Bisleri 10L Can', quantity: 1, unitPrice: 130, lineTotal: 130 }]
      })
    });
    const ctx = { waitUntil: promise => background.push(promise) };
    const placed = await instance.fetch(request(), env, ctx);
    assert.equal(placed.status, 200, JSON.stringify(await placed.clone().json()));
    const dup = await instance.fetch(request(), env, ctx);
    assert.equal((await dup.json()).duplicate, true);
    await Promise.all(background);
    assert.equal(background.length, 1);
    assert.equal(send, 1);
    assert.equal(telegram, 1);
  } finally { globalThis.fetch = originalFetch; }
});


test('native order summary never copies private fields or unrecognized free text', async () => {
  const { nativeOrderSummary } = await import('data:text/javascript,' +
    encodeURIComponent(workerCode + '\nexport { nativeOrderSummary };'));
  const summary = nativeOrderSummary({
    orderId: 'ref', name: 'Private name', phone: '1111111111', address: 'Private address', notes: 'Private notes',
    bill: '?345.00', deliveryWindow: 'Ring 1111111111 at Private address',
    items: [{ productId: 'custom-item', name: 'Private free text', quantity: 1 },
      { productId: 'Bisleri 20L Can', quantity: 2 },
      { productId: 'Bisleri 10L Can', quantity: 1 },
      { productId: 'Bisleri 5L Bottle', quantity: 1 }]
  });
  assert.deepEqual(summary, { order_ref: 'ref', order_items: '1 × Store item · 2 × Bisleri 20L Can · 1 × Bisleri 10L Can · +1 more', order_total: '₹345.00', delivery_window: '' });
});
