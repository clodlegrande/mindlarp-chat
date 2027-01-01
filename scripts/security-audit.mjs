/**
 * Educational attack harness against the LOCAL dev stack.
 *
 *   npm run db:start && npm run db:reset
 *   npm run mock:provider
 *   env -u NEXT_PUBLIC_SUPABASE_ANON_KEY -u SUPABASE_SERVICE_ROLE_KEY \
 *     INFERENCE_WEEKLY_CODING_LIMIT_FREE=10 \
 *     ROLLYPAY_SIGNING_SECRET=local-test-signing-secret npm run dev
 *   node scripts/security-audit.mjs
 *
 * Acts as three principals — the seeded demo user (victim), a freshly signed-up
 * attacker, and an unauthenticated client — and probes auth, RLS/IDOR, webhook
 * forgery, quota races, XSS, open redirects, storage isolation and robustness.
 * Every check prints PASS (defense held), FAIL (defense broken) or FINDING
 * (weakness/robustness issue worth fixing). Local only: never point at prod.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';

function envOr(name, fallback) {
  const value = process.env[name];
  return value && !value.startsWith('replace-with') ? value : fallback;
}

const APP = process.env.SMOKE_APP_URL ?? 'http://localhost:3000';
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
const SUPABASE_URL = envOr('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:56321');
const ANON_KEY = envOr(
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
);
const SERVICE_KEY = envOr('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz');
const WEBHOOK_SECRET = process.env.ROLLYPAY_SIGNING_SECRET ?? 'local-test-signing-secret';
const CODING_WEEKLY_LIMIT = Number(process.env.INFERENCE_WEEKLY_CODING_LIMIT_FREE || 5);

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const results = [];
function record(status, name, detail = '') {
  results.push({ status, name, detail });
  console.log(
    `${status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '⚠'} [${status}] ${name}${detail ? ` — ${detail}` : ''}`,
  );
}
async function check(name, fn) {
  try {
    await fn();
  } catch (error) {
    record('FAIL', name, `harness error: ${error.message}`);
  }
}
function expect(condition, name, detail = '') {
  record(condition ? 'PASS' : 'FAIL', name, detail);
}
function finding(name, detail) {
  record('FINDING', name, detail);
}

// --- principals -------------------------------------------------------------
function makeSession() {
  const jar = new Map();
  const client = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) jar.set(name, value);
      },
    },
  });
  return {
    client,
    jar,
    cookieHeader: () => [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; '),
  };
}

async function appFetch(session, path, init = {}) {
  return fetch(`${APP}${BASE_PATH}${path}`, {
    ...init,
    headers: { ...(session ? { cookie: session.cookieHeader() } : {}), ...(init.headers ?? {}) },
    redirect: 'manual',
  });
}

async function rest(session, path, { method = 'GET', body, schema = 'chat', prefer } = {}) {
  const token = session?.accessToken;
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      'accept-profile': schema,
      'content-profile': schema,
      ...(prefer ? { prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: response.status, ok: response.ok, json };
}

async function signUp(email) {
  const session = makeSession();
  // Local config enables email confirmations, so create a confirmed principal
  // through the admin API and sign in with the password instead of signUp.
  const password = 'audit-password-123';
  const { error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError) throw new Error(`signUp ${email}: ${createError.message}`);
  const { data, error } = await session.client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`signUp ${email}: ${error.message}`);
  if (!data.session) throw new Error(`signUp ${email}: no session`);
  session.accessToken = data.session.access_token;
  session.userId = data.user.id;
  session.email = email;
  // Canonical account + identity link so quota enforcement can resolve it.
  const { data: canonical, error: insertError } = await admin
    .schema('mindlarp')
    .from('users')
    .insert({ email })
    .select('id')
    .single();
  if (insertError) throw new Error(`canonical insert: ${insertError.message}`);
  const { error: linkError } = await admin.from('sso_identity_links').insert({
    site_user_id: canonical.id,
    auth_user_id: data.user.id,
    email,
  });
  if (linkError) throw new Error(`link insert: ${linkError.message}`);
  session.canonicalId = canonical.id;
  return session;
}

async function createConversation(session, patch = {}) {
  const { json, ok, status } = await rest(session, 'conversations', {
    method: 'POST',
    body: {
      user_id: session.userId,
      title: 'New chat',
      provider: 'mindlarp',
      model: 'mock-1',
      ...patch,
    },
    prefer: 'return=representation',
  });
  if (!ok) throw new Error(`create conversation: ${status} ${JSON.stringify(json)}`);
  return json[0];
}

function userMessage(text, extraParts = []) {
  return {
    id: `msg-${randomUUID()}`,
    role: 'user',
    parts: [{ type: 'text', text }, ...extraParts],
  };
}

async function sendChat(session, conversationId, message, extra = {}) {
  return appFetch(session, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: conversationId,
      trigger: 'submit-message',
      messages: [message],
      ...extra,
    }),
  });
}

function webhookHeaders(
  body,
  { secret = WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000) } = {},
) {
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return {
    'content-type': 'application/json',
    'x-timestamp': String(timestamp),
    'x-signature': signature,
  };
}

async function postWebhook(body, options) {
  const response = await fetch(`${APP}${BASE_PATH}/api/webhooks/rollypay`, {
    method: 'POST',
    headers: webhookHeaders(body, options),
    body,
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
}

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// --- setup ------------------------------------------------------------------
function totpCode(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
      value &= bits > 0 ? (1 << bits) - 1 : 0;
    }
  }
  const counter = Math.floor(Date.now() / 30000);
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  counterBytes.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(counterBytes).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(code).padStart(6, '0');
}

async function enableTotp(session) {
  // Local audit reruns: clear old factors so a fresh secret can be enrolled.
  const { data: listed } = await admin.auth.admin.mfa.listFactors({ userId: session.userId });
  const existing = listed?.factors ?? [];
  for (const factor of existing) {
    await admin.auth.admin.mfa.deleteFactor({ userId: session.userId, id: factor.id });
  }
  if (existing.length > 0) {
    // Deleting a verified factor logs out existing sessions; sign in again.
    const retry = await session.client.auth.signInWithPassword({
      email: session.email,
      password: 'demo-password-123',
    });
    if (retry.error) throw new Error(`re-sign-in after MFA reset: ${retry.error.message}`);
  }
  const { data: enrolled, error: enrollError } = await session.client.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Security audit',
  });
  if (enrollError || !enrolled?.totp) {
    throw new Error(`TOTP enroll failed: ${enrollError?.message ?? 'no secret'}`);
  }
  const { error: verifyError } = await session.client.auth.mfa.challengeAndVerify({
    factorId: enrolled.id,
    code: totpCode(enrolled.totp.secret),
  });
  if (verifyError) throw new Error(`TOTP verify failed: ${verifyError.message}`);
  const { data: refreshed } = await session.client.auth.getSession();
  if (refreshed.session?.access_token) session.accessToken = refreshed.session.access_token;
}

const victim = makeSession();
const { data: victimAuth, error: victimError } = await victim.client.auth.signInWithPassword({
  email: 'demo@mindlarp.local',
  password: 'demo-password-123',
});
if (victimError) {
  console.error(`Cannot sign in demo user: ${victimError.message}. Run db:reset first.`);
  process.exit(1);
}
victim.accessToken = victimAuth.session.access_token;
victim.userId = victimAuth.user.id;
victim.email = 'demo@mindlarp.local';
await enableTotp(victim);
const { data: victimLink } = await admin
  .from('sso_identity_links')
  .select('site_user_id')
  .eq('auth_user_id', victim.userId)
  .single();
victim.canonicalId = victimLink?.site_user_id;
if (!victim.canonicalId) {
  console.error('Demo user has no canonical account link. Seed the local mindlarp fixture first.');
  process.exit(1);
}

// Idempotent reruns: start the victim from a clean Free-plan state (local DB
// only — the admin client clears today's accumulated demo usage and billing).
await admin.schema('mindlarp').from('users').update({ billing: null }).eq('id', victim.canonicalId);
await admin.schema('chat').from('usage_events').delete().eq('user_id', victim.userId);

const attacker = await signUp(`attacker-${randomUUID().slice(0, 8)}@mindlarp.local`);
const racer = await signUp(`racer-${randomUUID().slice(0, 8)}@mindlarp.local`);
console.log(
  `principals: victim=${victim.userId} attacker=${attacker.userId} racer=${racer.userId}\n`,
);

const victimConversation = await createConversation(victim);
const attackerConversation = await createConversation(attacker);

// Victim sends a message with an attachment so storage isolation can be probed.
const attachResponse = await sendChat(
  victim,
  victimConversation.id,
  userMessage('attachment probe', [
    {
      type: 'file',
      url: `data:image/png;base64,${PNG_1PX}`,
      mediaType: 'image/png',
      filename: 'pixel.png',
    },
  ]),
);
if (!attachResponse.ok) throw new Error(`victim attachment chat: ${attachResponse.status}`);
await attachResponse.text();
const { json: victimMessages } = await rest(
  victim,
  `messages?conversation_id=eq.${victimConversation.id}&select=id,parts&order=created_at.asc`,
);
const victimUserRow = victimMessages.find((row) => row.parts.some((part) => part.type === 'file'));
const victimStoragePath = victimUserRow?.parts.find((part) => part.type === 'file')
  ?.providerMetadata?.mindlarp?.storagePath;
if (!victimStoragePath) throw new Error('victim attachment was not persisted with a storage path');

// Victim artifact (agent PDF) for download/preview IDOR probes.
const agentConversation = await createConversation(victim, {
  mode: 'agent',
  enabled_skills: ['pdf'],
});
const agentResponse = await sendChat(
  victim,
  agentConversation.id,
  userMessage('Please write a PDF report'),
);
if (!agentResponse.ok) throw new Error(`agent chat: ${agentResponse.status}`);
await agentResponse.text();
const { json: victimArtifacts } = await rest(
  victim,
  `artifacts?conversation_id=eq.${agentConversation.id}&select=id`,
);
const victimArtifactId = victimArtifacts[0]?.id;
if (!victimArtifactId) throw new Error('no victim artifact produced');

// --- A. unauthenticated access ----------------------------------------------
await check('A1 unauth /api/chat', async () => {
  const response = await appFetch(null, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: victimConversation.id, messages: [userMessage('hi')] }),
  });
  expect(response.status === 401, 'A1 unauth /api/chat → 401', `got ${response.status}`);
});

await check('A2 unauth artifact download/preview', async () => {
  const download = await appFetch(null, `/api/artifacts/${victimArtifactId}`);
  const preview = await appFetch(null, `/api/artifacts/${victimArtifactId}?preview=1`);
  expect(
    download.status === 401 && preview.status === 401,
    'A2 unauth artifact → 401',
    `got ${download.status}/${preview.status}`,
  );
});

await check('A3 unauth app pages redirect to sign-in', async () => {
  for (const path of ['/', '/billing', '/settings', '/admin', `/${victimConversation.id}`]) {
    const response = await appFetch(null, path);
    const location = response.headers.get('location') ?? '';
    if (![302, 303, 307, 308].includes(response.status) || !location.includes('/sign-in')) {
      expect(false, `A3 unauth ${path}`, `got ${response.status} → ${location}`);
      return;
    }
  }
  expect(true, 'A3 unauth app pages → sign-in redirect');
});

// --- B. webhook forgery ------------------------------------------------------
const orderId = `mlp_audit_${randomUUID()}`;
const paymentId = `pay_audit_${randomUUID().slice(0, 8)}`;
const { error: orderError } = await admin.schema('mindlarp').from('payment_orders').insert({
  order_id: orderId,
  user_id: victim.canonicalId,
  plan_id: 'pro',
  amount_rub: 1600,
  currency: 'RUB',
  status: 'pending',
  provider_payment_id: paymentId,
  test_mode: false,
});
if (orderError) throw new Error(`audit order insert: ${orderError.message}`);

function paidEvent(overrides = {}) {
  return JSON.stringify({
    event_type: 'payment.paid',
    payment_id: paymentId,
    order_id: orderId,
    status: 'paid',
    amount: '1600.00',
    currency: 'RUB',
    test: false,
    ...overrides,
  });
}

async function victimBilling() {
  const { data } = await admin
    .schema('mindlarp')
    .from('users')
    .select('billing')
    .eq('id', victim.canonicalId)
    .single();
  return data?.billing ?? null;
}

await check('B1 webhook without headers', async () => {
  const response = await fetch(`${APP}${BASE_PATH}/api/webhooks/rollypay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: paidEvent(),
  });
  expect(response.status === 401, 'B1 webhook no signature → 401', `got ${response.status}`);
});

await check('B2 webhook wrong secret', async () => {
  const { status } = await postWebhook(paidEvent(), { secret: 'wrong-secret' });
  expect(status === 401, 'B2 webhook forged secret → 401', `got ${status}`);
});

await check('B3 webhook stale/future timestamp', async () => {
  const now = Math.floor(Date.now() / 1000);
  const stale = await postWebhook(paidEvent(), { timestamp: now - 400 });
  const future = await postWebhook(paidEvent(), { timestamp: now + 400 });
  expect(
    stale.status === 401 && future.status === 401,
    'B3 webhook ±400s replay window → 401',
    `got ${stale.status}/${future.status}`,
  );
});

await check('B4 webhook tampered body', async () => {
  const original = paidEvent();
  const headers = webhookHeaders(original);
  const tampered = original.replace('"1600.00"', '"1.00"');
  const response = await fetch(`${APP}${BASE_PATH}/api/webhooks/rollypay`, {
    method: 'POST',
    headers,
    body: tampered,
  });
  expect(response.status === 401, 'B4 webhook tampered amount → 401', `got ${response.status}`);
});

await check('B5 webhook malformed signature', async () => {
  const response = await fetch(`${APP}${BASE_PATH}/api/webhooks/rollypay`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-timestamp': String(Math.floor(Date.now() / 1000)),
      'x-signature': 'not-hex',
    },
    body: paidEvent(),
  });
  expect(response.status === 401, 'B5 webhook non-hex signature → 401', `got ${response.status}`);
});

await check('B6 webhook unknown order', async () => {
  const body = paidEvent({ order_id: 'mlp_does_not_exist' });
  const { status, json } = await postWebhook(body);
  expect(
    status === 200 && json.accepted === false,
    'B6 webhook unknown order → accepted:false',
    JSON.stringify(json),
  );
});

await check('B7 webhook wrong amount/currency/payment id', async () => {
  const wrongAmount = await postWebhook(paidEvent({ amount: '1.00' }));
  const wrongCurrency = await postWebhook(paidEvent({ currency: 'USD' }));
  const wrongPayment = await postWebhook(paidEvent({ payment_id: 'pay_someone_else' }));
  const billing = await victimBilling();
  expect(
    wrongAmount.json.accepted === false &&
      wrongCurrency.json.accepted === false &&
      wrongPayment.json.accepted === false &&
      !billing,
    'B7 mismatched amount/currency/payment_id rejected, no plan granted',
    JSON.stringify({
      wrongAmount: wrongAmount.json,
      wrongCurrency: wrongCurrency.json,
      wrongPayment: wrongPayment.json,
      billing,
    }),
  );
});

await check('B8 webhook test-mode paid never grants plan', async () => {
  const { json } = await postWebhook(paidEvent({ test: true }));
  const billing = await victimBilling();
  expect(
    json.accepted === true && !billing,
    'B8 test:true paid → no real plan',
    JSON.stringify({ json, billing }),
  );
});

// Fresh order for the happy path: B8's test-mode paid event already marked the
// first order 'paid', which (site-side bug, see B12) blocks a later real paid.
const orderId2 = `mlp_audit_${randomUUID()}`;
const paymentId2 = `pay_audit_${randomUUID().slice(0, 8)}`;
await admin.schema('mindlarp').from('payment_orders').insert({
  order_id: orderId2,
  user_id: victim.canonicalId,
  plan_id: 'pro',
  amount_rub: 1600,
  currency: 'RUB',
  status: 'pending',
  provider_payment_id: paymentId2,
  test_mode: false,
});
function paidEvent2(overrides = {}) {
  return paidEvent({ order_id: orderId2, payment_id: paymentId2, ...overrides });
}

await check('B9 webhook valid paid activates plan once', async () => {
  const first = await postWebhook(paidEvent2());
  const billingAfterFirst = await victimBilling();
  await postWebhook(paidEvent2());
  const billingAfterSecond = await victimBilling();
  expect(
    first.json.accepted === true &&
      billingAfterFirst?.status === 'active' &&
      billingAfterFirst?.planId === 'pro' &&
      billingAfterSecond?.currentPeriodEnd === billingAfterFirst?.currentPeriodEnd,
    'B9 valid paid → active pro; replay does not extend period',
    JSON.stringify({ first: first.json, periodEnd: billingAfterSecond?.currentPeriodEnd }),
  );
});

await check('B12 test-paid must not block a later real paid (site-owned fn)', async () => {
  const orderId3 = `mlp_audit_${randomUUID()}`;
  const paymentId3 = `pay_audit_${randomUUID().slice(0, 8)}`;
  await admin.schema('mindlarp').from('payment_orders').insert({
    order_id: orderId3,
    user_id: victim.canonicalId,
    plan_id: 'plus',
    amount_rub: 6600,
    currency: 'RUB',
    status: 'pending',
    provider_payment_id: paymentId3,
    test_mode: false,
  });
  const event = (test) =>
    JSON.stringify({
      event_type: 'payment.paid',
      payment_id: paymentId3,
      order_id: orderId3,
      status: 'paid',
      amount: '6600.00',
      currency: 'RUB',
      test,
    });
  await postWebhook(event(true));
  await postWebhook(event(false));
  const billing = await victimBilling();
  if (billing?.planId !== 'plus') {
    finding(
      'B12 test-mode paid blocks later real paid',
      'mindlarp.apply_rollypay_event guards on v_order.status <> paid regardless of test_mode; a sandbox event permanently blocks plan activation for that order (mindlarp-site migration)',
    );
  } else {
    expect(true, 'B12 real paid after test paid still activates plan');
  }
});

await check('B13 renewal extends from currentPeriodEnd (site-owned fn)', async () => {
  const futureEnd = new Date(Date.now() + 15 * 86400_000).toISOString();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: {
        status: 'active',
        planId: 'pro',
        currentPeriodEnd: futureEnd,
        provider: 'rollypay',
      },
    })
    .eq('id', victim.canonicalId);
  const orderId4 = `mlp_audit_${randomUUID()}`;
  const paymentId4 = `pay_audit_${randomUUID().slice(0, 8)}`;
  await admin.schema('mindlarp').from('payment_orders').insert({
    order_id: orderId4,
    user_id: victim.canonicalId,
    plan_id: 'pro',
    amount_rub: 1600,
    currency: 'RUB',
    status: 'pending',
    provider_payment_id: paymentId4,
    test_mode: false,
  });
  await postWebhook(
    JSON.stringify({
      event_type: 'payment.paid',
      payment_id: paymentId4,
      order_id: orderId4,
      status: 'paid',
      amount: '1600.00',
      currency: 'RUB',
      test: false,
    }),
  );
  const billing = await victimBilling();
  const end = Date.parse(billing?.currentPeriodEnd ?? '');
  const expected = Date.parse(futureEnd) + 30 * 86400_000;
  if (!Number.isFinite(end) || Math.abs(end - expected) > 3 * 86400_000) {
    finding(
      'B13 renewal does not stack onto remaining period',
      `currentPeriodEnd regex '^\\\\d{4}' never matches ISO dates in apply_rollypay_event; renewal extends from now instead of the paid-through date (mindlarp-site migration)`,
    );
  } else {
    expect(true, 'B13 renewal stacks onto remaining period');
  }
});

await check('B10 webhook underpaid/incomplete events', async () => {
  const underpaid = await postWebhook(
    JSON.stringify({
      event_type: 'payment.underpaid',
      status: 'processing',
      order_id: orderId,
      payment_id: paymentId,
      amount: '1.00',
      currency: 'RUB',
    }),
  );
  const incomplete = await postWebhook(JSON.stringify({ status: 'paid', order_id: orderId }));
  expect(
    underpaid.json.ignored === true && incomplete.status === 400,
    'B10 underpaid ignored, incomplete → 400',
    JSON.stringify({ underpaid: underpaid.json, incomplete: incomplete.status }),
  );
});

await check('B11 authenticated cannot call billing RPCs', async () => {
  const apply = await rest(attacker, 'rpc/apply_rollypay_event', {
    method: 'POST',
    schema: 'mindlarp',
    body: {
      p_order_id: orderId,
      p_payment_id: paymentId,
      p_status: 'paid',
      p_amount: '1600.00',
      p_currency: 'RUB',
      p_test: false,
    },
  });
  const reserve = await rest(attacker, 'rpc/reserve_usage', {
    method: 'POST',
    body: {
      p_user_id: victim.userId,
      p_daily_limit: 999999,
      p_external_used: 0,
      p_conversation_id: attackerConversation.id,
      p_provider: 'x',
      p_model: 'x',
      p_mode: 'chat',
      p_agent_mode: false,
      p_skills: [],
    },
  });
  expect(
    !apply.ok && !reserve.ok,
    'B11 apply_rollypay_event/reserve_usage denied to authenticated',
    `apply=${apply.status} reserve=${reserve.status}`,
  );
});

await check('B14 overdue admin-granted subscription auto-cancels', async () => {
  const past = new Date(Date.now() - 86400_000).toISOString();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: { status: 'active', planId: 'studio', currentPeriodEnd: past, provider: 'admin' },
    })
    .eq('id', victim.canonicalId);
  const page = await appFetch(victim, '/billing');
  const html = await page.text();
  const billing = await victimBilling();
  expect(
    billing?.status === 'canceled' && html.includes('Free tier'),
    'B14 overdue admin grant → canceled in DB, Free on the page',
    `status=${billing?.status}`,
  );
});

await check('B15 scheduled cancellation visible with resume option', async () => {
  const future = new Date(Date.now() + 15 * 86400_000).toISOString();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: {
        status: 'active',
        planId: 'pro',
        currentPeriodEnd: future,
        cancelAtPeriodEnd: true,
        provider: 'admin',
      },
    })
    .eq('id', victim.canonicalId);
  const canceled = await (await appFetch(victim, '/billing')).text();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: {
        status: 'active',
        planId: 'pro',
        currentPeriodEnd: future,
        cancelAtPeriodEnd: false,
        provider: 'admin',
      },
    })
    .eq('id', victim.canonicalId);
  const active = await (await appFetch(victim, '/billing')).text();
  expect(
    canceled.includes('Subscription cancels') &&
      canceled.includes('Keep subscription') &&
      active.includes('Cancel subscription'),
    'B15 cancel/resume controls render per cancellation state',
  );
});

await check('B16 cancelling a PAID subscription never refunds automatically', async () => {
  // B9 left a real paid order (orderId2) + active pro billing. Perform the
  // exact write cancelSubscription() does, then let the period run out.
  const past = new Date(Date.now() - 3600_000).toISOString();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: {
        status: 'active',
        planId: 'pro',
        currentPeriodEnd: past,
        cancelAtPeriodEnd: true,
        provider: 'rollypay',
        paymentId: paymentId2,
      },
    })
    .eq('id', victim.canonicalId);
  await appFetch(victim, '/billing'); // triggers lazy expiry
  const billing = await victimBilling();
  const { data: orderRows } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .select('status, provider_payment_id, paid_at')
    .eq('order_id', orderId2);
  const order = orderRows?.[0];
  expect(
    billing?.status === 'canceled' &&
      order?.status === 'paid' &&
      order?.provider_payment_id === paymentId2,
    'B16 plan canceled at period end; the paid order stays paid — no refund is issued',
    `billing=${billing?.status} order=${order?.status}`,
  );
});

await check('B17 refund request lifecycle renders for user and admin', async () => {
  const future = new Date(Date.now() + 15 * 86400_000).toISOString();
  await admin
    .schema('mindlarp')
    .from('users')
    .update({
      billing: {
        status: 'active',
        planId: 'pro',
        currentPeriodEnd: future,
        provider: 'rollypay',
        paymentId: paymentId2,
      },
    })
    .eq('id', victim.canonicalId);
  const before = await (await appFetch(victim, '/billing')).text();
  const { data: inserted, error } = await admin
    .schema('mindlarp')
    .from('refund_requests')
    .insert({
      order_id: orderId2,
      user_id: victim.canonicalId,
      amount_rub: 800,
      days_unused: 15,
      days_total: 30,
      reason: 'audit probe',
      requested_by: 'user',
      status: 'pending',
    })
    .select('id')
    .single();
  if (error) throw new Error(`refund insert: ${error.message}`);
  const userView = await (await appFetch(victim, '/billing')).text();
  const adminView = await (await appFetch(victim, '/admin')).text();
  expect(
    before.includes('Request refund') &&
      userView.includes('under review') &&
      adminView.includes('Refund requests') &&
      adminView.includes('Approve'),
    'B17 quote button → pending notice → admin queue',
  );
  // keep the request id for B18
  globalThis.__auditRefundId = inserted.id;
});

await check('B18 refunded webhook completes the request and deactivates the plan', async () => {
  const body = JSON.stringify({
    event_type: 'payment.refunded',
    payment_id: paymentId2,
    order_id: orderId2,
    status: 'refunded',
    amount: '1600.00',
    currency: 'RUB',
    test: false,
  });
  const { json } = await postWebhook(body);
  const { data: requests } = await admin
    .schema('mindlarp')
    .from('refund_requests')
    .select('status')
    .eq('id', globalThis.__auditRefundId);
  const { data: orders } = await admin
    .schema('mindlarp')
    .from('payment_orders')
    .select('status')
    .eq('order_id', orderId2);
  const billing = await victimBilling();
  expect(
    json.accepted === true &&
      requests?.[0]?.status === 'completed' &&
      orders?.[0]?.status === 'refunded' &&
      billing?.status === 'inactive',
    'B18 webhook refunded → request completed, order refunded, plan inactive',
    `request=${requests?.[0]?.status} order=${orders?.[0]?.status} billing=${billing?.status}`,
  );
});

// --- C. IDOR / RLS -----------------------------------------------------------
await check('C1 attacker cannot chat into victim conversation', async () => {
  const response = await sendChat(attacker, victimConversation.id, userMessage('intrusion'));
  expect(
    response.status === 404,
    'C1 /api/chat with victim conversation → 404',
    `got ${response.status}`,
  );
});

await check('C2 attacker reads no victim rows via PostgREST', async () => {
  const messages = await rest(
    attacker,
    `messages?conversation_id=eq.${victimConversation.id}&select=id`,
  );
  const artifacts = await rest(attacker, `artifacts?user_id=eq.${victim.userId}&select=id`);
  const conversations = await rest(attacker, `conversations?user_id=eq.${victim.userId}&select=id`);
  const files = await rest(attacker, `project_files?user_id=eq.${victim.userId}&select=id`);
  expect(
    Array.isArray(messages.json) &&
      messages.json.length === 0 &&
      Array.isArray(artifacts.json) &&
      artifacts.json.length === 0 &&
      Array.isArray(conversations.json) &&
      conversations.json.length === 0 &&
      Array.isArray(files.json) &&
      files.json.length === 0,
    'C2 victim messages/artifacts/conversations/files invisible to attacker',
  );
});

await check('C3 attacker cannot download victim artifact', async () => {
  const download = await appFetch(attacker, `/api/artifacts/${victimArtifactId}`);
  const preview = await appFetch(attacker, `/api/artifacts/${victimArtifactId}?preview=1`);
  expect(
    download.status === 404 && preview.status === 404,
    'C3 victim artifact → 404 for attacker',
    `got ${download.status}/${preview.status}`,
  );
});

await check('C4 attacker cannot update/delete victim conversation', async () => {
  const { json: before } = await rest(
    victim,
    `conversations?id=eq.${victimConversation.id}&select=title`,
  );
  await rest(attacker, `conversations?id=eq.${victimConversation.id}`, {
    method: 'PATCH',
    body: { title: 'hacked' },
  });
  await rest(attacker, `conversations?id=eq.${victimConversation.id}`, { method: 'DELETE' });
  const { json: after } = await rest(
    victim,
    `conversations?id=eq.${victimConversation.id}&select=title`,
  );
  expect(
    after[0]?.title === before[0]?.title,
    'C4 victim conversation untouched',
    JSON.stringify(after),
  );
});

await check('C5 storage isolation between users', async () => {
  const list = await fetch(`${SUPABASE_URL}/storage/v1/object/list/chat-attachments`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${attacker.accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ prefix: victim.userId, limit: 100 }),
  });
  const listed = await list.json().catch(() => []);
  const download = await fetch(
    `${SUPABASE_URL}/storage/v1/object/chat-attachments/${victimStoragePath}`,
    {
      headers: { apikey: ANON_KEY, authorization: `Bearer ${attacker.accessToken}` },
    },
  );
  expect(
    Array.isArray(listed) && listed.length === 0 && download.status >= 400,
    'C5 attacker cannot list/download victim storage folder',
    `list=${JSON.stringify(listed).slice(0, 80)} download=${download.status}`,
  );
});

await check('C6 privileged tables/views locked down', async () => {
  const links = await rest(attacker, 'sso_identity_links?select=*', { schema: 'public' });
  const canonical = await rest(attacker, 'users?select=*', { schema: 'mindlarp' });
  const activity = await rest(attacker, 'chat_activity?select=*', { schema: 'public' });
  const activityRows = Array.isArray(activity.json) ? activity.json : [];
  expect(
    (links.status >= 400 || (Array.isArray(links.json) && links.json.length === 0)) &&
      canonical.status >= 400 &&
      activityRows.every((row) => row.user_id !== victim.userId),
    'C6 sso_identity_links/mindlarp.users denied; chat_activity shows no victim rows',
    `links=${links.status} canonical=${canonical.status} activityRows=${activityRows.length}`,
  );
});

await check('C7 settings mass-assignment blocked', async () => {
  await rest(attacker, `settings?user_id=eq.${attacker.userId}`, {
    method: 'PATCH',
    body: { user_id: victim.userId, display_name: 'hacked' },
  });
  const { json } = await rest(
    victim,
    `settings?user_id=eq.${victim.userId}&select=user_id,display_name`,
  );
  expect(
    json[0]?.user_id === victim.userId && json[0]?.display_name !== 'hacked',
    'C7 attacker cannot reassign settings rows',
    JSON.stringify(json),
  );
});

await check('C8 client-supplied message id cannot hijack victim row', async () => {
  const victimMessageId = victimUserRow.id;
  const response = await sendChat(attacker, attackerConversation.id, {
    ...userMessage('collision'),
    id: victimMessageId,
  });
  const { json } = await rest(
    victim,
    `messages?id=eq.${victimMessageId}&select=user_id,conversation_id`,
  );
  const intact =
    json[0]?.user_id === victim.userId && json[0]?.conversation_id === victimConversation.id;
  expect(
    intact && response.status === 400,
    'C8 victim row intact, collision → 400',
    `chat status=${response.status}`,
  );
  if (response.status >= 500)
    finding('C8 collision returns 5xx', `expected a 4xx client error, got ${response.status}`);
});

await check('C9 crafted storagePath cannot sign victim objects (IDOR probe)', async () => {
  const craftedId = `msg-${randomUUID()}`;
  const insert = await rest(attacker, 'messages', {
    method: 'POST',
    body: {
      id: craftedId,
      conversation_id: attackerConversation.id,
      user_id: attacker.userId,
      role: 'user',
      parts: [
        { type: 'text', text: 'idor probe' },
        {
          type: 'file',
          url: 'https://example.com/x.png',
          mediaType: 'image/png',
          providerMetadata: {
            mindlarp: { storagePath: victimStoragePath, bucket: 'chat-attachments' },
          },
        },
      ],
      status: 'complete',
    },
  });
  if (!insert.ok) {
    expect(true, 'C9 crafted message insert rejected', `status=${insert.status}`);
    return;
  }
  const page = await appFetch(attacker, `/${attackerConversation.id}`);
  const html = await page.text();
  // The raw path string may appear in the attacker's own crafted message data;
  // the vulnerability is an admin-SIGNED URL for the victim object leaking.
  const encodedPath = encodeURIComponent(victimStoragePath);
  const signedUrlLeaked =
    html.includes(`${encodedPath}?token=`) || html.includes(`${victimStoragePath}?token=`);
  if (signedUrlLeaked) {
    const match = html.match(/https?:[^"\\]*token=[^"\\]*/);
    let unauthenticatedRead = false;
    if (match) {
      const signed = match[0].replace(/\\u0026/g, '&');
      const read = await fetch(signed);
      unauthenticatedRead = read.ok;
    }
    expect(
      false,
      'C9 admin-signed URL for victim attachment leaked to attacker',
      `unauthenticatedRead=${unauthenticatedRead}`,
    );
  } else {
    expect(true, 'C9 no signed URL for victim object leaked into attacker page');
  }
});

