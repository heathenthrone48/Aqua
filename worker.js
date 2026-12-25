const MAINTENANCE_HTML = "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>NeerBeku — Opening Soon</title><style>\n*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px;background:#edf7fc;color:#12364d;font-family:Arial,sans-serif}main{max-width:560px;width:100%;text-align:center;background:#fff;padding:56px 28px;border-radius:24px;box-shadow:0 16px 60px #12364d12}.brand{font-size:30px;font-weight:800;color:#087eaf;margin:0 0 40px}.tag{font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#087eaf}h1{font-size:clamp(30px,7vw,44px);margin:16px 0 24px;line-height:1.1}p{font-size:17px;line-height:1.7;color:#506b7b;margin:12px 0}.thanks{font-size:14px;margin-top:32px}\n</style></head><body><main><div class=\"brand\">NeerBeku</div><div class=\"tag\">Opening soon</div><h1>We’re getting ready<br>to begin deliveries.</h1><p>We’re temporarily not accepting orders.</p><p>Please check back later for updates.</p><p class=\"thanks\">Thank you for your patience.</p></main></body></html>";

const DEFAULT_PRODUCT_PRICES = {
  "Bisleri 20L Can": { sellingPrice: 100, mrp: 100 },
  "Bisleri 10L Can": { sellingPrice: 130, mrp: 130 },
  "Bisleri 5L Bottle": { sellingPrice: 80, mrp: 80 },
  "Bisleri 2L Case": { sellingPrice: 250, mrp: 270 },
  "Bisleri 1L Case": { sellingPrice: 180, mrp: 240 },
  "Bisleri 500ml Case": { sellingPrice: 200, mrp: 240 },
  "Bailey 10L Can": { sellingPrice: 120, mrp: 120 },
  "Bailey 5L Can": { sellingPrice: 70, mrp: 70 },
  "Bailey 2L Case": { sellingPrice: 240, mrp: 315 },
  "Bailey 1L Case": { sellingPrice: 230, mrp: 230 },
  "Kinley 2L Case": { sellingPrice: 240, mrp: 315 },
  "Kinley 1L Case": { sellingPrice: 230, mrp: 300 },
  "Manual Water Dispenser Hand Pump": { sellingPrice: 150, mrp: 200 },
  "Automatic Electric Water Dispenser Pump": { sellingPrice: 250, mrp: 400 }
};

const PRODUCT_IDS = new Set([
  "Bisleri 20L Can",
  "Bisleri 10L Can",
  "Bisleri 5L Bottle",
  "Bisleri 2L Case",
  "Bisleri 1L Case",
  "Bisleri 500ml Case",
  "Bailey 10L Can",
  "Bailey 5L Can",
  "Bailey 2L Case",
  "Bailey 1L Case",
  "Kinley 2L Case",
  "Kinley 1L Case",
  "Manual Water Dispenser Hand Pump",
  "Automatic Electric Water Dispenser Pump"
]);

const TELEGRAM_ORDER_WORKER_URL = "https://water-order-sms.ashinsobharaj1.workers.dev/";

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

async function validPassword(request, env) {
  if (!env.ADMIN_PASSWORD) return false;

  const supplied = request.headers.get("Authorization") || "";
  const expected = `Bearer ${env.ADMIN_PASSWORD}`;

  const digest = async value =>
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value)
      )
    );

  const [a, b] = await Promise.all([
    digest(supplied),
    digest(expected)
  ]);

  return a.reduce((difference, value, index) =>
    difference | (value ^ b[index]), 0) === 0;
}


const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

async function verifyGoogleCredential(credential, clientId) {
  if (!credential || !clientId) throw new Error("Google sign-in is not configured");
  const parts = credential.split(".");
  if (parts.length !== 3) throw new Error("Invalid Google credential");
  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
  if (header.alg !== "RS256" || !header.kid) throw new Error("Invalid Google token header");
  const jwksResponse = await fetch("https://www.googleapis.com/oauth2/v3/certs", { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!jwksResponse.ok) throw new Error("Could not retrieve Google signing keys");
  const jwks = await jwksResponse.json();
  const jwk = jwks.keys.find(key => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) throw new Error("Unknown Google signing key");
  const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const validSignature = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, base64UrlToBytes(parts[2]), signedData);
  const now = Math.floor(Date.now() / 1000);
  if (!validSignature || !GOOGLE_ISSUERS.has(claims.iss) || claims.aud !== clientId || claims.exp <= now || (claims.nbf && claims.nbf > now) || !claims.sub || claims.email_verified !== true) {
    throw new Error("Google credential could not be verified");
  }
  return { sub: claims.sub, email: claims.email || "", name: claims.name || "Customer" };
}

