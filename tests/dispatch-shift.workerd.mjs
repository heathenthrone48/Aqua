import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const runtime = new Miniflare(convertV4MiniflareOptions({
  modules: [{
    type: 'ESModule', path: 'worker.js', contents: await readFile(process.argv[2] || 'worker.js', 'utf8')
  }],
  compatibilityDate: '2026-09-22',
  d1Databases: { DB: 'dispatch-shift' },
  bindings: { DISPATCH_GOOGLE_EMAILS: 'staff@example.com' }
}));
const target = '2026-12-05';
const seconds = value => Date.parse(value) / 1000;
const cookie = '__Host-neerbeku_session=dispatch-fixture';
const assigned = '2026-12-04T17:00:00Z'; // 22:30 IST yesterday
const thisShift = '2026-12-04T18:45:00Z'; // 00:15 IST today

try {
  const db = await runtime.getD1Database('DB');
  for (const file of ['google-auth-schema.sql', 'migrations/0005_orders.sql',
    'migrations/0006_dispatch_decisions.sql', 'migrations/0007_dispatch_fulfillment.sql',
    'migrations/0010_dispatch_decline_reason.sql', 'migrations/0011_dispatch_packing.sql']) {
    for (const stmt of (await readFile(file, 'utf8')).split(';').map(s => s.trim()).filter(Boolean)) {
      await db.prepare(stmt).run();
    }
  }
  await db.prepare("INSERT INTO auth_users VALUES ('staff','staff@example.com','Staff',0,0)").run();
  await db.prepare("INSERT INTO auth_users VALUES ('visitor','visitor@example.com','Visitor',0,0)").run();
  for (const [token, user] of [['dispatch-fixture','staff'], ['visitor-fixture','visitor']]) {
    const hash = createHash('sha256').update(token).digest('hex');
    await db.prepare('INSERT INTO auth_sessions VALUES (?, ?, ?, 0)')
      .bind(hash, user, Math.floor(Date.now() / 1000) + 3600).run();
  }
  const insert = db.prepare(`INSERT INTO orders (order_id, created_at, customer_name, phone, address,
    items_json, total_amount, delivery_window, order_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const fixture = (id, placedAt, window) => insert.bind(id, seconds(placedAt), 'Sample customer', '0000000000',
    'Fictional address', '[{"name":"20L with exchange","quantity":2}]', 250, window, '{}');
  await db.batch([
    fixture('NB-PRIOR-SCHEDULED', assigned, 'Tomorrow - Morning (8 AM–11 AM) - 2026-12-05 (IST)'),
    fixture('NB-DATE-FIRST', assigned, '2026-12-05 - Midday (11 AM–2 PM) (IST)'),
    fixture('NB-LATE-NEW', assigned, 'ASAP - Within 1-2 Hours'),
    fixture('NB-LATE-OUT', assigned, 'Today - Morning (8 AM–11 AM) - 2026-12-04 (IST)'),
    fixture('NB-LATE-DONE', assigned, 'ASAP - Within 1-2 Hours'),
    fixture('NB-LATE-DECLINED', assigned, 'ASAP - Within 1-2 Hours'),
    fixture('NB-TODAY-ASAP', thisShift, 'ASAP - Within 1-2 Hours'),
    fixture('NB-FUTURE', thisShift, '2026-12-06 - Morning (8 AM–11 AM) (IST)'),
    fixture('NB-LEGACY', thisShift, 'Legacy window'),
    fixture('NB-BAD-DATE', thisShift, '2026-02-31 - Morning (8 AM–11 AM) (IST)')
  ]);
  const decision = db.prepare('INSERT INTO dispatch_decisions (order_id, decision, google_sub, decided_at, fulfillment_stage) VALUES (?, ?, ?, 0, ?)');
  await db.batch([
    decision.bind('NB-LATE-OUT','accepted','staff','out'),
    decision.bind('NB-LATE-DONE','accepted','staff','done'),
    decision.bind('NB-LATE-DECLINED','declined','staff',null)
  ]);

  const request = (path, session = cookie) => runtime.dispatchFetch('http://dispatch.test/api/dispatch/' + path,
    { headers: session ? { cookie: session } : {} });
  const receive = async (path, session = cookie) => {
    const resp = await request(path, session);
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('Cache-Control'), 'no-store');
    return await resp.json();
  };
  const shift = 'orders?view=shift&day=' + target;
  assert.equal((await request(shift, '')).status, 401);
  assert.equal((await request('order?id=NB-FUTURE', '__Host-neerbeku_session=visitor-fixture')).status, 401);
  assert.equal((await request('order?id=NB-FUTURE', '')).status, 401);
  assert.equal((await request('order?id=../x')).status, 400);
  assert.equal((await request('order?id=NB-UNKNOWN')).status, 404);
  assert.equal((await request('orders?day=2026-02-31')).status, 400);
  assert.equal((await request('orders?day=' + target + '&view=unknown')).status, 400);
  const { orders, nextOffset } = await receive(shift);
  assert.equal(nextOffset, null);
  assert.deepEqual(orders.map(o => o.id), ['NB-LATE-NEW', 'NB-LATE-OUT', 'NB-BAD-DATE', 'NB-LEGACY',
    'NB-TODAY-ASAP', 'NB-PRIOR-SCHEDULED', 'NB-DATE-FIRST']);
  assert.deepEqual(orders.filter(o => o.carryover).map(o => o.id), ['NB-LATE-NEW','NB-LATE-OUT']);
  assert.equal(orders.find(o => o.id === 'NB-PRIOR-SCHEDULED').deliveryDay, target);
  assert.equal(orders.find(o => o.id === 'NB-TODAY-ASAP').deliveryDay, target);
  const history = await receive('orders?day=2026-12-04');
  assert.equal(history.orders.length, 6);
  assert.ok(history.orders.some(o => o.id === 'NB-LATE-DECLINED'));
  assert.ok(!(await receive('orders?view=placed&day=' + target)).orders.some(o => o.id === 'NB-DATE-FIRST'));
  assert.equal((await receive('order?id=NB-FUTURE')).order.id, 'NB-FUTURE');

  await db.batch(Array.from({ length: 103 }, (_, n) =>
    fixture('NB-PAGE-' + String(n).padStart(3, '0'), thisShift, 'ASAP - Within 1-2 Hours')));
  const first = await receive(shift);
  const second = await receive(shift + '&offset=' + first.nextOffset);
  assert.equal(first.nextOffset, 100);
  assert.equal(first.orders.length, 100);
  assert.equal(second.nextOffset, null);
  assert.equal(new Set([...first.orders, ...second.orders].map(o => o.id)).size, 110);
  const batch = (data, session = cookie, origin = 'http://dispatch.test') => runtime.dispatchFetch(
    'http://dispatch.test/api/dispatch/batch-decision', {
      method: 'POST', headers: { origin, cookie: session }, body: JSON.stringify(data)
    });
  const accept = orderIds => ({ orderIds, decision: 'accepted' });
  assert.equal((await batch(accept(['NB-LEGACY']), '')).status, 401);
  assert.equal((await batch(accept(['NB-LEGACY']), '__Host-neerbeku_session=visitor-fixture')).status, 401);
  assert.equal((await batch(accept(['NB-LEGACY']), cookie, 'http://outside.test')).status, 403);
  assert.equal((await batch(accept(['NB-LEGACY','NB-LEGACY']))).status, 400);
  assert.equal((await batch({orderIds:['NB-LEGACY'],decision:'declined'})).status, 400);
  assert.equal((await batch(accept(['NB-LEGACY','NB-LATE-OUT']))).status, 409);
  assert.equal((await batch(accept(['NB-LEGACY','NB-DOES-NOT-EXIST']))).status, 409);
  assert.equal(await db.prepare("SELECT decision FROM dispatch_decisions WHERE order_id='NB-LEGACY'").first(), null);
  const packed = await batch(accept(['NB-LATE-NEW','NB-LEGACY']));
  assert.equal(packed.status, 200);
  const accepted = await packed.json();
  assert.equal(accepted.updated, 2);
  assert.match(accepted.receipt, /^[0-9a-f-]{36}$/);
  assert.equal(accepted.undoSeconds, 30);
  assert.equal((await receive('order?id=NB-LATE-NEW')).order.decision, 'accepted');

  const decline = orderIds => ({ orderIds, decision:'declined', reason:'out_of_stock' });
  const race = await Promise.all([batch(decline(['NB-PAGE-000','NB-PAGE-001'])),
    batch(accept(['NB-PAGE-000','NB-PAGE-002']))]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  const ids = ['NB-PAGE-000', 'NB-PAGE-001', 'NB-PAGE-002'];
  const {results:written} = await db.prepare("SELECT order_id, decision, decline_reason FROM dispatch_decisions WHERE order_id IN (?, ?, ?) ORDER BY order_id").bind(...ids).all();
  const declineWon = race[0].status === 200;
  assert.deepEqual(written.map(row => [row.order_id, row.decision, row.decline_reason]), declineWon ?
    [[ids[0],'declined','out_of_stock'],[ids[1],'declined','out_of_stock']] :
    [[ids[0],'accepted',null],[ids[2],'accepted',null]]);
  const declined = await batch(decline(['NB-DATE-FIRST']));
  assert.equal(declined.status, 200);
  assert.deepEqual(await db.prepare("SELECT decline_reason FROM dispatch_decisions WHERE order_id='NB-DATE-FIRST'").first(),
    {decline_reason:'out_of_stock'});
  const dispatchPost = (action, data, session = cookie) => runtime.dispatchFetch(
    'http://dispatch.test/api/dispatch/' + action, {
      method: 'POST', headers: { origin: 'http://dispatch.test', cookie: session }, body: JSON.stringify(data)
    });
  const pack = (orderId, itemIndex = 0, packed = true) => dispatchPost('pack-item', { orderId, itemIndex, packed });
  const advance = orderIds => dispatchPost('packing-out', { orderIds });
  const undo = (receipt, session) => dispatchPost('undo-accept', { receipt }, session);
  assert.equal((await undo(accepted.receipt, '')).status, 401);
  assert.equal((await undo(accepted.receipt, '__Host-neerbeku_session=visitor-fixture')).status, 401);
  await db.prepare("UPDATE orders SET items_json = ? WHERE order_id = 'NB-LATE-NEW'")
    .bind(JSON.stringify([{name:'Two cans',quantity:2},{name:'One case',quantity:1}])).run();
  assert.equal((await advance(['NB-LATE-NEW','NB-LEGACY'])).status, 409);
  assert.equal((await pack('NB-LATE-NEW', 2)).status, 409);
  assert.equal((await pack('NB-LATE-NEW', -1)).status, 400);
  const twoPacks = await Promise.all([pack('NB-LATE-NEW', 0), pack('NB-LATE-NEW', 1)]);
  assert.deepEqual(twoPacks.map(response => response.status), [200, 200]);
  assert.deepEqual((await receive('order?id=NB-LATE-NEW')).order.packed, [0,1]);
  assert.equal((await undo(accepted.receipt)).status, 409);
  assert.equal((await advance(['NB-LATE-NEW','NB-LEGACY'])).status, 409);
  assert.equal((await receive('order?id=NB-LATE-NEW')).order.stage, null);
  assert.equal((await pack('NB-LEGACY')).status, 200);
  assert.deepEqual(await (await pack('NB-LATE-NEW', 1, false)).json(), { packed: [0] });
  assert.equal((await advance(['NB-LATE-NEW','NB-LEGACY'])).status, 409);
  assert.equal((await pack('NB-LATE-NEW', 1)).status, 200);
  assert.deepEqual(await (await advance(['NB-LATE-NEW','NB-LEGACY'])).json(), { updated:2 });
  assert.equal((await receive('order?id=NB-LEGACY')).order.stage, 'out');
  assert.equal((await receive('order?id=NB-LATE-NEW')).order.stage, 'out');
  assert.equal((await pack('NB-LATE-NEW', 0, false)).status, 409);
  const undone = await (await batch(accept(['NB-PAGE-010','NB-PAGE-011']))).json();
  assert.deepEqual(await (await undo(undone.receipt)).json(), { updated:2 });
  assert.equal((await receive('order?id=NB-PAGE-010')).order.decision, null);
  assert.equal((await undo(undone.receipt)).status, 409);
  const expired = await (await batch(accept(['NB-PAGE-012']))).json();
  await db.prepare('UPDATE dispatch_decisions SET decided_at = 0 WHERE accept_receipt = ?').bind(expired.receipt).run();
  assert.equal((await undo(expired.receipt)).status, 409);
  console.log('PASS: shared packing checks, no partial movement, protected and expiring Undo');
  console.log('PASS: staff-only atomic bulk decisions, no partial writes on conflict, decline reasons persisted');
  console.log('PASS: workerd/D1 IST boundary, due dates, carryovers, terminal exclusion, history, staff-only lookup and pagination');
} finally { await runtime.dispose(); }