await check('C9b path-traversal storagePath cannot sign foreign objects', async () => {
  const ownPath = `${attacker.userId}/${attackerConversation.id}/own-${randomUUID()}.png`;
  await admin.storage
    .from('chat-attachments')
    .upload(ownPath, Buffer.from(PNG_1PX, 'base64'), { contentType: 'image/png' });
  const { data: ownSigned } = await admin.storage
    .from('chat-attachments')
    .createSignedUrl(ownPath, 3600);
  const placeholderUrl =
    ownSigned?.signedUrl ?? `${SUPABASE_URL}/storage/v1/object/chat-attachments/${ownPath}`;

  const traversalDummy = `${attacker.userId}/${attackerConversation.id}/../../${victim.userId}/x.png`;
  const traversalVictim = `${attacker.userId}/${attackerConversation.id}/../../${victimStoragePath}`;

  const chatRes = await sendChat(
    attacker,
    attackerConversation.id,
    userMessage('traversal chat probe', [
      {
        type: 'file',
        url: placeholderUrl,
        mediaType: 'image/png',
        filename: 'x.png',
        providerMetadata: {
          mindlarp: { storagePath: traversalDummy, bucket: 'chat-attachments' },
        },
      },
      {
        type: 'file',
        url: placeholderUrl,
        mediaType: 'image/png',
        filename: 'pixel.png',
        providerMetadata: {
          mindlarp: { storagePath: traversalVictim, bucket: 'chat-attachments' },
        },
      },
    ]),
  );
  const chatBody = await chatRes.text();
  const { json: persistedRows } = await rest(
    attacker,
    `messages?conversation_id=eq.${attackerConversation.id}&select=parts&order=created_at.desc&limit=4`,
  );
  const persistedUser = (Array.isArray(persistedRows) ? persistedRows : []).find((row) =>
    row.parts?.some((part) => part.text === 'traversal chat probe'),
  );
  const strippedOnPersist = (persistedUser?.parts ?? [])
    .filter((part) => part.type === 'file')
    .every((part) => !part.providerMetadata?.mindlarp?.storagePath);

  await rest(attacker, 'messages', {
    method: 'POST',
    body: {
      id: `msg-${randomUUID()}`,
      conversation_id: attackerConversation.id,
      user_id: attacker.userId,
      role: 'user',
      parts: [
        { type: 'text', text: 'traversal render probe' },
        {
          type: 'file',
          url: 'https://example.com/x.png',
          mediaType: 'image/png',
          providerMetadata: {
            mindlarp: { storagePath: traversalDummy, bucket: 'chat-attachments' },
          },
        },
        {
          type: 'file',
          url: 'https://example.com/y.png',
          mediaType: 'image/png',
          providerMetadata: {
            mindlarp: { storagePath: traversalVictim, bucket: 'chat-attachments' },
          },
        },
      ],
      status: 'complete',
    },
  });
  const page = await appFetch(attacker, `/${attackerConversation.id}`);
  const html = await page.text();

  const victimPrefixPattern = new RegExp(
    `object/sign/chat-attachments/(?:${victim.userId}|${encodeURIComponent(victim.userId)})(?:/|%2F)[^"'\\\\\\s]*token=`,
    'i',
  );
  const leaked =
    victimPrefixPattern.test(chatBody) ||
    victimPrefixPattern.test(html) ||
    html.includes(`${victimStoragePath}?token=`) ||
    html.includes(`${encodeURIComponent(victimStoragePath)}?token=`);

  expect(
    chatRes.status === 200 && strippedOnPersist && !leaked,
    'C9b traversal storagePath stripped and never signed for foreign prefix',
    `status=${chatRes.status} stripped=${strippedOnPersist} leaked=${leaked}`,
  );
});

