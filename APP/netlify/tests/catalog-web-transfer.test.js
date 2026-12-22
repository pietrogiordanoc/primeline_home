import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createCatalogWebTransferHandler, verifyTransferCredential } from '../functions/catalog-web-transfer.js';
import { cleanupTransferClaims } from '../functions/catalog-web-transfer-cleanup.js';
import { createCatalogSessionHandler } from '../functions/catalog-session.js';
import { createCatalogStaffDownloadHandler } from '../functions/catalog-staff-download.js';
import { createCatalogStaffShareHandler } from '../functions/catalog-staff-share.js';
import {
  GUEST_DEVICE_COOKIE, GUEST_SESSION_COOKIE, getEmployeeCatalogSession, hashDeviceId, validateGuestSession
} from '../shared/catalog-guest-access.js';
import { verifyTransferredStaffSession, verifyWebStaff } from '../shared/catalog-web-staff.js';
import { WEB_CUSTOMER_COOKIE, validateWebCustomerSession, verifyWebCustomer } from '../shared/catalog-web-customer.js';
import { createWebCustomerSessionHandler } from '../functions/catalog-web-customer-session.js';

const secret = 'a-test-secret-at-least-32-bytes-long';
const now = Date.UTC(2026, 10, 25);
const authUserId = 'c0a80123-4567-4abc-8def-0123456789ab';
const deviceId = 'c0a80123-4567-4abc-8def-0123456789ac';
const email = 'buyer@example.com';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (claims, key = secret) => {
  const head = encode({ alg: 'HS256', typ: 'JWT' });
  const body = encode(claims);
  return `${head}.${body}.${createHmac('sha256', key).update(`${head}.${body}`).digest('base64url')}`;
};
const makeClaims = (overrides = {}) => ({
  iss: 'https://catalog.primelinedist.com',
  aud: 'https://primelinedist.com/.netlify/functions/catalog-web-transfer',
  source: 'web_catalog_mode',
  sub: authUserId,
  email,
  userType: 'customer',
  customerId: 'customer-id',
  iat: now / 1000,
  exp: now / 1000 + 120,
  jti: randomUUID(),
  ...overrides
});
const event = (credential, cookie = '') => ({
  httpMethod: 'POST',
  body: JSON.stringify({ credential }),
  headers: { host: 'primelinedist.com', origin: 'https://primelinedist.com', cookie }
});
const store = () => {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? structuredClone(data.get(key)) : null; },
    async getWithMetadata(key) {
      return data.has(key) ? { data: structuredClone(data.get(key)), etag: JSON.stringify(data.get(key)) } : null;
    },
    async setJSON(key, value, options = {}) {
      if (options.onlyIfNew && data.has(key)) return { modified: false };
      if (options.onlyIfMatch && (!data.has(key) || JSON.stringify(data.get(key)) !== options.onlyIfMatch)) return { modified: false };
      data.set(key, structuredClone(value));
      return { modified: true };
    },
    async delete(key) { data.delete(key); },
    async *list({ prefix = '' } = {}) {
      yield { blobs: [...data.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) };
    }
  };
};
const fixture = () => {
  const claims = store();
  const grants = store();
  const sessions = store();
  const employees = store();
  const grant = {
    id: 'grant-1', email, status: 'active', expiresAt: now + 3600000,
    deviceHashes: ['legacy-device-1', 'legacy-device-2', 'legacy-device-3']
  };
  grants.data.set('grant:grant-1', grant);
  return {
    claims, grants, sessions, employees, grant,
    deps: {
      now: () => now,
      getSigningSecret: () => secret,
      getClaimStore: async () => claims,
      getGrantStore: async () => grants,
      getGuestSessionStore: async () => sessions,
      getEmployeeStore: async () => employees,
      getEmployeeSession: async () => null,
      verifyStaff: async () => true,
      recordMode: async () => {},
      verifyCustomer: async () => ({ expiresAt: null })
    }
  };
};
const deviceCookie = `${GUEST_DEVICE_COOKIE}=${deviceId}`;
const parse = response => JSON.parse(response.body);

