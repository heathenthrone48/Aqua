import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir } from 'node:fs/promises';

const code = await readFile(new URL('../worker.js', import.meta.url), 'utf8');
const worker = (await import('data:text/javascript,' + encodeURIComponent(code))).default;
const token = n => String(n).padStart(64, '0');

async function store() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(dir)).sort()) {
    if (/^00(05|06|07|10|11)_/.test(file)) db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  const sent = [];
  const statement = (sql, args = []) => {
    // Prices, stock and sessions are not what these tests are about.
    const real = /\borders\b/.test(sql);
    return {
      bind: (...values) => statement(sql, values),
      first: async () => real ? db.prepare(sql).get(...args) ?? null : null,
      all: async () => ({ results: real ? db.prepare(sql).all(...args) : [] }),
      run: async () => ({ meta: { changes: real ? Number(db.prepare(sql).run(...args).changes) : 0 } })
    };
  };
  const env = {
    ORS_API_KEY: 'test', DB: { prepare: sql => statement(sql) },
    TELEGRAM_ORDERS: { async fetch(_url, options) { sent.push(JSON.parse(options.body)); return Response.json({ success: true }); } }
  };
  const place = async fields => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ features: [{ properties: { summary: { distance: 500 } },
      geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } }] });
    try {
      const response = await worker.fetch(new Request('https://neerbeku.test/api/orders', {
        method: 'POST', headers: { Origin: 'https://neerbeku.test', 'CF-Connecting-IP': '203.0.113.7' },
        body: JSON.stringify({ name: 'Test', phone: '9000000001', address: 'Test fixture', deliveryWindow: 'ASAP',
          latitude: 12.8, longitude: 77.7, bill: '₹150',
          items: [{ productId: 'Bisleri 10L Can', name: 'x', quantity: 1, unitPrice: 130, lineTotal: 130 }], ...fields })
      }), env, { waitUntil() {} });
      return { status: response.status, ...await response.json() };
    } finally { globalThis.fetch = original; }
  };
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
  return { db, env, place, sent, count };
}

test('orders are numbered one after another and the number is used everywhere', async () => {
  const { db, place, sent } = await store();
  const ids = [];
  for (let n = 1; n <= 3; n++) ids.push((await place({ trackingToken: token(n) })).orderId);
  assert.deepEqual(ids, ['NB-1001', 'NB-1002', 'NB-1003']);
  assert.deepEqual(sent.map(order => order.orderId), ids);
  assert.deepEqual(db.prepare("SELECT json_extract(order_json, '$.orderId') AS id FROM orders ORDER BY order_id").all().map(row => row.id), ids);
});

test('numbering continues past 9999 and ignores other order references', async () => {
  const { db, place } = await store();
  const add = id => db.prepare("INSERT INTO orders VALUES (?, 1, 'n', 'p', 'a', '[]', 1, 'w', '{}', 'sent')").run(id);
  ['NEER-BLUE-4821', 'NB-TEST-9', 'NB-9999'].forEach(add);
  assert.equal((await place({ trackingToken: token(1) })).orderId, 'NB-10000');
  assert.equal((await place({ trackingToken: token(2) })).orderId, 'NB-10001');
});

test('retrying the same checkout returns the same order without saving or alerting twice', async () => {
  const { place, sent, count } = await store();
  const first = await place({ trackingToken: token(1) });
  const again = await place({ trackingToken: token(1) });
  assert.equal(again.duplicate, true);
  assert.equal(again.orderId, first.orderId);
  assert.equal(count(), 1);
  assert.equal(sent.length, 1);
});

test('two sends of one checkout at the same moment save one order', async () => {
  const { place, count } = await store();
  const results = await Promise.all([place({ trackingToken: token(1) }), place({ trackingToken: token(1) })]);
  assert.deepEqual(results.map(result => result.orderId), ['NB-1001', 'NB-1001']);
  assert.equal(count(), 1);
});

test('a page opened before this change still works, but a number clash is never reported as saved', async () => {
  const { place, count } = await store();
  const old = { orderId: 'NEER-BLUE-4821', trackingToken: token(1) };
  assert.equal((await place(old)).orderId, 'NEER-BLUE-4821');
  assert.equal((await place(old)).duplicate, true);
  const clash = await place({ ...old, trackingToken: token(2) });
  assert.equal(clash.status, 409);
  assert.equal(clash.success, undefined);
  assert.equal(count(), 1);
});

test('a visitor cannot choose a number from the server sequence or order without a checkout token', async () => {
  const { place, count } = await store();
  assert.equal((await place({ orderId: 'NB-9999999', trackingToken: token(1) })).status, 400);
  assert.equal((await place({})).status, 400);
  assert.equal(count(), 0);
});

test('one phone number can have three unfinished orders, and finishing one frees a place', async () => {
  const { db, place, count } = await store();
  const phones = ['9000000001', '+91 90000 00001', '90000-00001', '9000000001'];
  for (let n = 0; n < 3; n++) assert.equal((await place({ phone: phones[n], trackingToken: token(n) })).status, 200);
  assert.equal((await place({ phone: phones[3], trackingToken: token(3) })).status, 429);
  assert.equal((await place({ phone: '9000000002', trackingToken: token(4) })).status, 200);
  assert.equal((await place({ phone: phones[0], trackingToken: token(0) })).duplicate, true);
  db.exec("INSERT INTO dispatch_decisions (order_id, decision, google_sub, decided_at, fulfillment_stage) VALUES ('NB-1001', 'accepted', 't', 1, 'done')");
  assert.equal((await place({ phone: phones[3], trackingToken: token(3) })).status, 200);
  assert.equal(count(), 5);
});

test('an invalid mobile number is refused', async () => {
  const { place, count } = await store();
  for (const phone of ['0000000000', '12345678', '1234567890']) {
    assert.equal((await place({ phone, trackingToken: token(1) })).status, 400);
  }
  assert.equal(count(), 0);
});

test('rapid orders from one visitor are refused, but a limiter fault never blocks an order', async () => {
  const { env, place, count } = await store();
  env.ORDER_LIMITER = { limit: async ({ key }) => { assert.equal(key, '203.0.113.7'); return { success: false }; } };
  assert.equal((await place({ trackingToken: token(1) })).status, 429);
  env.ORDER_LIMITER = { limit: async () => { throw new Error('down'); } };
  assert.equal((await place({ trackingToken: token(1) })).status, 200);
  assert.equal(count(), 1);
});