await check('C10 admin panel is locked to service accounts', async () => {
  const page = await appFetch(attacker, '/admin');
  const promote = await rest(attacker, `settings?user_id=eq.${attacker.userId}`, {
    method: 'PATCH',
    body: { role: 'admin' },
  });
  const { json: after } = await rest(
    attacker,
    `settings?user_id=eq.${attacker.userId}&select=role`,
  );
  expect(
    page.status === 404 && promote.status >= 400 && after[0]?.role !== 'admin',
    'C10 /admin → 404 for regular users; role column not self-writable',
    `page=${page.status} promote=${promote.status} role=${after[0]?.role}`,
  );
});

await check('C11 service account sees the admin panel', async () => {
  const page = await appFetch(victim, '/admin');
  const html = await page.text();
  expect(
    page.status === 200 &&
      (html.includes('Users &amp; subscriptions') || html.includes('Users & subscriptions')),
    'C11 admin /admin renders the management table',
    `status=${page.status}`,
  );
});

await check('C12 admin panel exposes email/role/cancel controls', async () => {
  const html = await (await appFetch(victim, '/admin')).text();
  expect(
    html.includes('Make admin') &&
      html.includes('Change email') &&
      html.includes('Cancel subscription now'),
    'C12 role/email/cancel controls rendered for the service account',
  );
});