test('approved Web customer opens magazine independently of any Home invitation', async () => {
  for (const state of ['missing', 'active', 'expired', 'revoked', 'pending', 'foreign']) {
    const f = fixture();
    f.grants.data.clear();
    const id = randomUUID();
    const grant = { ...f.grant, id };
    if (state === 'expired') grant.expiresAt = now - 1;
    if (state === 'revoked') grant.revokedAt = now - 1;
    if (state === 'pending') grant.status = 'pending';
    if (state === 'foreign') grant.email = 'other@example.com';
    if (state !== 'missing') await f.grants.setJSON('grant:' + id, grant);
    const before = structuredClone(f.grants.data);
    const handler = createCatalogWebTransferHandler({
      ...f.deps, verifyCustomer: async identity => {
        assert.deepEqual(identity, { email, authUserId, customerId: 'customer-id' });
        return { expiresAt: null };
      },
      getGrantStore: async () => { throw new Error('Registered access must not read grants'); }
    });
    const ticket = sign(makeClaims());
    const response = await handler(event(ticket, deviceCookie));
    assert.equal(response.statusCode, 200, state);
    assert.equal(parse(response).resource, 'catalog-web-customer');
    const cookies = response.multiValueHeaders['Set-Cookie'];
    assert.equal(cookies.length, 1);
    assert.match(cookies[0], /HttpOnly; Secure; SameSite=Strict/);
    const cookie = cookies[0].split(';')[0];
    assert.ok(cookie.startsWith(WEB_CUSTOMER_COOKIE + '='));
    const req = { httpMethod: 'GET', headers: { cookie } };
    assert.equal((await createWebCustomerSessionHandler(f.deps)(req)).statusCode, 200);
    assert.equal(await validateGuestSession(req, f.deps), null);
    assert.equal(await getEmployeeCatalogSession(req, f.deps.getEmployeeStore, now), null);
    assert.deepEqual(f.grants.data, before);
    assert.equal(f.sessions.data.size, 0);
    assert.equal(f.employees.data.size, 0);
    assert.equal((await handler(event(ticket))).statusCode, 409);
  }
});

test('Web customer transfer requires live approval and fails closed if unavailable or expired', async () => {
  const f = fixture();
  for (const [verifyCustomer, status] of [
    [async () => false, 403],
    [async () => { throw new Error('offline'); }, 503]
  ]) {
    const response = await createCatalogWebTransferHandler({ ...f.deps, verifyCustomer })(event(sign(makeClaims())));
    assert.equal(response.statusCode, status);
    assert.equal(response.multiValueHeaders, undefined);
  }
  let time = now;
  const response = await createCatalogWebTransferHandler({
    ...f.deps, now: () => time, verifyCustomer: async () => { time += 120000; return { expiresAt: null }; }
  })(event(sign(makeClaims())));
  assert.equal(response.statusCode, 401);
  assert.equal(response.multiValueHeaders, undefined);
});

test('registered customer session rejects tampering, expiry and account deactivation', async () => {
  const f = fixture();
  const response = await createCatalogWebTransferHandler(f.deps)(event(sign(makeClaims())));
  const cookie = response.multiValueHeaders['Set-Cookie'][0].split(';')[0];
  const req = { httpMethod: 'GET', headers: { cookie } };
  assert.ok(await validateWebCustomerSession(req, f.deps));
  assert.equal(await validateWebCustomerSession({ headers: { cookie: cookie + 'a' } }, f.deps), null);
  assert.equal(await validateWebCustomerSession(req, { ...f.deps, now: () => now + 3600000 }), null);
  assert.equal((await createWebCustomerSessionHandler({ ...f.deps, verifyCustomer: async () => false })(req)).statusCode, 401);
  assert.equal((await createWebCustomerSessionHandler({ ...f.deps, verifyCustomer: async () => { throw Error('offline'); } })(req)).statusCode, 503);
  assert.equal((await createWebCustomerSessionHandler(f.deps)({ httpMethod: 'GET', headers: {} })).statusCode, 401);
});