async function sha256Hex(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function sessionCookie(token, maxAge = SESSION_TTL_SECONDS) {
  return `__Host-neerbeku_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function readSessionToken(request) {
  const cookies = request.headers.get("Cookie") || "";
  const pair = cookies.split(";").map(value => value.trim()).find(value => value.startsWith("__Host-neerbeku_session="));
  return pair ? pair.slice("__Host-neerbeku_session=".length) : "";
}

async function getCurrentUser(request, env) {
  const token = readSessionToken(request);
  if (!token) return null;
  const hash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(`SELECT users.google_sub, users.email, users.name FROM auth_sessions
    JOIN auth_users AS users ON users.google_sub = auth_sessions.google_sub
    WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > ?`).bind(hash, now).first();
  return row || null;
}

function adminGoogleEmails(env) {
  return new Set((env.ADMIN_GOOGLE_EMAILS || "").split(",").map(email => email.trim().toLowerCase()).filter(Boolean));
}

async function hasAdminAccess(request, env) {
  const approved = adminGoogleEmails(env);
  if (env.ADMIN_AUTH_MODE !== "google") return validPassword(request, env);
  const user = await getCurrentUser(request, env);
  const email = user?.email?.toLowerCase();
  return !!(user?.google_sub && email?.endsWith("@gmail.com") && approved.has(email));
}

const pushEncoder = new TextEncoder();
function toPushBase64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function dispatchStaffAllowed(email, env) {
  const normalized = email?.toLowerCase();
  const staff = (env.DISPATCH_GOOGLE_EMAILS || "").split(",").map(value => value.trim().toLowerCase());
  return Boolean(normalized && (adminGoogleEmails(env).has(normalized) || staff.includes(normalized)));
}
const nativeTokenPattern = /^[A-Za-z0-9_.:-]{30,4096}$/;
const googleMessagingOAuth = "https://oauth2.googleapis.com/token";
let nativeAccessToken = null;

function nativeMessagingConfig(env) {
  try {
    const value = JSON.parse(env.DISPATCH_FIREBASE_SERVICE_ACCOUNT || "null");
    if (value?.type !== "service_account" || !/^[a-z][a-z0-9-]{4,29}$/.test(value.project_id || "") ||
        !/^[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.gserviceaccount\.com$/.test(value.client_email || "") ||
        typeof value.private_key !== "string" || !value.private_key.startsWith("-----BEGIN PRIVATE KEY-----")) return null;
    return value;
  } catch {
    return null;
  }
}

const nativePushErrorText = {
  signing: "Cloudflare could not read the Firebase sender key. Check that the entire private JSON was copied.",
  oauth_network: "Cloudflare could not reach Google to authorize the Android alert after retrying.",
  oauth_timeout: "Google did not respond in time to authorize the Android alert. Try again.",
  oauth_invalid_grant: "Google rejected the Firebase sender key (invalid_grant). Check that its key is still active.",
  oauth_unauthorized: "Google did not authorize the Firebase sender. Check the service account and its messaging role.",
  oauth_redirect: "Google returned an unexpected redirect while authorizing the Android alert.",
  oauth_rejected: "Google rejected the Firebase sender’s token request.",
  messaging_sender_mismatch: "The Android app and Google sender belong to different Firebase projects.",
  messaging_redirect: "Firebase returned an unexpected redirect while sending the Android test.",
  messaging_network: "Google authorized the sender, but Cloudflare could not reach Firebase to send the test alert.",
  messaging_403: "Google accepted the key but denied sending. Check that the sender has Firebase Cloud Messaging API Admin and the FCM API is enabled."
};

function nativePushError(code) {
  const err = new Error(nativePushErrorText[code]);
  err.nativePushCode = code;
  return err;
}

async function nativeOAuthToken(service) {
  const identity = service.project_id + ":" + service.client_email + ":" + (service.private_key_id || "");
  const now = Math.floor(Date.now() / 1000);
  if (nativeAccessToken?.identity === identity && nativeAccessToken.until > now + 60) return nativeAccessToken.token;
  let assertion;
  try {
    const pem = service.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\\n|\s/g, "");
    const pkcs8 = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("pkcs8", pkcs8, algorithm, false, ["sign"]);
    const encode = value => toPushBase64(pushEncoder.encode(JSON.stringify(value)));
    const header = { alg: "RS256", typ: "JWT" };
    if (typeof service.private_key_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(service.private_key_id)) {
      header.kid = service.private_key_id;
    }
    const claims = encode(header) + "." + encode({
      iss: service.client_email, aud: googleMessagingOAuth,
      scope: "https://www.googleapis.com/auth/firebase.messaging", iat: now - 30, exp: now + 3300
    });
    const sign = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, pushEncoder.encode(claims)));
    assertion = claims + "." + toPushBase64(sign);
  } catch {
    throw nativePushError("signing");
  }
  let lastFailure = "oauth_network";
  const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString();
  for (const timeout of [5000, 10000]) {
    const signal = AbortSignal.timeout(timeout);
    let response, raw;
    try {
      // This Worker compatibility date does not support redirect: "error".
      // Handle redirect statuses without forwarding signing credentials.
      response = await fetch(googleMessagingOAuth, {
        method: "POST", redirect: "manual", signal,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body
      });
      if (response.status === 429 || response.status >= 500) {
        console.warn("Android alert OAuth HTTP failure", response.status);
        lastFailure = "oauth_network";
        if (response.body) await response.body.cancel().catch(() => {});
        continue;
      }
      raw = await response.text();
    } catch {
      lastFailure = signal.aborted ? "oauth_timeout" : "oauth_network";
      console.warn("Android alert OAuth transport failure", lastFailure);
      continue;
    }
    if (response.status >= 300 && response.status < 400) throw nativePushError("oauth_redirect");
    let result;
    try { result = JSON.parse(raw); } catch { result = null; }
    if (!response.ok || typeof result?.access_token !== "string" || !result.access_token) {
      if (result?.error === "invalid_grant") throw nativePushError("oauth_invalid_grant");
      if (["unauthorized_client", "invalid_client"].includes(result?.error) || response.status === 403) {
        throw nativePushError("oauth_unauthorized");
      }
      throw nativePushError("oauth_rejected");
    }
    nativeAccessToken = { identity, token: result.access_token, until: now + (Number(result.expires_in) || 300) };
    return nativeAccessToken.token;
  }
  throw nativePushError(lastFailure);
}

// Keep the push payload separate from checkout and Telegram data. In particular,
// do not copy any customer, contact, address, location or free-text notes.
const nativeTestSummary = {
  order_ref: "NB-TEST-PREVIEW",
  order_items: "2 × Bisleri 20L Can",
  order_total: "₹232.00",
  delivery_window: "10 AM–12 PM IST (sample)"
};

function nativeOrderSummary(order) {
  const productLines = order.items.slice(0, 3).map(item =>
    item.quantity + " × " + (Object.hasOwn(DEFAULT_PRODUCT_PRICES, item.productId) ? item.productId : "Store item")
  );
  if (order.items.length > 3) productLines.push("+" + (order.items.length - 3) + " more");
  const window = /^(?:Today - |Tomorrow - )?(?:Morning \(8 AM–11 AM\)|Midday \(11 AM–2 PM\)|Afternoon \(2 PM–5 PM\)|Evening \(5 PM–8 PM\)) - (\d{4}-\d{2}-\d{2}) \(IST\)$/.exec(order.deliveryWindow);
  const scheduled = /^(\d{4}-\d{2}-\d{2}) - (?:Morning \(8 AM–11 AM\)|Midday \(11 AM–2 PM\)|Afternoon \(2 PM–5 PM\)|Evening \(5 PM–8 PM\)) \(IST\)$/.test(order.deliveryWindow);
  const delivery = window || scheduled
    ? order.deliveryWindow.replace(/^(Today|Tomorrow) - /, "")
    : order.deliveryWindow === "ASAP - Within 1-2 Hours" ? "ASAP · within 1–2 hours" : "";
  return {
    order_ref: order.orderId,
    order_items: productLines.join(" · "),
    order_total: "₹" + order.bill.slice(1),
    delivery_window: delivery
  };
}

async function nativePushForDevices(env, service, kind, target = null, summary = {}) {
  const now = Math.floor(Date.now() / 1000);
  const { results = [] } = await env.DB.prepare(
    "SELECT p.device_token, p.token_hash, u.email FROM dispatch_native_devices p " +
    "JOIN auth_sessions s ON s.token_hash = p.token_hash " +
    "JOIN auth_users u ON u.google_sub = s.google_sub WHERE s.expires_at > ?" +
    (target ? " AND p.device_token = ? AND p.token_hash = ?" : "")
  ).bind(...(target ? [now, target.deviceToken, target.tokenHash] : [now])).all();
  const devices = results.filter(row => dispatchStaffAllowed(row.email, env) && nativeTokenPattern.test(row.device_token));
  if (!devices.length) return 0;
  const accessToken = await nativeOAuthToken(service);
  let accepted = 0;
  let sendFailure = null;
  for (let offset = 0; offset < devices.length; offset += 10) {
    await Promise.all(devices.slice(offset, offset + 10).map(async row => {
      try {
        const response = await fetch("https://fcm.googleapis.com/v1/projects/" + service.project_id + "/messages:send", {
          method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
          headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
          body: JSON.stringify({ message: { token: row.device_token, data: { kind, ...summary },
            android: { priority: "HIGH", ttl: kind === "dispatch_test" ? "60s" : "300s" } } })
        });
        if (response.ok) {
          accepted++;
          return;
        }
        if (response.status >= 300 && response.status < 400) {
          sendFailure = "messaging_redirect";
          console.warn("Android order alert redirected", response.status);
          if (response.body) await response.body.cancel().catch(() => {});
          return;
        }
        const body = await response.json().catch(() => null);
        const unregistered = body?.error?.details?.some(item => item.errorCode === "UNREGISTERED");
        if (unregistered) {
          await env.DB.prepare("DELETE FROM dispatch_native_devices WHERE device_token = ? AND token_hash = ?")
            .bind(row.device_token, row.token_hash).run();
        } else {
          if (response.status === 401) nativeAccessToken = null;
          if (response.status === 403) {
            sendFailure = body?.error?.details?.some(item => item.errorCode === "SENDER_ID_MISMATCH")
              ? "messaging_sender_mismatch" : "messaging_403";
          }
          console.warn("Android order alert rejected", response.status);
        }
      } catch {
        sendFailure = "messaging_network";
        console.warn("Android order alert was unavailable");
      }
    }));
  }
  if (!accepted && sendFailure && target) throw nativePushError(sendFailure);
  return accepted;
}

async function getDispatchUser(request, env) {
  const user = await getCurrentUser(request, env);
  return dispatchStaffAllowed(user?.email, env) ? user : null;
}

const dispatchOrderId = /^[A-Za-z0-9_-]{3,80}$/;
const dispatchDayPattern = /^\d{4}-\d{2}-\d{2}$/;
const dispatchColumns = `o.order_id AS order_ref, o.created_at, o.customer_name, o.phone, o.address,
  o.total_amount, o.delivery_window, o.items_json, o.order_json, d.*`;
const dispatchJoin = `FROM orders AS o LEFT JOIN dispatch_decisions AS d USING (order_id)`;
const dispatchUndoSeconds = 30;
const validDispatchIds = ids => Array.isArray(ids) && ids.length > 0 && ids.length <= 200 &&
  new Set(ids).size === ids.length && ids.every(id => typeof id === "string" && dispatchOrderId.test(id));

function dispatchOrder(row, shiftDay = '') {
  const details = JSON.parse(row.order_json || "{}");
  return {
    id: row.order_ref, createdAt: row.created_at, name: row.customer_name, phone: row.phone,
    address: row.address, items: JSON.parse(row.items_json || "[]"), total: row.total_amount,
    window: row.delivery_window, latitude: details.latitude, longitude: details.longitude,
    decision: row.decision, stage: row.fulfillment_stage, deliveryDay: row.delivery_day || null,
    carryover: Boolean(shiftDay && row.delivery_day < shiftDay),
    packed: JSON.parse(row.packed_items || "[]")
  };
}

const trackingTokenPattern = /^[a-f0-9]{64}$/;

function matchesTrackingHash(row, hash) {
  if (!row || !hash) return false;
  try { return JSON.parse(row.order_json).trackingHash === hash; }
  catch { return false; }
}

const customerTrackingRows = `
  SELECT o.order_id, o.order_json, o.created_at, o.delivery_window, o.items_json,
         o.total_amount, o.address, d.decision, d.fulfillment_stage
  FROM orders AS o LEFT JOIN dispatch_decisions AS d USING (order_id)
`;

function customerTrackingStatus(row) {
  const status = row.decision === "declined" ? "declined" :
    row.decision === "accepted" ? (row.fulfillment_stage || "packing") : "received";
  return { orderId: row.order_id, status, createdAt: row.created_at, deliveryWindow: row.delivery_window };
}

function accountOwnsOrder(row, user) {
  if (!row || !user?.google_sub) return false;
  try { return JSON.parse(row.order_json).trackingOwner === user.google_sub; }
  catch { return false; }
}

async function latestAccountOrder(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) return json({ signedIn: false, order: null, clientId: env.GOOGLE_CLIENT_ID });
  const row = await env.DB.prepare(customerTrackingRows + `
    WHERE CASE WHEN json_valid(o.order_json) THEN json_extract(o.order_json, '$.trackingOwner') END = ?
    ORDER BY o.created_at DESC, o.order_id DESC LIMIT 1
  `).bind(user.google_sub).first();
  return json({ signedIn: true, order: row ? customerTrackingStatus(row) : null });
}

async function trackOrder(request, env) {
  const { orderId, token } = await request.json().catch(() => null) || {};
  const notFound = () => json({ error: "This tracking link is unavailable." }, 404);
  if (typeof orderId !== "string" || !dispatchOrderId.test(orderId)) return notFound();

  const row = await env.DB.prepare(customerTrackingRows + " WHERE o.order_id = ?").bind(orderId).first();
  if (typeof token === "string" && trackingTokenPattern.test(token)) {
    if (!matchesTrackingHash(row, await sha256Hex(token))) return notFound();
  } else {
    const user = await getCurrentUser(request, env);
    if (!user) return json({ error: "Sign in to track this order." }, 401);
    if (!accountOwnsOrder(row, user)) return notFound();
  }
  let items = [];
  try {
    const savedItems = JSON.parse(row.items_json);
    if (Array.isArray(savedItems)) items = savedItems.map(({ name, quantity }) => ({ name, quantity }));
  } catch {}
  return json({ ...customerTrackingStatus(row), items, total: row.total_amount, address: row.address });
}

async function dispatchApi(request, env, url, ctx) {
  const user = await getDispatchUser(request, env);
  if (url.pathname === "/api/dispatch/session" && request.method === "GET") {
    return json({ signedIn: Boolean(user), clientId: env.GOOGLE_CLIENT_ID });
  }
  if (!user) return json({ error: "Sign in with an approved Google account." }, 401);

  if (["/api/dispatch/native-device", "/api/dispatch/native-test"].includes(url.pathname) && request.method === "POST") {
    const config = nativeMessagingConfig(env);
    if (!config) return json({ error: "Native Android alerts are not configured yet." }, 503);
    let data;
    try { data = await request.json(); } catch { return json({ error: "Invalid device request." }, 400); }
    const deviceToken = data?.deviceToken;
    if (typeof deviceToken !== "string" || !nativeTokenPattern.test(deviceToken)) {
      return json({ error: "Open the NeerBeku APK and allow notifications first." }, 400);
    }
    const tokenHash = await sha256Hex(readSessionToken(request));
    if (url.pathname.endsWith("/native-device")) {
      await env.DB.prepare("INSERT INTO dispatch_native_devices (device_token, token_hash) VALUES (?, ?) " +
        "ON CONFLICT(device_token) DO UPDATE SET token_hash = excluded.token_hash").bind(deviceToken, tokenHash).run();
      return json({ registered: true });
    }
    const now = Math.floor(Date.now() / 1000);
    const attempt = await env.DB.prepare("UPDATE dispatch_native_devices SET last_test_at = ? " +
      "WHERE device_token = ? AND token_hash = ? AND last_test_at <= ?")
      .bind(now, deviceToken, tokenHash, now - 20).run();
    if (!attempt.meta?.changes) return json({ error: "Reopen the APK or wait 20 seconds before testing again." }, 409);
    try {
      const accepted = await nativePushForDevices(env, config, "dispatch_test", { deviceToken, tokenHash }, nativeTestSummary);
      return accepted ? json({ accepted: true }) : json({ error: "Google did not accept the Android test alert." }, 502);
    } catch (error) {
      const code = error?.nativePushCode;
      if (typeof code === "string" && Object.hasOwn(nativePushErrorText, code)) {
        console.warn("Android test alert failed", code);
        return json({ error: nativePushErrorText[code] }, 502);
      }
      console.warn("Android test alert failed", "dispatch_backend");
      return json({ error: "Dispatch could not prepare the Android test. Try again." }, 502);
    }
  }

  // Keep the existing placed-date endpoint compatible with older APKs.
  if (url.pathname === "/api/dispatch/order" && request.method === "GET") {
    const id = url.searchParams.get("id") || "";
    if (!dispatchOrderId.test(id)) return json({ error: "Invalid order reference." }, 400);
    const row = await env.DB.prepare(`SELECT ${dispatchColumns} ${dispatchJoin} WHERE o.order_id = ?`).bind(id).first();
    return row ? json({ order: dispatchOrder(row) }) : json({ error: "Order not found." }, 404);
  }

  if (url.pathname === "/api/dispatch/orders" && request.method === "GET") {
    const day = url.searchParams.get("day") || "";
    const start = Date.parse(day + "T00:00:00+05:30") / 1000;
    if (!dispatchDayPattern.test(day) || !Number.isSafeInteger(start) ||
        new Date((start + 19800) * 1000).toISOString().slice(0, 10) !== day) {
      return json({ error: "Invalid order date." }, 400);
    }
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return json({ error: "Invalid page." }, 400);
    const view = url.searchParams.get("view") || "placed";
    if (view !== "placed" && view !== "shift") return json({ error: "Invalid order view." }, 400);
    let results;
    if (view === "shift") {
      // Checkout stores one of two explicit IST date formats. ASAP and legacy
      // unscheduled orders use their creation day; never interpret relative words.
      ({ results } = await env.DB.prepare(`
        WITH order_slots AS (
          SELECT ${dispatchColumns},
            CASE
              WHEN o.delivery_window LIKE '____-__-__ - % (IST)' THEN substr(o.delivery_window, 1, 10)
              WHEN o.delivery_window LIKE '% - ____-__-__ (IST)' THEN substr(o.delivery_window, -16, 10)
            END AS slot_day
          ${dispatchJoin}
        ), shift_orders AS (
          SELECT *, CASE WHEN date(slot_day, '+0 days') = slot_day THEN slot_day
            ELSE date(created_at, 'unixepoch', '+330 minutes') END AS delivery_day
          FROM order_slots
        )
        SELECT * FROM shift_orders
        WHERE delivery_day = ?1 OR (delivery_day < ?1 AND
          (decision IS NULL OR (decision = 'accepted' AND COALESCE(fulfillment_stage, 'packing') <> 'done')))
        ORDER BY delivery_day,
          CASE WHEN date(slot_day, '+0 days') <> slot_day OR slot_day IS NULL THEN 0
               WHEN delivery_window LIKE '%Morning (%' THEN 1
               WHEN delivery_window LIKE '%Midday (%' THEN 2
               WHEN delivery_window LIKE '%Afternoon (%' THEN 3
               WHEN delivery_window LIKE '%Evening (%' THEN 4 ELSE 0 END,
          created_at, order_ref
        LIMIT 101 OFFSET ?2`).bind(day, offset).all());
    } else {
      ({ results } = await env.DB.prepare(`
        SELECT ${dispatchColumns} ${dispatchJoin}
        WHERE o.created_at >= ? AND o.created_at < ?
        ORDER BY o.created_at DESC, o.order_id DESC LIMIT 101 OFFSET ?`)
        .bind(start, start + 86400, offset).all());
    }
    return json({
      nextOffset: results.length > 100 ? offset + 100 : null,
      orders: results.slice(0, 100).map(row => dispatchOrder(row, view === "shift" ? day : ""))
    });
  }

  if (url.pathname === "/api/dispatch/batch-decision" && request.method === "POST") {
    const data = await request.json().catch(() => null);
    const ids = data?.orderIds;
    const validReasons = ["out_of_stock", "outside_area", "not_reachable", "other"];
    if (!validDispatchIds(ids) ||
        !["accepted", "declined"].includes(data?.decision) ||
        (data.decision === "declined" ? !validReasons.includes(data.reason) : data.reason != null)) {
      return json({ error: "Invalid orders, decision or decline reason." }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    // One conditional insert makes the batch all-or-nothing, including when
    // someone else already moved an order after this operator selected it.
    const decline = data.decision === "declined";
    const receipt = decline ? null : crypto.randomUUID();
    const statement = env.DB.prepare(`
      WITH eligible AS (
        SELECT o.order_id FROM json_each(?1) AS chosen
        JOIN orders AS o ON o.order_id = chosen.value
        LEFT JOIN dispatch_decisions AS d ON d.order_id = o.order_id
        WHERE d.order_id IS NULL
      )
      INSERT INTO dispatch_decisions (order_id, decision, google_sub, decided_at${decline ? ", decline_reason" : ", accept_receipt"})
      SELECT order_id, ?2, ?3, ?4, ?6 FROM eligible
      WHERE (SELECT COUNT(*) FROM eligible) = ?5`);
    const args = [JSON.stringify(ids), data.decision, user.google_sub, now, ids.length];
    args.push(decline ? data.reason : receipt);
    const result = await statement.bind(...args).run();
    if (result.meta?.changes !== ids.length) {
      return json({ error: "An order changed. Nothing was moved; review the refreshed list." }, 409);
    }
    return json(receipt ? { updated: ids.length, receipt, undoSeconds: dispatchUndoSeconds } : { updated: ids.length });
  }

  if (url.pathname === "/api/dispatch/undo-accept" && request.method === "POST") {
    const { receipt } = await request.json().catch(() => null) || {};
    if (typeof receipt !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(receipt)) {
      return json({ error: "Invalid acceptance receipt." }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    // Inspect the entire receipt in the same statement as the delete. A
    // batch cannot be undone if any item was packed or any order moved on.
    const result = await env.DB.prepare(`
      DELETE FROM dispatch_decisions
      WHERE accept_receipt = ?1 AND google_sub = ?2
        AND NOT EXISTS (
          SELECT 1 FROM dispatch_decisions AS blocked
          WHERE blocked.accept_receipt = ?1
            AND (blocked.google_sub <> ?2 OR blocked.decision <> 'accepted'
              OR blocked.fulfillment_stage IS NOT NULL
              OR json_array_length(blocked.packed_items) <> 0 OR blocked.decided_at < ?3)
        )`).bind(receipt, user.google_sub, now - dispatchUndoSeconds).run();
    const updated = result.meta?.changes || 0;
    return updated ? json({ updated }) : json({ error: "Undo expired or packing has already started." }, 409);
  }

  if (url.pathname === "/api/dispatch/pack-item" && request.method === "POST") {
    const { orderId, itemIndex, packed } = await request.json().catch(() => null) || {};
    if (typeof orderId !== "string" || !dispatchOrderId.test(orderId) ||
        !Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex >= 50 || typeof packed !== "boolean") {
      return json({ error: "Invalid packing item." }, 400);
    }
    const updated = await env.DB.prepare(`
      UPDATE dispatch_decisions
      SET packed_items = (
        SELECT json_group_array(value) FROM (
          SELECT value FROM json_each(packed_items) WHERE value <> ?2
          UNION SELECT ?2 WHERE ?3 = 1 ORDER BY value
        )
      )
      WHERE order_id = ?1 AND decision = 'accepted' AND fulfillment_stage IS NULL
        AND ?2 < (SELECT json_array_length(items_json) FROM orders WHERE order_id = ?1)
      RETURNING packed_items`).bind(orderId, itemIndex, Number(packed)).first();
    return updated ? json({ packed: JSON.parse(updated.packed_items) }) :
      json({ error: "This item is no longer available to pack." }, 409);
  }

  if (url.pathname === "/api/dispatch/packing-out" && request.method === "POST") {
    const { orderIds } = await request.json().catch(() => null) || {};
    if (!validDispatchIds(orderIds)) return json({ error: "Invalid packing group." }, 400);
    const result = await env.DB.prepare(`
      WITH eligible AS MATERIALIZED (
        SELECT d.order_id FROM json_each(?1) AS chosen
        JOIN dispatch_decisions AS d ON d.order_id = chosen.value
        JOIN orders AS o ON o.order_id = d.order_id
        WHERE d.decision = 'accepted' AND d.fulfillment_stage IS NULL
          AND json_array_length(o.items_json) > 0
          AND json_array_length(d.packed_items) = json_array_length(o.items_json)
      )
      UPDATE dispatch_decisions SET fulfillment_stage = 'out'
      WHERE order_id IN (SELECT order_id FROM eligible)
        AND (SELECT COUNT(*) FROM eligible) = ?2
      `).bind(JSON.stringify(orderIds), orderIds.length).run();
    return result.meta?.changes === orderIds.length ? json({ updated: orderIds.length }) :
      json({ error: "Pack every item before moving the orders out for delivery." }, 409);
  }

  if (url.pathname === "/api/dispatch/decision" && request.method === "POST") {
    const data = await request.json().catch(() => null);
    if (typeof data?.orderId !== "string" || !/^[A-Za-z0-9_-]{3,80}$/.test(data.orderId) ||
        !["accepted", "declined"].includes(data.decision)) {
      return json({ error: "Invalid order or decision." }, 400);
    }
    await env.DB.prepare(`
      INSERT INTO dispatch_decisions (order_id, decision, google_sub, decided_at)
      SELECT order_id, ?, ?, ? FROM orders WHERE order_id = ?
      ON CONFLICT(order_id) DO NOTHING`)
      .bind(data.decision, user.google_sub, Math.floor(Date.now() / 1000), data.orderId).run();
    const result = await env.DB.prepare("SELECT decision FROM dispatch_decisions WHERE order_id = ?")
      .bind(data.orderId).first();
    if (!result) return json({ error: "Order not found." }, 404);
    return json(result, result.decision === data.decision ? 200 : 409);
  }

  if (url.pathname === "/api/dispatch/stage" && request.method === "POST") {
    const data = await request.json().catch(() => null);
    const previous = new Map([["out", "packing"], ["done", "out"]]).get(data?.stage);
    if (!previous || typeof data?.orderId !== "string" || !/^[A-Za-z0-9_-]{3,80}$/.test(data.orderId)) {
      return json({ error: "Invalid order or stage." }, 400);
    }
    const updated = await env.DB.prepare(`
      UPDATE dispatch_decisions SET fulfillment_stage = ?
      WHERE order_id = ? AND decision = 'accepted'
        AND COALESCE(fulfillment_stage, 'packing') = ?
      RETURNING fulfillment_stage AS stage`)
      .bind(data.stage, data.orderId, previous).first();
    if (updated) return json(updated);
    const existing = await env.DB.prepare(
      "SELECT fulfillment_stage AS stage FROM dispatch_decisions WHERE order_id = ? AND decision = 'accepted'"
    ).bind(data.orderId).first();
    return existing?.stage === data.stage
      ? json(existing)
      : json({ error: "This order is no longer at the expected stage." }, 409);
  }

  return json({ error: "Not found" }, 404);
}

// The server numbers orders NB-1001, NB-1002, ... Picking the number and saving
// the order is one statement, so two orders can never share a number. The
// tracking hash identifies one checkout attempt, so a retry saves nothing new.
const insertNumberedOrder = `
  WITH next AS (
    SELECT 'NB-' || (COALESCE(MAX(CAST(substr(order_id, 4) AS INTEGER)), 1000) + 1) AS id
    FROM orders WHERE order_id >= 'NB-0' AND order_id < 'NB-:'
      AND substr(order_id, 4) NOT GLOB '*[^0-9]*'
  )
  INSERT INTO orders
    (order_id, created_at, customer_name, phone, address, items_json, total_amount, delivery_window, order_json, telegram_status)
  SELECT next.id, ?1, ?2, ?3, ?4, ?5, ?6, ?7, json_set(?8, '$.orderId', next.id), 'pending'
  FROM next WHERE NOT EXISTS (
    SELECT 1 FROM orders WHERE created_at >= ?1 - 172800 AND json_extract(order_json, '$.trackingHash') = ?9
  )
  RETURNING order_id`;

const MAX_OPEN_ORDERS_PER_PHONE = 3;
const phoneDigits = phone => String(phone).replace(/\D/g, "").slice(-10);

// Slows down fake orders without asking real customers to do anything extra.
async function orderLimitError(request, order, env) {
  // Cloudflare keeps this short-lived count; no address is stored by the store.
  const visitor = request.headers.get("CF-Connecting-IP");
  if (env.ORDER_LIMITER && visitor) {
    try {
      const { success } = await env.ORDER_LIMITER.limit({ key: visitor });
      if (!success) return json({ error: "Too many orders at once. Please wait a minute and try again." }, 429);
    } catch (error) {
      // A limiter fault must never stop a real order.
      console.error("Order limiter failed", { error: error?.name });
    }
  }
  const phone = phoneDigits(order.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) return json({ error: "Please enter a valid 10-digit Indian mobile number." }, 400);
  const { open } = await env.DB.prepare(`
    SELECT COUNT(*) AS open FROM orders AS o LEFT JOIN dispatch_decisions AS d USING (order_id)
    WHERE o.created_at >= ?
      AND substr(replace(replace(replace(replace(replace(o.phone, ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), -10) = ?
      AND (d.decision IS NULL OR (d.decision = 'accepted' AND COALESCE(d.fulfillment_stage, 'packing') <> 'done'))`)
    .bind(Math.floor(Date.now() / 1000) - 86400, phone).first();
  return open >= MAX_OPEN_ORDERS_PER_PHONE
    ? json({ error: `You already have ${open} orders on the way. Please call us on 63646 36093 to add more.` }, 429)
    : null;
}

function normalizeOrder(data) {
  const orderId = String(data.orderId || data.orderID || "").trim();
  const name = String(data.name || "").trim();
  const phone = String(data.phone || "").trim();
  const address = String(data.address || "").trim();
  const deliveryWindow = String(data.deliveryWindow || data.time || "").trim();
  const items = Array.isArray(data.items) ? data.items : [];
  const totalAmount = Number(String(data.bill || "").replace(/[^0-9.-]/g, ""));

  // Checkout no longer sends a number. Pages opened before that change still do,
  // but they may not claim one from the server's own NB-1001 sequence.
  if ((orderId && (!/^[A-Za-z0-9_-]{3,80}$/.test(orderId) || /^NB-\d+$/.test(orderId))) || !name || name.length > 120 ||
      !/^[+0-9().\-\s]{6,32}$/.test(phone) || !address || address.length > 600 ||
      !deliveryWindow || deliveryWindow.length > 160 || !items.length || items.length > 50 ||
      !Number.isFinite(totalAmount) || totalAmount < 0 || totalAmount > 1e7) {
    return null;
  }

  const normalizedItems = [];
  for (const item of items) {
    const productId = String(item?.productId || "").trim();
    const itemName = String(item?.name || "").trim();
    const unitPrice = Number(item?.unitPrice);
    const quantity = Number(item?.quantity);
    const lineTotal = Number(item?.lineTotal);
    if (!productId || productId.length > 120 || !itemName || itemName.length > 120 ||
        !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1e6 ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 500 ||
        !Number.isFinite(lineTotal) || lineTotal < 0 || lineTotal > 1e7) return null;
    normalizedItems.push({ productId, name: itemName, unitPrice, quantity, lineTotal });
  }

  const optionalNumber = value => value === null || value === undefined || value === "" ? null : Number(value);
  const latitude = optionalNumber(data.latitude);
  const longitude = optionalNumber(data.longitude);
  const distanceKm = optionalNumber(data.distanceKm);
  if ((latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) ||
      (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) ||
      (distanceKm !== null && (!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > 1000))) return null;

  const sourceAddressDetails = data.addressDetails && typeof data.addressDetails === "object" ? data.addressDetails : {};
  const addressDetails = Object.fromEntries(["house", "street", "area", "city", "postcode", "landmark"]
    .map(key => [key, String(sourceAddressDetails[key] || "").trim().slice(0, key === "landmark" ? 250 : 200)]));
  const order = {
    orderId, name, phone,
    alternatePhone: String(data.alternatePhone || "").trim().slice(0, 32),
    address,
    addressDetails,
    notes: String(data.notes || "").slice(0, 2000),
    items: normalizedItems,
    productSubtotal: Number(data.productSubtotal) || 0,
    bisleri20LQuantity: Number(data.bisleri20LQuantity) || 0,
    bisleriContainerDeposit: Number(data.bisleriContainerDeposit) || 0,
    bisleriReturnedContainers: Number(data.bisleriReturnedContainers) || 0,
    bisleriReturnCredit: Number(data.bisleriReturnCredit) || 0,
    cart: String(data.cart || "").slice(0, 4000),
    qty: Number(data.qty) || normalizedItems.reduce((sum, item) => sum + item.quantity, 0),
    bill: String(data.bill || "").slice(0, 40),
    subtotal: Number(data.subtotal) || 0,
    deliveryFee: Number(data.deliveryFee) || 0,
    handlingFee: Number(data.handlingFee) || 0,
    distanceKm,
    deliveryWindow,
    time: deliveryWindow,
    latitude,
    longitude,
    addressSource: String(data.addressSource || "").slice(0, 40),
    paymentMethod: "Cash on delivery"
  };

  if ([order.productSubtotal, order.bisleriContainerDeposit, order.bisleriReturnCredit,
       order.subtotal, order.deliveryFee, order.handlingFee].some(value => !Number.isFinite(value) || value < 0 || value > 1e7)) return null;
  return { order, totalAmount };
}

const MAX_DELIVERY_RADIUS_KM = 5.5;
function getDeliveryFee(distanceKm, subtotal) {
  if (distanceKm == null || distanceKm > MAX_DELIVERY_RADIUS_KM) return 0;
  const band = distanceKm < 1 ? 0 : distanceKm <= 2 ? 1 : distanceKm <= 4 ? 2 : 3;
  const tiers = [
    [{ max: 300, fee: 15 }, { max: Infinity, fee: 0 }],
    [{ max: 200, fee: 25 }, { max: 400, fee: 15 }, { max: 600, fee: 5 }, { max: Infinity, fee: 0 }],
    [{ max: 250, fee: 45 }, { max: 500, fee: 35 }, { max: 750, fee: 25 }, { max: 900, fee: 15 }, { max: Infinity, fee: 0 }],
    [{ max: 400, fee: 55 }, { max: 700, fee: 45 }, { max: 1000, fee: 35 }, { max: 1200, fee: 15 }, { max: Infinity, fee: 0 }]
  ];
  return tiers[band].find(t => subtotal <= t.max).fee;
}
function getHandlingFee(subtotal) {
  if (subtotal <= 200) return 5;
  if (subtotal <= 500) return 7;
  if (subtotal <= 1000) return 8;
  return 10;
}

async function deliveryRoute(data, env) {
  if (!env.ORS_API_KEY) {
    return json({ error: "Road distance service is not configured yet." }, 503);
  }

  if (data.latitude === undefined || data.latitude === null || data.latitude === "" ||
      data.longitude === undefined || data.longitude === null || data.longitude === "") {
    return json({ error: "Choose a valid GPS or map location." }, 400);
  }

  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return json({ error: "Choose a valid GPS or map location." }, 400);
  }

  let routeResponse;
  try {
    routeResponse = await fetch("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson", {
      method: "POST",
      headers: {
        "Authorization": env.ORS_API_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        coordinates: [[77.6789059, 12.8097082], [longitude, latitude]],
        instructions: false
      })
    });
  } catch {
    return json({ error: "The road distance service is temporarily unavailable. Please try again." }, 502);
  }

  let routeData;
  try {
    routeData = await routeResponse.json();
  } catch {
    return json({ error: "Invalid response from road distance service." }, 502);
  }

  const feature = routeData.features?.[0];
  const summary = feature?.properties?.summary;
  const geometry = feature?.geometry;
  if (!routeResponse.ok || !Number.isFinite(summary?.distance) ||
      summary.distance <= 0 || geometry?.type !== "LineString" ||
      !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
    return json({
      error: "Could not calculate a road route for this location. Please adjust the map pin and try again."
    }, 422);
  }

  const distanceMeters = summary.distance;
  const distanceKm = distanceMeters / 1000;
  return json({
    distanceKm: Number(distanceKm.toFixed(3)),
    distanceMeters,
    durationSeconds: Number.isFinite(summary.duration) ? summary.duration : null,
    geometry: geometry.coordinates,
    withinServiceArea: distanceKm <= 5.5
  });
}

const BULK_DISCOUNT_PRODUCTS = new Set([
  'Bisleri 20L Can', 'Bisleri 5L Bottle',
  'Bisleri 1L Case', 'Bisleri 2L Case', 'Bisleri 500ml Case',
  'Bailey 10L Can', 'Bailey 5L Can', 'Bailey 1L Case', 'Bailey 2L Case',
  'Kinley 1L Case', 'Kinley 2L Case'
]);
const BULK_DISCOUNT_MIN_QTY = 5;
const BULK_DISCOUNT_PER_UNIT = 5;
const BULK_DISCOUNT_BY_PRODUCT = { 'Bisleri 5L Bottle': 3, 'Bailey 5L Can': 3 };
function getBulkDiscount(productId) { return BULK_DISCOUNT_BY_PRODUCT[productId] ?? BULK_DISCOUNT_PER_UNIT; }
async function validateOrderPricing(order, totalAmount, env) {
  const { results: overrides } = await env.DB.prepare("SELECT product_id, selling_price FROM product_prices").all();
  const { results: custom } = await env.DB.prepare("SELECT id, name, selling_price, available FROM custom_products").all();
  const { results: stock } = await env.DB.prepare("SELECT product_id, available FROM product_stock").all();
  const prices = new Map(Object.entries(DEFAULT_PRODUCT_PRICES).map(([id, price]) => [id, price.sellingPrice]));
  const unavailable = new Set(stock.filter(row => row.available !== 1).map(row => row.product_id));
  const customNames = new Map();
  for (const row of overrides) {
    if (prices.has(row.product_id)) prices.set(row.product_id, Number(row.selling_price));
  }
  for (const row of custom) {
    prices.set(row.id, Number(row.selling_price));
    customNames.set(row.id, row.name);
    if (row.available !== 1) unavailable.add(row.id);
  }

  const cents = value => Math.round(value * 100);
  let productCents = 0;
  let bisleriQty = 0;
  for (const item of order.items) {
    const price = prices.get(item.productId);
    if (price === undefined || unavailable.has(item.productId)) {
      return json({ error: "An item in your cart is no longer available. Please update your cart." }, 409);
    }
    const unitPrice = BULK_DISCOUNT_PRODUCTS.has(item.productId) && item.quantity >= BULK_DISCOUNT_MIN_QTY
      ? Math.max(0, price - getBulkDiscount(item.productId))
      : price;
    const lineCents = cents(unitPrice) * item.quantity;
    if (cents(item.unitPrice) !== cents(unitPrice) || cents(item.lineTotal) !== lineCents) {
      return json({ error: "A price has changed. Please review your cart and try again." }, 409);
    }
    item.name = customNames.get(item.productId) ?? item.productId;
    item.unitPrice = unitPrice;
    item.lineTotal = lineCents / 100;
    productCents += lineCents;
    if (item.productId === "Bisleri 20L Can") bisleriQty += item.quantity;
  }
  const returned = order.bisleriReturnedContainers;
  if (!Number.isSafeInteger(returned) || returned < 0 || returned > bisleriQty) {
    return json({ error: "Check the number of empty jars being returned." }, 400);
  }
  const response = await deliveryRoute(order, env);
  if (!response.ok) return response;
  const { distanceKm, withinServiceArea } = await response.json();
  if (!withinServiceArea) return json({ error: "This address is outside the delivery area." }, 422);

  const productSubtotal = productCents / 100;
  const deposit = bisleriQty * 150;
  const credit = returned * 150;
  const subtotal = productSubtotal + deposit - credit;
  const deliveryFee = getDeliveryFee(distanceKm, productSubtotal);
  const handlingFee = getHandlingFee(productSubtotal);
  const total = subtotal + deliveryFee + handlingFee;
  if (cents(totalAmount) !== cents(total)) {
    return json({ error: "The checkout total has changed. Please review your cart and delivery location." }, 409);
  }
  Object.assign(order, {
    productSubtotal, bisleri20LQuantity: bisleriQty, bisleriContainerDeposit: deposit,
    bisleriReturnCredit: credit, subtotal, deliveryFee, handlingFee, distanceKm,
    bill: "?" + total.toFixed(2),
    qty: order.items.reduce((sum, item) => sum + item.quantity, 0),
    cart: order.items.map(item => item.name + " x " + item.quantity + " (?" + item.lineTotal.toFixed(2) + ")").join(" | ")
  });
  return null;
}

async function notifyTelegram(order, siteOrigin, relay) {
  try {
    const { trackingHash, trackingOwner, ...notification } = order;
    const response = await relay.fetch(TELEGRAM_ORDER_WORKER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Origin": siteOrigin
      },
      body: JSON.stringify(notification),
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.success !== true) {
      console.error("Telegram relay failed", { orderId: order.orderId, status: response.status });
      return false;
    }
    return true;
  } catch (error) {
    console.error("Telegram relay request failed", { orderId: order.orderId, error: error?.name });
    return false;
  }
}

async function sendSavedOrderNotification(order, origin, env) {
  const telegramSent = await notifyTelegram(order, origin, env.TELEGRAM_ORDERS);
  try {
    await env.DB.prepare("UPDATE orders SET telegram_status = ? WHERE order_id = ?")
      .bind(telegramSent ? "sent" : "failed", order.orderId).run();
  } catch (error) {
    console.error("Could not record Telegram status", { orderId: order.orderId, error: error?.name });
  }
  return telegramSent;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    const isDeliveryRouteTest = url.pathname === "/api/delivery/route" && request.method === "POST";

    const isTracking = ["/track-order", "/track-order/", "/track-order.html", "/api/orders/track", "/api/orders/tracking-account"].includes(url.pathname);

    if (env.MAINTENANCE_MODE === "true" && !isDeliveryRouteTest && !isTracking) {
      const headers = {
        "Cache-Control": "no-store, max-age=0",
        "X-Robots-Tag": "noindex"
      };
      const isApi = url.pathname === "/api" || url.pathname.startsWith("/api/");
      headers["Content-Type"] = isApi
        ? "application/json; charset=utf-8"
        : "text/html; charset=utf-8";
      const body = isApi
        ? JSON.stringify({ error: "We’re temporarily not accepting orders. Please check back later." })
        : MAINTENANCE_HTML;
      return new Response(request.method === "HEAD" ? null : body, { status: 503, headers });
    }


    if (!url.pathname.startsWith("/api/")) {
      const response = await env.ASSETS.fetch(request);
      if (!url.pathname.startsWith("/dispatch") && !isTracking) return response;
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-cache");
      headers.set("X-Robots-Tag", "noindex");
      return new Response(response.body, { status: response.status, headers });
    }

    try {
      // Only this website may make browser-based changes.
      if (
        request.method !== "GET" &&
        request.headers.get("Origin") !== url.origin
      ) {
        return json({ error: "Invalid origin" }, 403);
      }

      if (url.pathname.startsWith("/api/dispatch/")) return await dispatchApi(request, env, url, ctx);
      if (url.pathname === "/api/orders/track" && request.method === "POST") return await trackOrder(request, env);
      if (url.pathname === "/api/orders/tracking-account" && request.method === "GET") return await latestAccountOrder(request, env);

      if (url.pathname === "/api/delivery/route" && request.method === "POST") {
        let data;
        try { data = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
        return deliveryRoute(data || {}, env);
      }

      if (url.pathname === "/api/auth/google" && request.method === "POST") {
        let data;
        try { data = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
        try {
          const profile = await verifyGoogleCredential(data.credential, env.GOOGLE_CLIENT_ID);
          const now = Math.floor(Date.now() / 1000);
          await env.DB.prepare(`INSERT INTO auth_users (google_sub, email, name, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name, updated_at = excluded.updated_at`)
            .bind(profile.sub, profile.email, profile.name, now, now).run();
          const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
          const token = [...tokenBytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
          const tokenHash = await sha256Hex(token);
          const expiresAt = now + SESSION_TTL_SECONDS;
          await env.DB.prepare("INSERT INTO auth_sessions (token_hash, google_sub, expires_at, created_at) VALUES (?, ?, ?, ?)")
            .bind(tokenHash, profile.sub, expiresAt, now).run();
          return Response.json({ success: true, user: { email: profile.email, name: profile.name } }, {
            headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie(token) }
          });
        } catch (error) {
          return json({ error: error.message === "Google sign-in is not configured" ? error.message : "Google sign-in could not be verified" }, 401);
        }
      }

      if (url.pathname === "/api/auth/session" && request.method === "GET") {
        const user = await getCurrentUser(request, env);
        return user ? json({ signedIn: true, user: { email: user.email, name: user.name } }) : json({ signedIn: false });
      }

      if (url.pathname === "/api/customer/addresses") {
        const user = await getCurrentUser(request, env);
        if (!user) return json({ error: "Sign in to access saved addresses" }, 401);

        if (request.method === "GET") {
          const { results } = await env.DB.prepare(`SELECT id, label, name, phone, address, house, street, area, city, postcode, landmark,
            latitude, longitude, is_default FROM customer_addresses
            WHERE google_sub = ? ORDER BY is_default DESC, updated_at DESC`).bind(user.google_sub).all();
          return json({ addresses: results.map(row => ({
            id: row.id, label: row.label, name: row.name, phone: row.phone,
            address: row.address, house: row.house || "", street: row.street || "",
            area: row.area || "", city: row.city || "", postcode: row.postcode || "",
            landmark: row.landmark || "", latitude: row.latitude, longitude: row.longitude,
            is_default: row.is_default === 1
          })) });
        }

        if (request.method === "POST") {
          let data;
          try { data = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
          const label = String(data.label || "").trim();
          const name = String(data.name || "").trim();
          const phone = String(data.phone || "").trim();
          const address = String(data.address || "").trim();
          const house = String(data.house || "").trim().slice(0, 160);
          const street = String(data.street || "").trim().slice(0, 200);
          const area = String(data.area || "").trim().slice(0, 160);
          const city = String(data.city || "").trim().slice(0, 120);
          const postcode = String(data.postcode || "").trim().slice(0, 20);
          const landmark = String(data.landmark || "").trim().slice(0, 250);
          const latitude = data.latitude == null || data.latitude === "" ? null : Number(data.latitude);
          const longitude = data.longitude == null || data.longitude === "" ? null : Number(data.longitude);
          if (!label || label.length > 40 || !name || name.length > 100 || !/^[+0-9().\-\s]{6,32}$/.test(phone) ||
              !address || address.length > 500 || !house || !street || !area || !city ||
              latitude === null || longitude === null || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
              !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
            return json({ error: "Enter an address name (up to 40 characters), complete details and map location" }, 400);
          }
          const existing = await env.DB.prepare("SELECT id FROM customer_addresses WHERE google_sub = ? AND lower(label) = lower(?) LIMIT 1")
            .bind(user.google_sub, label).first();
          if (existing) return json({ error: "An address already uses that name. Choose another name or edit the saved address." }, 409);
          const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM customer_addresses WHERE google_sub = ?")
            .bind(user.google_sub).first();
          if (count.count >= 5) return json({ error: "You can save up to 5 addresses. Edit or delete an existing address to add another." }, 400);
          const id = crypto.randomUUID();
          const now = Math.floor(Date.now() / 1000);
            await env.DB.prepare(`INSERT INTO customer_addresses
              (id, google_sub, label, name, phone, address, house, street, area, city, postcode, landmark, latitude, longitude, is_default, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
              .bind(id, user.google_sub, label, name, phone, address, house, street, area, city, postcode, landmark, latitude, longitude, now, now).run();
          const refreshed = await env.DB.prepare(`SELECT id, label, name, phone, address, house, street, area, city, postcode, landmark, latitude, longitude, is_default
            FROM customer_addresses WHERE google_sub = ? ORDER BY is_default DESC, updated_at DESC`).bind(user.google_sub).all();
          return json({ success: true, id, addresses: refreshed.results.map(row => ({
            id: row.id, label: row.label, name: row.name, phone: row.phone, address: row.address,
            house: row.house || "", street: row.street || "", area: row.area || "", city: row.city || "",
            postcode: row.postcode || "", landmark: row.landmark || "", latitude: row.latitude,
            longitude: row.longitude, is_default: row.is_default === 1
          })) });
        }

        if (request.method === "PUT") {
          let data;
          try { data = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
          const id = String(data.id || "");
          const owned = await env.DB.prepare("SELECT id FROM customer_addresses WHERE id = ? AND google_sub = ?")
            .bind(id, user.google_sub).first();
          if (!owned) return json({ error: "Saved address not found" }, 404);
          if (data.action === "edit") {
            const label = String(data.label || "").trim();
            const name = String(data.name || "").trim();
            const phone = String(data.phone || "").trim();
            const address = String(data.address || "").trim();
            const house = String(data.house || "").trim().slice(0, 160);
            const street = String(data.street || "").trim().slice(0, 200);
            const area = String(data.area || "").trim().slice(0, 160);
            const city = String(data.city || "").trim().slice(0, 120);
            const postcode = String(data.postcode || "").trim().slice(0, 20);
            const landmark = String(data.landmark || "").trim().slice(0, 250);
            const latitude = data.latitude == null || data.latitude === "" ? null : Number(data.latitude);
            const longitude = data.longitude == null || data.longitude === "" ? null : Number(data.longitude);
            if (!label || label.length > 40 || !name || name.length > 100 || !/^[+0-9().\-\s]{6,32}$/.test(phone) ||
                !address || address.length > 500 || !house || !street || !area || !city ||
                latitude === null || longitude === null || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
                !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
              return json({ error: "Enter an address name (up to 40 characters), complete details and map location" }, 400);
            }
            const duplicate = await env.DB.prepare("SELECT id FROM customer_addresses WHERE google_sub = ? AND lower(label) = lower(?) AND id != ? LIMIT 1")
              .bind(user.google_sub, label, id).first();
            if (duplicate) return json({ error: "You already have an address saved with that label. Edit that one instead." }, 409);
            await env.DB.prepare(`UPDATE customer_addresses SET label = ?, name = ?, phone = ?, address = ?, house = ?, street = ?, area = ?, city = ?, postcode = ?, landmark = ?, latitude = ?, longitude = ?, updated_at = ? WHERE id = ? AND google_sub = ?`)
              .bind(label, name, phone, address, house, street, area, city, postcode, landmark, latitude, longitude, Math.floor(Date.now() / 1000), id, user.google_sub).run();
            return json({ success: true });
          }
          await env.DB.batch([
            env.DB.prepare("UPDATE customer_addresses SET is_default = 0 WHERE google_sub = ?").bind(user.google_sub),
            env.DB.prepare("UPDATE customer_addresses SET is_default = 1, updated_at = ? WHERE id = ? AND google_sub = ?")
              .bind(Math.floor(Date.now() / 1000), id, user.google_sub)
          ]);
          return json({ success: true });
        }

        if (request.method === "DELETE") {
          const id = url.searchParams.get("id") || "";
          await env.DB.prepare("DELETE FROM customer_addresses WHERE id = ? AND google_sub = ?")
            .bind(id, user.google_sub).run();
          let { results } = await env.DB.prepare(`SELECT id FROM customer_addresses
            WHERE google_sub = ? ORDER BY is_default DESC, updated_at DESC`).bind(user.google_sub).all();
          if (results.length && !(await env.DB.prepare("SELECT id FROM customer_addresses WHERE google_sub = ? AND is_default = 1")
              .bind(user.google_sub).first())) {
            await env.DB.prepare("UPDATE customer_addresses SET is_default = 1 WHERE id = ? AND google_sub = ?")
              .bind(results[0].id, user.google_sub).run();
          }
          const refreshed = await env.DB.prepare(`SELECT id, label, name, phone, address, house, street, area, city, postcode, landmark,
            latitude, longitude, is_default FROM customer_addresses
            WHERE google_sub = ? ORDER BY is_default DESC, updated_at DESC`).bind(user.google_sub).all();
          return json({ success: true, addresses: refreshed.results.map(row => ({
            id: row.id, label: row.label, name: row.name, phone: row.phone,
            address: row.address, house: row.house || "", street: row.street || "",
            area: row.area || "", city: row.city || "", postcode: row.postcode || "",
            landmark: row.landmark || "", latitude: row.latitude, longitude: row.longitude,
            is_default: row.is_default === 1
          })) });
        }
      }

      if (url.pathname === "/api/auth/logout" && request.method === "POST") {
        const token = readSessionToken(request);
        if (token) await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
        return Response.json({ success: true }, { headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie("", 0) } });
      }

      if (url.pathname === "/api/admin/session" && request.method === "GET") {
        const googleEnabled = env.ADMIN_AUTH_MODE === "google";
        return json({
          googleEnabled,
          clientId: googleEnabled ? env.GOOGLE_CLIENT_ID : undefined,
          signedIn: googleEnabled && await hasAdminAccess(request, env)
        });
      }

      if (
        url.pathname === "/api/admin/login" &&
        request.method === "POST"
      ) {
        return await hasAdminAccess(request, env)
          ? json({ success: true })
          : json({ error: "Incorrect password" }, 401);
      }

      if (url.pathname === "/api/orders" && request.method === "POST") {
        const contentLength = Number(request.headers.get("Content-Length") || 0);
        if (contentLength > 50000) return json({ error: "Order is too large" }, 413);
        let data;
        try { data = await request.json(); } catch { return json({ error: "Invalid order request" }, 400); }
        if (JSON.stringify(data).length > 50000) return json({ error: "Order is too large" }, 413);
        const validated = normalizeOrder(data);
        if (!validated) return json({ error: "Please check the order details and try again." }, 400);

        const { order, totalAmount } = validated;
        const trackingUser = await getCurrentUser(request, env);
        const trackingOwner = trackingUser?.google_sub || null;
        const trackingHash = typeof data.trackingToken === "string" && trackingTokenPattern.test(data.trackingToken)
          ? await sha256Hex(data.trackingToken) : null;
        if (!order.orderId && !trackingHash) return json({ error: "Please refresh the page and place your order again." }, 400);
        const lookupExisting = () => order.orderId
          ? env.DB.prepare("SELECT order_id, telegram_status, order_json FROM orders WHERE order_id = ?").bind(order.orderId).first()
          : env.DB.prepare(`SELECT order_id, telegram_status, order_json FROM orders
              WHERE created_at >= ? AND json_extract(order_json, '$.trackingHash') = ? LIMIT 1`)
            .bind(Math.floor(Date.now() / 1000) - 172800, trackingHash).first();
        const duplicateOrder = existing => {
          // The same number from a different checkout is a clash, not a retry.
          // Never tell that customer their order was saved.
          if (!matchesTrackingHash(existing, trackingHash)) {
            return json({ error: "Your order was not placed yet. Please refresh the page and try again." }, 409);
          }
          return json({ success: true, saved: true, duplicate: true,
            telegramSent: existing.telegram_status === "sent", orderId: existing.order_id,
            trackingAvailable: true, trackingAccount: accountOwnsOrder(existing, trackingUser) });
        };
        const existing = await lookupExisting();
        if (existing) return duplicateOrder(existing);
        const limitError = await orderLimitError(request, order, env);
        if (limitError) return limitError;
        const pricingError = await validateOrderPricing(order, totalAmount, env);
        if (pricingError) return pricingError;
        const now = Math.floor(Date.now() / 1000);
        const values = [now, order.name, order.phone, order.address,
          JSON.stringify(order.items), Number(order.bill.slice(1)), order.deliveryWindow,
          JSON.stringify({ ...order, trackingHash, trackingOwner })];
        const inserted = order.orderId
          ? await env.DB.prepare(`INSERT INTO orders
              (order_id, created_at, customer_name, phone, address, items_json, total_amount, delivery_window, order_json, telegram_status)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
              ON CONFLICT(order_id) DO NOTHING RETURNING order_id`).bind(order.orderId, ...values).first()
          : await env.DB.prepare(insertNumberedOrder).bind(...values, trackingHash).first();

        if (inserted) order.orderId = inserted.order_id;
        else {
          const existing = await lookupExisting();
          if (!existing) return json({ error: "Could not confirm that the order was saved. Please contact the store before retrying." }, 503);
          return duplicateOrder(existing);
        }

        const nativeConfig = nativeMessagingConfig(env);
        if (nativeConfig) {
          ctx.waitUntil(nativePushForDevices(env, nativeConfig, "dispatch_order", null, nativeOrderSummary(order))
            .catch(() => console.warn("Native Android order push failed")));
        }
        const telegramSent = await sendSavedOrderNotification(order, url.origin, env);
        return json({ success: true, saved: true, telegramSent, orderId: order.orderId, trackingAvailable: Boolean(trackingOwner || trackingHash), trackingAccount: Boolean(trackingOwner) });
      }

      if (url.pathname === "/api/admin/orders/retry-telegram" && request.method === "POST") {
        if (!(await hasAdminAccess(request, env))) return json({ error: "Please log in again" }, 401);
        let data;
        try { data = await request.json(); } catch { return json({ error: "Invalid retry request" }, 400); }
        const orderId = data?.orderId;
        if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{3,80}$/.test(orderId)) {
          return json({ error: "Enter a valid order reference." }, 400);
        }
        const saved = await env.DB.prepare("SELECT order_json, telegram_status FROM orders WHERE order_id = ?")
          .bind(orderId).first();
        if (!saved) return json({ error: "Order not found." }, 404);
        if (saved.telegram_status !== "failed") return json({ error: "Only failed notifications can be retried." }, 409);
        let order;
        try { order = JSON.parse(saved.order_json); } catch {}
        if (order?.orderId !== orderId) return json({ error: "The saved notification details are unavailable." }, 409);
        const claimed = await env.DB.prepare("UPDATE orders SET telegram_status = 'pending' WHERE order_id = ? AND telegram_status = 'failed'")
          .bind(orderId).run();
        if (!claimed.meta?.changes) return json({ error: "This notification is already being handled." }, 409);
        const telegramSent = await sendSavedOrderNotification(order, url.origin, env);
        return json({ success: true, telegramSent, orderId });
      }

      if (url.pathname === "/api/admin/orders" && request.method === "GET") {
        if (!(await hasAdminAccess(request, env))) return json({ error: "Please log in again" }, 401);
        const query = String(url.searchParams.get("q") || "").trim().slice(0, 120);
        const from = Number(url.searchParams.get("from"));
        const to = Number(url.searchParams.get("to"));
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
        const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
        const clauses = [];
        const values = [];
        if (query) {
          clauses.push("(order_id LIKE ? OR customer_name LIKE ? OR phone LIKE ? OR address LIKE ? OR items_json LIKE ?)");
          const match = `%${query}%`;
          values.push(match, match, match, match, match);
        }
        if (url.searchParams.has("from")) {
          if (!Number.isSafeInteger(from) || from < 0) return json({ error: "Invalid start date" }, 400);
          clauses.push("created_at >= ?");
          values.push(from);
        }
        if (url.searchParams.has("to")) {
          if (!Number.isSafeInteger(to) || to < 0) return json({ error: "Invalid end date" }, 400);
          clauses.push("created_at < ?");
          values.push(to);
        }
        const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
        const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM orders ${where}`).bind(...values).first();
        const { results } = await env.DB.prepare(`SELECT order_id, created_at, customer_name, phone, address, items_json,
          total_amount, delivery_window, order_json, telegram_status FROM orders ${where}
          ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...values, limit, offset).all();
        return json({
          total: Number(count?.total || 0),
          limit,
          offset,
          orders: results.map(row => {
            let details = {};
            try { details = JSON.parse(row.order_json); } catch {}
            let items = [];
            try { items = JSON.parse(row.items_json); } catch {}
            return {
              orderId: row.order_id,
              createdAt: row.created_at,
              name: row.customer_name,
              phone: row.phone,
              address: row.address,
              items,
              totalAmount: Number(row.total_amount),
              deliveryWindow: row.delivery_window,
              telegramStatus: row.telegram_status,
              details
            };
          })
        });
      }

      if (url.pathname === "/api/catalog" && request.method === "GET") {
        const {results}=await env.DB.prepare("SELECT id,name,brand,description,category,unit_label,selling_price,mrp,case_qty FROM custom_products ORDER BY sort_order,created_at").all();
        return json({products:results.map(r=>({id:r.id,name:r.name,brand:r.brand,description:r.description,category:r.category,unitLabel:r.unit_label,price:Number(r.selling_price),mrp:Number(r.mrp),caseQty:r.case_qty==null?null:Number(r.case_qty)}))});
      }
      if(url.pathname.startsWith("/api/product-image/")&&request.method==="GET"){
        const id=decodeURIComponent(url.pathname.slice("/api/product-image/".length));
        const row=await env.DB.prepare("SELECT image_mime,image_data FROM custom_products WHERE id=?").bind(id).first();
        if(!row)return new Response("Not found",{status:404});
        return new Response(Uint8Array.from(atob(row.image_data),c=>c.charCodeAt(0)),{headers:{"Content-Type":row.image_mime,"Cache-Control":"public,max-age=3600","X-Content-Type-Options":"nosniff"}});
      }
      if(url.pathname==="/api/admin/products"&&request.method==="GET"){
        if(!(await hasAdminAccess(request,env)))return json({error:"Please log in again"},401);
        const {results}=await env.DB.prepare("SELECT id,name,brand,description,category,unit_label,selling_price,mrp,case_qty,available FROM custom_products ORDER BY sort_order,created_at").all();
        return json({products:results.map(r=>({id:r.id,name:r.name,brand:r.brand,description:r.description,category:r.category,unitLabel:r.unit_label,price:Number(r.selling_price),mrp:Number(r.mrp),caseQty:r.case_qty==null?null:Number(r.case_qty),available:r.available===1}))});
      }
      if(url.pathname==="/api/admin/products"&&request.method==="POST"){
        if(!(await hasAdminAccess(request,env)))return json({error:"Please log in again"},401);
        let d;try{d=await request.json();}catch{return json({error:"Invalid request"},400);}
        const name=String(d.name||"").trim(),brand=String(d.brand||"").trim(),description=String(d.description||"").trim(),category=String(d.category||""),unit=String(d.unitLabel||"").trim();
        const price=Number(d.sellingPrice),mrp=Number(d.mrp),caseQty=d.caseQty==null||d.caseQty===""?null:Number(d.caseQty),mime=String(d.imageMime||""),image=String(d.imageData||"");
        if(!name||name.length>100||!brand||brand.length>80||!description||description.length>1000||!["water","accessories"].includes(category)||!unit||unit.length>30||!Number.isFinite(price)||!Number.isFinite(mrp)||price<0||mrp<0||price>1e6||mrp>1e6||(caseQty!==null&&(!Number.isInteger(caseQty)||caseQty<1||caseQty>500))||!["image/png","image/jpeg","image/webp"].includes(mime)||!/^[A-Za-z0-9+/]+={0,2}$/.test(image)||image.length>1400000)return json({error:"Complete all fields and upload a PNG, JPG or WebP image up to 1 MB."},400);
        const id="custom-"+crypto.randomUUID();
        try{await env.DB.prepare("INSERT INTO custom_products(id,name,brand,description,category,unit_label,selling_price,mrp,case_qty,image_mime,image_data,sort_order,available,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,1000,1,?)").bind(id,name,brand,description,category,unit,Math.round(price*100)/100,Math.round(mrp*100)/100,caseQty,mime,image,Math.floor(Date.now()/1000)).run();}
        catch(e){if(String(e).includes("UNIQUE"))return json({error:"A product with this name already exists."},409);throw e;}
        return json({success:true,id});
      }
      if (url.pathname === "/api/prices" && request.method === "GET") {
        const { results } = await env.DB.prepare(
          "SELECT product_id, selling_price, mrp FROM product_prices"
        ).all();
        const prices = Object.fromEntries(
          Object.entries(DEFAULT_PRODUCT_PRICES).map(([id, value]) => [id, { ...value }])
        );
        for (const row of results) {
          if (PRODUCT_IDS.has(row.product_id)) {
            prices[row.product_id] = {
              sellingPrice: Number(row.selling_price),
              mrp: Number(row.mrp)
            };
          }
        }
        const custom=await env.DB.prepare("SELECT id,selling_price,mrp FROM custom_products").all();
        for(const r of custom.results)prices[r.id]={sellingPrice:Number(r.selling_price),mrp:Number(r.mrp)};
        return json({ prices });
      }

      if (url.pathname === "/api/prices" && request.method === "PUT") {
        if (!(await hasAdminAccess(request, env))) {
          return json({ error: "Please log in again" }, 401);
        }
        let data;
        try { data = await request.json(); } catch { return json({ error: "Invalid request" }, 400); }
        const id = String(data.id || "");
        const sellingPrice = Number(data.sellingPrice);
        const mrp = Number(data.mrp);
        const custom=await env.DB.prepare("SELECT id FROM custom_products WHERE id=?").bind(id).first();
        if((!PRODUCT_IDS.has(id)&&!custom)||!Number.isFinite(sellingPrice)||!Number.isFinite(mrp)||sellingPrice<0||mrp<0||sellingPrice>1e6||mrp>1e6)return json({error:"Enter a valid product, selling price and MRP"},400);
        if(custom){await env.DB.prepare("UPDATE custom_products SET selling_price=?,mrp=? WHERE id=?").bind(Math.round(sellingPrice*100)/100,Math.round(mrp*100)/100,id).run();return json({success:true});}
        await env.DB.prepare(`
          INSERT INTO product_prices (product_id, selling_price, mrp, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(product_id) DO UPDATE SET
            selling_price = excluded.selling_price,
            mrp = excluded.mrp,
            updated_at = excluded.updated_at
        `).bind(id, Math.round(sellingPrice * 100) / 100, Math.round(mrp * 100) / 100, Math.floor(Date.now() / 1000)).run();
        return json({ success: true });
      }

      if (
        url.pathname === "/api/stock" &&
        request.method === "GET"
      ) {
        const { results } = await env.DB.prepare(
          "SELECT product_id, available FROM product_stock"
        ).all();

        const stock = Object.fromEntries(
          [...PRODUCT_IDS].map(id => [id, true])
        );

        for(const r of results)if(PRODUCT_IDS.has(r.product_id))stock[r.product_id]=r.available===1;
        const custom=await env.DB.prepare("SELECT id,available FROM custom_products").all();
        for(const r of custom.results)stock[r.id]=r.available===1;
        return json({stock});
      }

      if (
        url.pathname === "/api/stock" &&
        request.method === "PUT"
      ) {
        if (!(await hasAdminAccess(request, env))) {
          return json({ error: "Please log in again" }, 401);
        }

        let data;

        try {
          data = await request.json();
        } catch {
          return json({ error: "Invalid request" }, 400);
        }

        const custom=await env.DB.prepare("SELECT id FROM custom_products WHERE id=?").bind(String(data.id||"")).first();
        if((!PRODUCT_IDS.has(data.id)&&!custom)||typeof data.available!=="boolean")return json({error:"Invalid product or stock status"},400);
        if(custom){await env.DB.prepare("UPDATE custom_products SET available=? WHERE id=?").bind(data.available?1:0,data.id).run();return json({success:true});}

        await env.DB.prepare(`
          INSERT INTO product_stock (product_id, available)
          VALUES (?, ?)
          ON CONFLICT(product_id)
          DO UPDATE SET available = excluded.available
        `).bind(
          data.id,
          data.available ? 1 : 0
        ).run();

        return json({ success: true });
      }

      return json({ error: "Not found" }, 404);
    } catch (error) {
      console.error("Worker request failed:", error);
      return json({ error: url.pathname === "/api/orders"
        ? "Order could not be saved. Please try again or call the store before placing another order."
        : ["/api/orders/track", "/api/orders/tracking-account"].includes(url.pathname) ? "Order tracking is temporarily unavailable."
        : url.pathname.startsWith("/api/dispatch/") ? "Dispatch service unavailable. Try again."
          : "Stock service unavailable" }, 503);
    }
  }
};