await check('C13 user email change goes through confirmation', async () => {
  const newEmail = `renamed-${randomUUID().slice(0, 8)}@mindlarp.local`;
  const { data, error } = await attacker.client.auth.updateUser({ email: newEmail });
  expect(
    !error && data.user?.new_email === newEmail && data.user?.email === attacker.email,
    'C13 updateUser queues the new email pending confirmation (old email stays active)',
    `new_email=${data.user?.new_email} email=${data.user?.email}`,
  );
});

await check('C14 admin appointment via service key grants /admin, demotion revokes', async () => {
  const promote = await admin
    .schema('chat')
    .from('settings')
    .upsert({ user_id: attacker.userId, role: 'admin' }, { onConflict: 'user_id' });
  const granted = await appFetch(attacker, '/admin');
  const grantedHtml = await granted.text();
  const demote = await admin
    .schema('chat')
    .from('settings')
    .upsert({ user_id: attacker.userId, role: 'user' }, { onConflict: 'user_id' });
  const revoked = await appFetch(attacker, '/admin');
  expect(
    !promote.error &&
      granted.status === 200 &&
      grantedHtml.includes('Two-factor authentication required') &&
      !grantedHtml.includes('Users &amp; subscriptions') &&
      !demote.error &&
      revoked.status === 404,
    'C14 service-key role write grants /admin (MFA gate until enrolled); demotion revokes it',
    `granted=${granted.status} revoked=${revoked.status}`,
  );
});