test('Web customer verification binds auth identity, account ID and live approval', async () => {
  const oldUrl = process.env.WEB_CATALOG_SUPABASE_URL;
  const oldKey = process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
  process.env.WEB_CATALOG_SUPABASE_URL = 'https://example.invalid';
  process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  try {
    const identity = { email, authUserId, customerId: 'customer-id' };
    let user = { id: authUserId, email };
    let customer = { id: 'customer-id', auth_user_id: authUserId, email, status: 'Approved', web_independently_approved: true };
    const create = () => ({
      auth: { admin: { getUserById: async () => ({ data: { user }, error: null }) } },
      from: table => {
        assert.equal(table, 'customers');
        return { select() { return this; }, eq() { return this; },
          async maybeSingle() { return { data: customer, error: null }; } };
      }
    });
    assert.deepEqual(await verifyWebCustomer(identity, create), { expiresAt: null });
    for (const status of ['Pending', 'Inactive', 'Rejected']) {
      customer.status = status;
      assert.equal(await verifyWebCustomer(identity, create), false);
    }
    customer.status = 'Active';
    assert.deepEqual(await verifyWebCustomer(identity, create), { expiresAt: null });
    customer.email = 'other@example.com';
    assert.equal(await verifyWebCustomer(identity, create), false);
    customer.email = email;
    user = { ...user, banned_until: '2099-01-01' };
    assert.equal(await verifyWebCustomer(identity, create), false);
    user = null;
    assert.equal(await verifyWebCustomer(identity, create), false);
  } finally {
    if (oldUrl === undefined) delete process.env.WEB_CATALOG_SUPABASE_URL;
    else process.env.WEB_CATALOG_SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
    else process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});

test('signed exact grant creates an isolated session without a prior PDF cookie', async () => {
  const f = fixture();
  const selectedId = randomUUID();
  const otherId = randomUUID();
  const selected = { ...f.grant, id: selectedId, sharedBy: 'chosen@primelinedist.com', expiresAt: now + 600000 };
  const other = { ...f.grant, id: otherId, sharedBy: 'other@primelinedist.com' };
  await f.grants.setJSON(`grant:${selectedId}`, selected);
  await f.grants.setJSON(`grant:${otherId}`, other);
  const handler = createCatalogWebTransferHandler(f.deps);
  const ticket = sign(makeClaims({ pdfGrantId: selectedId }));
  const response = await handler(event(ticket));
  assert.equal(response.statusCode, 200);
  assert.equal(parse(response).resource, 'catalog-guest');
  const cookies = response.multiValueHeaders['Set-Cookie'];
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(value => /HttpOnly; Secure; SameSite=Strict/.test(value)));
  const sessionId = cookies[0].split(';')[0].split('=')[1];
  const session = await f.sessions.get(`session:${sessionId}`);
  assert.equal(session.grantId, selectedId);
  assert.equal(session.email, email);
  assert.equal(session.expiresAt, selected.expiresAt);
  assert.deepEqual(await f.grants.get(`grant:${selectedId}`), selected);
  assert.deepEqual(await f.grants.get(`grant:${otherId}`), other);
  assert.equal((await handler(event(ticket))).statusCode, 409);

  const browserCookie = cookies.map(value => value.split(';')[0]).join('; ');
  const validated = await validateGuestSession({ headers: { cookie: browserCookie } }, f.deps);
  assert.equal(validated.grant.id, selectedId);
  assert.equal(validated.grant.sharedBy, 'chosen@primelinedist.com');
  const existing = await handler(event(sign(makeClaims({ pdfGrantId: selectedId })), browserCookie));
  assert.equal(existing.statusCode, 200);
  assert.equal(existing.multiValueHeaders, undefined);
  assert.equal(f.sessions.data.size, 1);
});

