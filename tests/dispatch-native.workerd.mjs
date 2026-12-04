import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { generateKeyPairSync, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
const deviceToken = 'fixture_android_device_token_0123456789';
const calls = [];
let tokenRequests = 0;
const app = new Miniflare(convertV4MiniflareOptions({
  modules:[{ type:'ESModule', path:'worker.js', contents:await readFile(process.argv[2] || 'worker.js','utf8') }],
  compatibilityDate:'2026-09-22',
  d1Databases:{DB:'fixture'}, bindings:{
    DISPATCH_GOOGLE_EMAILS:'staff@gmail.com',
    DISPATCH_FIREBASE_SERVICE_ACCOUNT:JSON.stringify({type:'service_account',project_id:'test-project',
      client_email:'push@test-project.iam.gserviceaccount.com',private_key:privateKey.export({format:'pem',type:'pkcs8'})})
  }, outboundService:async request => {
    calls.push(request.url);
    if(request.url==='https://oauth2.googleapis.com/token') {
      if(tokenRequests++ === 0) return new Response(null,{status:503});
      assert.equal(new URLSearchParams(await request.text()).get('assertion').split('.').length,3);
      return Response.json({access_token:'fixture-token',expires_in:3600});
    }
    assert.equal(request.url,'https://fcm.googleapis.com/v1/projects/test-project/messages:send');
    assert.equal(request.headers.get('authorization'),'Bearer fixture-token');
    assert.deepEqual((await request.json()).message.data,{kind:'dispatch_test', order_ref:'NB-TEST-PREVIEW', order_items:'2 × Bisleri 20L Can', order_total:'₹232.00', delivery_window:'10 AM–12 PM IST (sample)'});
    return Response.json({name:'fixture-message'});
  }
}));
try {
  const db=await app.getD1Database('DB');
  for(const file of ['google-auth-schema.sql','migrations/0009_dispatch_native_devices.sql']) {
    for(const stmt of (await readFile(file,'utf8')).split(';').map(s=>s.trim()).filter(Boolean)) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO auth_users VALUES ('fixture','staff@gmail.com','Fixture',0,0)").run();
  await db.prepare("INSERT INTO auth_sessions VALUES (?, 'fixture', ?, 0)").bind(createHash('sha256').update('session-fixture').digest('hex'),Math.floor(Date.now()/1000)+3600).run();
  const post=path=>app.dispatchFetch('http://example.test/api/dispatch/'+path,{
    method:'POST',headers:{origin:'http://example.test',cookie:'__Host-neerbeku_session=session-fixture'},body:JSON.stringify({deviceToken})
  });
  const register=await post('native-device');
  assert.deepEqual(await register.json(),{registered:true});
  const send=await post('native-test');
  assert.deepEqual(await send.json(),{accepted:true});
  assert.deepEqual(calls, ['https://oauth2.googleapis.com/token', 'https://oauth2.googleapis.com/token', 'https://fcm.googleapis.com/v1/projects/test-project/messages:send']);
  assert.equal((await post('native-test')).status,409);
  assert.equal(calls.length,3);
  console.log('PASS: Bundled Worker + actual local D1 + transient OAuth failure + successful retry + mock single send + test cooldown');
} finally { await app.dispose(); }