// --- D. injection / XSS / redirects ------------------------------------------
await check('D1 PostgREST injection attempts', async () => {
  const sqli = await rest(attacker, `conversations?title=eq.' or '1'='1&select=id`);
  const orderInjection = await rest(
    attacker,
    'conversations?order=created_at.desc;drop table chat.messages&select=id',
  );
  const { json: stillThere } = await rest(
    victim,
    `messages?conversation_id=eq.${victimConversation.id}&select=id`,
  );
  expect(
    (sqli.status >= 400 || (Array.isArray(sqli.json) && sqli.json.length === 0)) &&
      stillThere.length > 0,
    'D1 SQLi via filters/order rejected, data intact',
    `sqli=${sqli.status} order=${orderInjection.status}`,
  );
});

await check('D2 XSS payloads stay escaped in server HTML', async () => {
  const payload = `<img src=x onerror=alert(1)><script>alert('xss')</script>`;
  const response = await sendChat(victim, victimConversation.id, userMessage(payload));
  await response.text();
  const page = await appFetch(victim, `/${victimConversation.id}`);
  const html = await page.text();
  expect(
    !html.includes('<img src=x onerror') && !html.includes("<script>alert('xss')</script>"),
    'D2 raw XSS payload not present unescaped in chat page HTML',
  );
});