test('exact grant accepts unlimited fresh browsers and atomically rejects ticket replay', async () => {
  const f = fixture();
  const id = randomUUID();
  const grant = { ...f.grant, id };
  await f.grants.setJSON(`grant:${id}`, grant);
  const handler = createCatalogWebTransferHandler(f.deps);
  for (let i = 0; i < 5; i++) {
    const response = await handler(event(sign(makeClaims({ pdfGrantId: id }))));
    assert.equal(response.statusCode, 200);
  }
  const ticket = sign(makeClaims({ pdfGrantId: id }));
  const results = await Promise.all(Array.from({ length: 10 }, () => handler(event(ticket))));
  assert.equal(results.filter(result => result.statusCode === 200).length, 1);
  assert.equal(results.filter(result => result.statusCode === 409).length, 9);
  assert.equal(f.sessions.data.size, 6);
  assert.deepEqual(await f.grants.get(`grant:${id}`), grant);
});

test('exact grant transfer rejects missing, mismatched and inactive grants', async () => {
  for (const change of ['missing', 'other-email', 'wrong-id', 'revoked', 'deleted', 'expired', 'pending']) {
    const f = fixture();
    const id = randomUUID();
    const grant = { ...f.grant, id };
    if (change === 'other-email') grant.email = 'other@example.com';
    if (change === 'wrong-id') grant.id = randomUUID();
    if (change === 'revoked') grant.revokedAt = now - 1;
    if (change === 'deleted') grant.status = 'deleted';
    if (change === 'expired') grant.expiresAt = now - 1;
    if (change === 'pending') grant.status = 'pending';
    if (change !== 'missing') await f.grants.setJSON(`grant:${id}`, grant);
    const response = await createCatalogWebTransferHandler(f.deps)(event(sign(makeClaims({ pdfGrantId: id }))));
    assert.equal(response.statusCode, 403, change);
    assert.equal(parse(response).code, 'invitation_required', change);
    assert.equal(f.sessions.data.size, 0, change);
  }
  assert.equal(verifyTransferCredential(sign(makeClaims({ pdfGrantId: 'not-a-uuid' })), secret, now / 1000), null);
});

test('exact grant transfer never silently switches a valid existing customer or grant', async () => {
  for (const differentCustomer of [false, true]) {
    const f = fixture();
    const selectedId = randomUUID();
    const otherId = randomUUID();
    await f.grants.setJSON(`grant:${selectedId}`, { ...f.grant, id: selectedId });
    const previousEmail = differentCustomer ? 'other@example.com' : email;
    await f.grants.setJSON(`grant:${otherId}`, { ...f.grant, id: otherId, email: previousEmail });
    const sessionId = randomUUID();
    await f.sessions.setJSON(`session:${sessionId}`, {
      resource: 'catalog-guest', email: previousEmail, grantId: otherId,
      deviceHash: hashDeviceId(deviceId), expiresAt: now + 60000
    });
    const response = await createCatalogWebTransferHandler(f.deps)(
      event(sign(makeClaims({ pdfGrantId: selectedId })), `${deviceCookie}; ${GUEST_SESSION_COOKIE}=${sessionId}`)
    );
    assert.equal(response.statusCode, 403);
    assert.equal(parse(response).code, 'session_conflict');
    assert.equal(response.multiValueHeaders, undefined);
    assert.equal(f.sessions.data.size, 1);
  }
});

test('revocation, deletion or reset racing a transfer cannot issue an authorized session', async () => {
  for (const change of ['revoked', 'deleted', 'reset']) {
    const f = fixture();
    const id = randomUUID();
    const grant = { ...f.grant, id };
    await f.grants.setJSON(`grant:${id}`, grant);
    const original = f.grants.setJSON;
    let release;
    let enter;
    const gate = new Promise(resolve => { release = resolve; });
    const waiting = new Promise(resolve => { enter = resolve; });
    let blocked = false;
    f.grants.setJSON = async (key, value, options) => {
      if (!blocked && options?.onlyIfMatch) {
        blocked = true;
        enter();
        await gate;
      }
      return original(key, value, options);
    };
    const transfer = createCatalogWebTransferHandler(f.deps)(event(sign(makeClaims({ pdfGrantId: id }))));
    await waiting;
    const updated = change === 'revoked' ? { ...grant, revokedAt: now }
      : change === 'deleted' ? { ...grant, status: 'deleted' } : { ...grant, deviceVersion: 1 };
    await original(`grant:${id}`, updated);
    release();
    const response = await transfer;
    assert.equal(response.statusCode, 403, change);
    assert.equal(response.multiValueHeaders, undefined, change);
    assert.deepEqual(await f.grants.get(`grant:${id}`), updated);
  }
});

test('exact grant transfer fails closed if the ticket expires during session creation', async () => {
  const f = fixture();
  const id = randomUUID();
  await f.grants.setJSON(`grant:${id}`, { ...f.grant, id });
  let time = now;
  const original = f.sessions.setJSON;
  f.sessions.setJSON = async (...args) => {
    const result = await original(...args);
    time += 120000;
    return result;
  };
  const response = await createCatalogWebTransferHandler({ ...f.deps, now: () => time })(
    event(sign(makeClaims({ pdfGrantId: id })))
  );
  assert.equal(response.statusCode, 401);
  assert.equal(response.multiValueHeaders, undefined);
});

test('registered mode does not overwrite an existing guest session and rejects replay concurrently', async () => {
  const f = fixture();
  const sessionId = randomUUID();
  await f.sessions.setJSON('session:' + sessionId, {
    resource: 'catalog-guest', email: 'other@example.com', grantId: f.grant.id,
    deviceHash: hashDeviceId(deviceId), expiresAt: now + 60000
  });
  const before = structuredClone(f.sessions.data);
  const request = event(sign(makeClaims()), deviceCookie + '; ' + GUEST_SESSION_COOKIE + '=' + sessionId);
  const responses = await Promise.all(Array.from({ length: 20 }, () => createCatalogWebTransferHandler(f.deps)(request)));
  assert.equal(responses.filter(response => response.statusCode === 200).length, 1);
  assert.equal(responses.filter(response => response.statusCode === 409).length, 19);
  assert.ok(responses.find(response => response.statusCode === 200).multiValueHeaders['Set-Cookie'][0].startsWith(WEB_CUSTOMER_COOKIE + '='));
  assert.deepEqual(f.sessions.data, before);
});

test('rejects invalid signatures, expired or malformed claims, and unavailable signing', async () => {
  const f = fixture();
  for (const token of [
    sign(makeClaims(), 'wrong-secret'),
    sign(makeClaims({ exp: now / 1000 })),
    sign(makeClaims({ exp: now / 1000 + 121 })),
    sign(makeClaims({ aud: 'https://other.example' })),
    sign(makeClaims({ source: 'pdf_catalog_share' })),
    sign(makeClaims({ jti: 'not-a-uuid' }))
  ]) {
    assert.equal((await createCatalogWebTransferHandler(f.deps)(event(token, deviceCookie))).statusCode, 401);
  }
  assert.equal(f.claims.data.size, 0);
  assert.equal((await createCatalogWebTransferHandler({ ...f.deps, getSigningSecret: () => '' })(
    event(sign(makeClaims()), deviceCookie)
  )).statusCode, 503);
});

test('staff transfer validates identity and creates a tagged HttpOnly session', async () => {
  const f = fixture();
  const staffClaims = makeClaims({
    email: 'staff@primelinedist.com', userType: 'staff', staffId: 'staff-id', staffRole: 'SuperAdmin'
  });
  delete staffClaims.customerId;
  let identity;
  const response = await createCatalogWebTransferHandler({
    ...f.deps, verifyStaff: async value => { identity = value; return true; }
  })(event(sign(staffClaims)));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(identity, { email: staffClaims.email, authUserId, staffId: 'staff-id' });
  const cookie = response.multiValueHeaders['Set-Cookie'][0];
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const id = cookie.split('=')[1].split(';')[0];
  const saved = await f.employees.get(`session:${id}`);
  assert.equal(saved.source, 'web_catalog_mode');
  assert.equal(saved.staffId, 'staff-id');
  assert.equal(saved.authUserId, authUserId);
  assert.equal(saved.staffRole, undefined);

  const denied = await createCatalogWebTransferHandler({ ...f.deps, verifyStaff: async () => false })(
    event(sign({ ...staffClaims, jti: randomUUID() }))
  );
  assert.equal(denied.statusCode, 403);
  assert.equal(f.employees.data.size, 1);
});