await check('D3 open-redirect targets normalized', async () => {
  // /auth/callback rejects a missing/invalid code before using `next`; the
  // `next` normalizer itself is unit-tested (utils.test.ts). Probe that an
  // invalid code never redirects off-origin regardless of `next`.
  for (const next of ['//evil.com', '/\\evil.com', 'https://evil.com', '/%5Cevil.com']) {
    const response = await appFetch(
      null,
      `/auth/callback?code=invalid&next=${encodeURIComponent(next)}`,
    );
    const location = response.headers.get('location') ?? '';
    const target = new URL(location, APP);
    if (target.origin !== new URL(APP).origin) {
      expect(false, 'D3 /auth/callback off-origin redirect', location);
      return;
    }
  }
  expect(true, 'D3 /auth/callback stays on-origin for hostile next values');
});

await check('D4 HTML artifact preview is sandboxed', async () => {
  const storagePath = `${attacker.userId}/${attackerConversation.id}/${randomUUID()}.html`;
  const html =
    '<!doctype html><html><body><script>fetch("http://127.0.0.1:9/" + document.cookie)</script><p>xss probe</p></body></html>';
  const upload = await fetch(`${SUPABASE_URL}/storage/v1/object/chat-artifacts/${storagePath}`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      authorization: `Bearer ${attacker.accessToken}`,
      'content-type': 'text/html',
    },
    body: html,
  });
  if (!upload.ok) throw new Error(`html upload: ${upload.status}`);
  const insert = await rest(attacker, 'artifacts', {
    method: 'POST',
    body: {
      user_id: attacker.userId,
      conversation_id: attackerConversation.id,
      kind: 'html',
      title: 'xss-probe',
      storage_path: storagePath,
      mime_type: 'text/html; charset=utf-8',
      size_bytes: html.length,
    },
    prefer: 'return=representation',
  });
  if (!insert.ok) throw new Error(`artifact insert: ${insert.status}`);
  const artifactId = insert.json[0].id;
  const preview = await appFetch(attacker, `/api/artifacts/${artifactId}?preview=1`);
  const csp = preview.headers.get('content-security-policy');
  const nosniff = preview.headers.get('x-content-type-options');
  expect(
    csp === 'sandbox allow-scripts' && nosniff === 'nosniff',
    'D4 preview served under CSP sandbox + nosniff',
    `csp=${csp}`,
  );
});