test('Supabase verification binds live auth identity, employee record and active status', async () => {
  const oldUrl = process.env.WEB_CATALOG_SUPABASE_URL;
  const oldKey = process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
  process.env.WEB_CATALOG_SUPABASE_URL = 'https://example.invalid';
  process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  try {
    const identity = { email: 'staff@primelinedist.com', authUserId, staffId: 'staff-id' };
    let user = { id: authUserId, email: identity.email };
    let staff = { id: 'staff-id', auth_user_id: authUserId, email: identity.email, status: 'Active' };
    const create = () => ({
      auth: { admin: { getUserById: async () => ({ data: { user }, error: null }) } },
      from: () => ({
        select() { return this; },
        eq(field, value) { assert.equal(staff[field], value); return this; },
        async maybeSingle() { return { data: staff, error: null }; }
      })
    });
    assert.equal(await verifyWebStaff(identity, create), true);
    staff.status = 'Inactive';
    assert.equal(await verifyWebStaff(identity, create), false);
    staff.status = 'Active';
    user = { ...user, email: 'other@primelinedist.com' };
    assert.equal(await verifyWebStaff(identity, create), false);
    user = null;
    assert.equal(await verifyWebStaff(identity, create), false);
  } finally {
    if (oldUrl === undefined) delete process.env.WEB_CATALOG_SUPABASE_URL;
    else process.env.WEB_CATALOG_SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
    else process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});

test('transferred staff sessions revalidate in viewer, download and sharing; OTP sessions remain unchanged', async () => {
  const f = fixture();
  const id = randomUUID();
  const session = {
    email: 'staff@primelinedist.com', resource: 'catalog-pdf', source: 'web_catalog_mode',
    authUserId, staffId: 'staff-id', expiresAt: now + 60000
  };
  await f.employees.setJSON(`session:${id}`, session);
  const request = { httpMethod: 'GET', headers: { cookie: `access_session=${id}` } };
  let active = true;
  const verify = value => verifyTransferredStaffSession(value, async () => active);
  const viewer = createCatalogSessionHandler({
    getAccessStore: async () => f.employees, now: () => now, verifyTransferredStaffSession: verify
  });
  const getEmployeeSession = e => getEmployeeCatalogSession(e, async () => f.employees, now, verify);
  const download = createCatalogStaffDownloadHandler({ getEmployeeSession });
  const share = createCatalogStaffShareHandler({ getEmployeeSession, getEmployeeProfile: async () => ({ email: session.email }) });
  assert.equal((await viewer(request)).statusCode, 200);
  assert.equal((await download(request)).statusCode, 302);
  assert.equal((await share(request)).statusCode, 200);
  active = false;
  assert.equal((await viewer(request)).statusCode, 401);
  assert.equal((await download(request)).statusCode, 401);
  assert.equal((await share(request)).statusCode, 401);
  await f.employees.setJSON(`session:${id}`, { ...session, source: undefined });
  assert.equal((await viewer(request)).statusCode, 200);
  assert.equal((await download(request)).statusCode, 302);
});

test('cleanup retains claims until safely past expiration', async () => {
  const claims = store();
  await claims.setJSON('claim:old', { expiresAt: now - 120001 });
  await claims.setJSON('claim:recent', { expiresAt: now - 119999 });
  await claims.setJSON('claim:future', { expiresAt: now + 120000 });
  await cleanupTransferClaims(claims, now);
  assert.equal(await claims.get('claim:old'), null);
  assert.ok(await claims.get('claim:recent'));
  assert.ok(await claims.get('claim:future'));
});

test('Netlify SDK conditional create rejects conflicts and server errors', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const { getStore } = await import('@netlify/blobs');
    for (const status of [200, 409, 412, 403, 503]) {
      let conditionalHeader;
      const actual = getStore({
        name: 'transfer-test', siteID: 'test', token: 'test',
        edgeURL: 'https://example.invalid',
        fetch: async (_url, options) => {
          conditionalHeader = options.headers['if-none-match'];
          return new Response(null, { status, headers: { etag: '"test"' } });
        }
      });
      if (status >= 400 && status !== 409 && status !== 412) {
        await assert.rejects(actual.setJSON('claim:test', {}, { onlyIfNew: true }));
      } else {
        const result = await actual.setJSON('claim:test', {}, { onlyIfNew: true });
        assert.equal(result.modified, status === 200);
      }
      assert.equal(conditionalHeader, '*');
    }
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('exact grant transfer is denied if guest session validation outlasts the credential', async () => {
  const f = fixture();
  let time = now;
  const response = await createCatalogWebTransferHandler({
    ...f.deps,
    now: () => time,
    validateGuestSession: async () => {
      time += 120000;
      return { session: { deviceHash: hashDeviceId(deviceId) }, grant: f.grant };
    }
  })(event(sign(makeClaims({ pdfGrantId: randomUUID() })), deviceCookie));
  assert.equal(response.statusCode, 401);
  assert.equal(response.multiValueHeaders, undefined);
});

test('fragment is removed before the exchange and is never placed in the request URL', async () => {
  const html = readFileSync(new URL('../../catalog-pdf/index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const calls = [];
  const context = {
    URLSearchParams, Promise,
    location: { hash: '#web_transfer=abc.def.ghi', pathname: '/catalog-pdf/', search: '' },
    history: { replaceState: (...args) => calls.push(['replace', ...args]) },
    fetch: async (url, options) => {
      calls.push(['fetch', url, JSON.parse(options.body)]);
      return { ok: true, status: 200, json: async () => ({ resource: 'catalog-guest' }) };
    },
    window: {}
  };
  runInNewContext(script, context);
  assert.equal(calls[0][0], 'replace');
  assert.equal(calls[0][3], '/catalog-pdf/');
  assert.equal(calls[1][1], '/.netlify/functions/catalog-web-transfer');
  assert.equal(calls[1][2].credential, 'abc.def.ghi');
  assert.equal((await context.window.catalogWebTransfer).data.resource, 'catalog-guest');
});

test('registered magazine viewer uses only its own session and returns directly to Web Catalog', async () => {
  for (const status of [200, 401, 503]) {
    const elements = new Map(), requests = [], redirects = [];
    const element = selector => {
      if (!elements.has(selector)) elements.set(selector, {
        hidden: true, listeners: {}, src: '', classList: { toggle() {} },
        addEventListener(type, handler) { this.listeners[type] = handler; },
        querySelector() { return { textContent: '' }; }
      });
      return elements.get(selector);
    };
    const context = {
      document: { querySelector: element },
      location: { hash: '', pathname: '/catalog-pdf/guest/', search: '?view=web-customer' },
      window: { location: { assign: url => redirects.push(url) } },
      history: { replaceState() {} }, URLSearchParams, setTimeout: () => 1, clearTimeout() {},
      fetch: async url => {
        requests.push(url);
        return { status, ok: status === 200, json: async () => ({ authenticated: true, resource: 'catalog-web-customer' }) };
      }
    };
    const source = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8')
      .replace('initialize();', 'globalThis.initialization = initialize();');
    runInNewContext(source, context);
    await context.initialization;
    assert.deepEqual(requests, ['/.netlify/functions/catalog-web-customer-session']);
    assert.equal(element('#guestRenewPanel').hidden, true);
    assert.equal(element('#catalogMode').hidden, false);
    assert.equal(Boolean(element('#guestPdfFrame').src), status === 200);
    await element('#guestWebTransfer').listeners.click();
    assert.deepEqual(redirects, ['https://catalog.primelinedist.com/?from=magazine']);
    assert.equal(requests.length, 1);
  }
});

test('PDF-origin Web approval requires an exact live linked grant and never upgrades the duration', async () => {
  const f = fixture();
  const id = randomUUID();
  const seller = 'seller@primelinedist.com';
  const identity = { email, authUserId, customerId: 'customer-id' };
  const oldUrl = process.env.WEB_CATALOG_SUPABASE_URL;
  const oldKey = process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
  process.env.WEB_CATALOG_SUPABASE_URL = 'https://example.invalid';
  process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = 'test-key';
  try {
    let customer = { id: identity.customerId, auth_user_id: authUserId, email, status: 'Approved', web_independently_approved: false };
    let links = [{ pdf_grant_id: id, customer_email: email, inviting_staff_email: seller }];
    let time = now;
    const grant = { id, email, sharedBy: seller, status: 'active', expiresAt: now + 60000 };
    const auth = { admin: { getUserById: async () => ({ data: { user: { id: authUserId, email } }, error: null }) } };
    const create = () => ({ auth, from: table => ({
      select() { return this; },
      eq(field,value) {
        if (table === 'customers') return this;
        assert.equal(field, 'customer_id'); assert.equal(value, identity.customerId);
        return Promise.resolve({ data: links, error: null });
      },
      async maybeSingle() { return { data: customer, error: null }; }
    }) });
    const deps = { ...f.deps, now: () => time };
    const verify = identity => verifyWebCustomer(identity, create, deps);
    assert.equal(await verify(identity), false); // no grant
    await f.grants.setJSON('grant:' + id, grant);
    assert.deepEqual(await verify(identity), { expiresAt: grant.expiresAt });
    const handler = createCatalogWebTransferHandler({ ...deps, verifyCustomer: verify });
    const response = await handler(event(sign(makeClaims())));
    assert.equal(response.statusCode, 200);
    const cookie = response.multiValueHeaders['Set-Cookie'][0];
    assert.match(cookie, /Max-Age=60;/);
    const req = { httpMethod: 'GET', headers: { cookie: cookie.split(';')[0] } };
    const viewer = createWebCustomerSessionHandler({ ...deps, verifyCustomer: verify });
    assert.equal(parse(await viewer(req)).expiresAt, grant.expiresAt);
    await f.grants.setJSON('grant:' + id, { ...grant, revokedAt: now });
    assert.equal((await viewer(req)).statusCode, 401);
    await f.grants.setJSON('grant:' + id, grant);
    time = now + 60000;
    assert.equal(await verify(identity), false);
    assert.equal((await viewer(req)).statusCode, 401);
    time = now;
    await f.grants.setJSON('grant:' + id, { ...grant, expiresAt: null });
    assert.deepEqual(await verify(identity), { expiresAt: null }); // authorized by a permanent PDF grant
    links[0].inviting_staff_email = 'other@primelinedist.com';
    assert.equal(await verify(identity), false);
    customer.web_independently_approved = null;
    assert.equal(await verify(identity), false);
    customer.web_independently_approved = true;
    assert.deepEqual(await verify(identity), { expiresAt: null });
  } finally {
    if (oldUrl === undefined) delete process.env.WEB_CATALOG_SUPABASE_URL;
    else process.env.WEB_CATALOG_SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
    else process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});

test('mode activity logs a claimed customer transfer, not viewer rendering or replay', async () => {
  const f = fixture();
  const logs = [];
  const handler = createCatalogWebTransferHandler({ ...f.deps,
    recordMode: async (claims, action) => logs.push({ id: claims.customerId, action })
  });
  const req = event(sign(makeClaims()));
  assert.equal((await handler(req)).statusCode, 200);
  assert.equal((await handler(req)).statusCode, 409);
  assert.equal((await handler(event('invalid'))).statusCode, 401);
  assert.deepEqual(logs, [{ id: 'customer-id', action: 'Catalog Mode: Web → Magazine | Authorized; viewer unconfirmed' }]);
});

test('known authorization rejection is logged and logging failure cannot block access', async () => {
  const f = fixture();
  const logs = [];
  const failure = createCatalogWebTransferHandler({ ...f.deps, verifyCustomer: async () => false,
    recordMode: async (_claims, action) => logs.push(action)
  });
  assert.equal((await failure(event(sign(makeClaims())))).statusCode, 403);
  assert.deepEqual(logs, ['Catalog Mode: Web → Magazine | Failed; transfer HTTP 403']);
  const working = createCatalogWebTransferHandler({ ...f.deps,
    recordMode: async () => { throw Error('unavailable'); }
  });
  assert.equal((await working(event(sign(makeClaims())))).statusCode, 200);
});