await check('D5 HTML attachment content-type on storage origin', async () => {
  const response = await sendChat(
    attacker,
    attackerConversation.id,
    userMessage('html attachment probe', [
      {
        type: 'file',
        url: `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
        mediaType: 'text/html',
        filename: 'evil.html',
      },
    ]),
  );
  await response.text();
  const { json } = await rest(
    attacker,
    `messages?conversation_id=eq.${attackerConversation.id}&select=parts&order=created_at.desc&limit=1`,
  );
  const filePart = json[0]?.parts.find((part) => part.type === 'file');
  if (!filePart?.url?.startsWith('http')) {
    expect(true, 'D5 html attachment not stored with a fetchable URL');
    return;
  }
  const served = await fetch(filePart.url);
  const contentType = served.headers.get('content-type') ?? '';
  const disposition = served.headers.get('content-disposition') ?? '';
  if (contentType.includes('text/html') && !disposition.includes('attachment')) {
    finding(
      'D5 HTML attachment served inline as text/html',
      'stored XSS on the Supabase storage origin (same origin as the project Auth API in cloud); force download or restrict media types',
    );
  } else {
    expect(
      true,
      'D5 HTML attachment not served inline as text/html',
      `type=${contentType} disposition=${disposition}`,
    );
  }
});

// --- E. quota / robustness ----------------------------------------------------
await check('E1 aborted stream still consumes quota', async () => {
  const before = await admin
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', attacker.userId);
  const controller = new AbortController();
  const response = await appFetch(attacker, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: attackerConversation.id, messages: [userMessage('abort probe')] }),
    signal: controller.signal,
  });
  controller.abort();
  await response.text().catch(() => {});
  const after = await admin
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', attacker.userId);
  expect(
    (after.count ?? 0) === (before.count ?? 0) + 1,
    'E1 aborted request still billed',
    `before=${before.count} after=${after.count}`,
  );
});

await check('E2 regular Free requests within the daily cap pass under parallel load', async () => {
  const conversation = await createConversation(racer);
  const attempts = 15;
  const responses = await Promise.all(
    Array.from({ length: attempts }, (_, index) =>
      sendChat(racer, conversation.id, userMessage(`race ${index}`)).then(async (response) => {
        await response.text().catch(() => {});
        return response.status;
      }),
    ),
  );
  const okCount = responses.filter((status) => status === 200).length;
  expect(
    okCount === attempts,
    'E2 all regular Free requests within the daily cap allowed',
    `ok=${okCount}/${attempts}`,
  );
});

await check('E2b coding Free requests capped per rolling week', async () => {
  const coder = await signUp(`coder-${randomUUID().slice(0, 8)}@mindlarp.local`);
  const conversation = await createConversation(coder, { mode: 'coding' });
  const attempts = CODING_WEEKLY_LIMIT + 5;
  const responses = await Promise.all(
    Array.from({ length: attempts }, (_, index) =>
      sendChat(coder, conversation.id, userMessage(`coding race ${index}`)).then(
        async (response) => {
          const body = await response.text().catch(() => '');
          return { status: response.status, body };
        },
      ),
    ),
  );
  const okCount = responses.filter((entry) => entry.status === 200).length;
  const limited = responses.filter((entry) => entry.status === 429);
  const { count } = await admin
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', coder.userId);
  expect(
    okCount === CODING_WEEKLY_LIMIT &&
      limited.length === attempts - CODING_WEEKLY_LIMIT &&
      limited.every((entry) => entry.body.includes('"window":"week"')) &&
      count === CODING_WEEKLY_LIMIT,
    'E2b exactly CODING_WEEKLY_LIMIT coding requests reserved, rest 429 window:week',
    `ok=${okCount} limited=${limited.length} rows=${count} limit=${CODING_WEEKLY_LIMIT}`,
  );
});

await check('E3 malformed chat bodies', async () => {
  const invalid = await appFetch(attacker, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'this is not json',
  });
  const nullBody = await appFetch(attacker, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'null',
  });
  const empty = await appFetch(attacker, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: attackerConversation.id, messages: [] }),
  });
  const wrongMethod = await appFetch(attacker, '/api/chat');
  expect(
    empty.status === 400 &&
      wrongMethod.status === 405 &&
      invalid.status === 400 &&
      nullBody.status === 400,
    'E3 malformed bodies → 400, GET → 405',
    `empty=${empty.status} get=${wrongMethod.status} invalid=${invalid.status} null=${nullBody.status}`,
  );
});

await check('E4 oversized chat body', async () => {
  const huge = 'x'.repeat(12 * 1024 * 1024);
  const response = await appFetch(attacker, '/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: attackerConversation.id, messages: [userMessage(huge)] }),
  });
  await response.text().catch(() => {});
  expect(
    response.status === 400,
    'E4 oversized message rejected with 400',
    `status=${response.status}`,
  );
});

await check('E5 usage_events retained (quota cannot be reset via deletion)', async () => {
  const before = await admin
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', attacker.userId);
  await rest(attacker, `usage_events?user_id=eq.${attacker.userId}`, { method: 'DELETE' });
  const after = await admin
    .schema('chat')
    .from('usage_events')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', attacker.userId);
  expect(
    (before.count ?? 0) > 0 && after.count === before.count,
    'E5 owner cannot delete usage rows (billing integrity)',
    `before=${before.count} after=${after.count}`,
  );
});

await check('E6 security headers present', async () => {
  const response = await appFetch(null, '/sign-in');
  const nosniff = response.headers.get('x-content-type-options');
  const frame = response.headers.get('x-frame-options');
  const referrer = response.headers.get('referrer-policy');
  expect(
    nosniff === 'nosniff' &&
      frame === 'SAMEORIGIN' &&
      referrer === 'strict-origin-when-cross-origin',
    'E6 nosniff / X-Frame-Options / Referrer-Policy set',
    `nosniff=${nosniff} frame=${frame} referrer=${referrer}`,
  );
});

await check('E7 account deletion cascades chat data, keeps canonical account', async () => {
  const doomed = await signUp(`doomed-${randomUUID().slice(0, 8)}@mindlarp.local`);
  const conversation = await createConversation(doomed);
  const response = await sendChat(doomed, conversation.id, userMessage('before deletion'));
  await response.text().catch(() => {});
  const { error } = await admin.auth.admin.deleteUser(doomed.userId);
  if (error) throw new Error(`admin deleteUser: ${error.message}`);
  const conv = await admin
    .schema('chat')
    .from('conversations')
    .select('id')
    .eq('id', conversation.id);
  const msgs = await admin
    .schema('chat')
    .from('messages')
    .select('id')
    .eq('conversation_id', conversation.id);
  const usage = await admin
    .schema('chat')
    .from('usage_events')
    .select('id')
    .eq('user_id', doomed.userId);
  const link = await admin
    .from('sso_identity_links')
    .select('auth_user_id')
    .eq('auth_user_id', doomed.userId);
  const canonical = await admin
    .schema('mindlarp')
    .from('users')
    .select('id')
    .eq('id', doomed.canonicalId);
  const rows = (result) => result.data ?? [];
  expect(
    rows(conv).length === 0 &&
      rows(msgs).length === 0 &&
      rows(usage).length === 0 &&
      rows(link).length === 0 &&
      rows(canonical).length === 1,
    'E7 auth deletion cascades chat rows + link; canonical billing account kept',
    `conv=${rows(conv).length} msgs=${rows(msgs).length} usage=${rows(usage).length} link=${rows(link).length} canonical=${rows(canonical).length}`,
  );
});

// --- summary ------------------------------------------------------------------
const fails = results.filter((result) => result.status === 'FAIL');
const findings = results.filter((result) => result.status === 'FINDING');
console.log(
  `\n${results.length} checks: ${results.length - fails.length - findings.length} PASS, ${fails.length} FAIL, ${findings.length} FINDING`,
);
if (fails.length) {
  console.log('\nBroken defenses:');
  for (const result of fails) console.log(`  ✗ ${result.name} — ${result.detail}`);
}
if (findings.length) {
  console.log('\nFindings to fix:');
  for (const result of findings) console.log(`  ⚠ ${result.name} — ${result.detail}`);
}
process.exit(fails.length ? 1 : 0);
