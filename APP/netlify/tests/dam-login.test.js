import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccess, createAccessHandler } from '../shared/dam-access.js';
import { createDamLoginHandler } from '../shared/dam-login.js';
import { ADMIN_CHALLENGE_COOKIE, ADMIN_EMAIL } from '../shared/admin-auth.js';

class Store {
  constructor() { this.rows = new Map(); this.version = 0; }
  async get(key) { return structuredClone(this.rows.get(key)?.value ?? null); }
  async getWithMetadata(key) {
    const row = this.rows.get(key);
    return row ? { data: structuredClone(row.value), etag: row.etag } : null;
  }
  async setJSON(key, value, options = {}) {
    const old = this.rows.get(key);
    if ((options.onlyIfNew && old) || (options.onlyIfMatch && old?.etag !== options.onlyIfMatch)) return { modified: false };
    this.rows.set(key, { value: structuredClone(value), etag: String(++this.version) });
    return { modified: true };
  }
  async set(key, value) { return this.setJSON(key, value); }
  async delete(key) { this.rows.delete(key); }
  async list({ prefix = '' } = {}) {
    return { blobs: [...this.rows.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
  }
}

const request = (action, data = {}, cookie = '') => ({
  httpMethod: 'POST',
  headers: { host: 'primelinedist.com', origin: 'https://primelinedist.com', cookie },
  body: JSON.stringify({ action, ...data })
});
const cookie = (response, name) => response.multiValueHeaders['Set-Cookie']
  .find((value) => value.startsWith(`${name}=`)).split(';')[0];

test('unified visitor login uses visitor OTP without disturbing an existing Home challenge', async () => {
  const stores = Object.fromEntries(['grants', 'challenges', 'sessions', 'events', 'previews'].map((name) => [name, new Store()]));
  let code;
  const access = createAccess({ stores, sendCode: async (email, value) => { code = value; } });
  const visitor = createAccessHandler({ access, getAdminSession: async () => false });
  const grant = await access.actions['authorizations.save'](request('authorizations.save'), {
    email: 'visitor@example.com', scope: 'full', collections: [], canDelegate: false
  }, true);
  assert.equal(grant.statusCode, 200);
  const login = createDamLoginHandler({
    requestAdmin: async () => { throw new Error('Visitor login must not use admin authentication.'); },
    verifyAdmin: async () => { throw new Error('Visitor login must not use admin authentication.'); },
    visitor
  });
  const existing = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sent = await login(request('login.request', { email: 'visitor@example.com' }, `${ADMIN_CHALLENGE_COOKIE}=${existing}`));
  assert.equal(sent.statusCode, 202);
  assert.equal(cookie(sent, ADMIN_CHALLENGE_COOKIE), `${ADMIN_CHALLENGE_COOKIE}=${existing}`);
  const challenge = cookie(sent, '__Host-pl-dam-code');
  const wrong = await login(request('login.verify', { email: 'visitor@example.com', code: 'not-a-code' }, challenge));
  assert.equal(wrong.statusCode, 401);
  const verified = await login(request('login.verify', { email: 'visitor@example.com', code }, challenge));
  assert.equal(verified.statusCode, 200);
  assert.equal(JSON.parse(verified.body).role, 'visitor');
  const session = cookie(verified, '__Host-pl-dam-visitor');
  assert.equal(JSON.parse((await visitor(request('session', {}, session))).body).authenticated, true);
});

test('unified requests give the same response and cookie names for admin and unknown email', async () => {
  const stores = Object.fromEntries(['grants', 'challenges', 'sessions', 'events', 'previews'].map((name) => [name, new Store()]));
  const access = createAccess({ stores, sendCode: async () => { throw new Error('Unknown email must not receive a code.'); } });
  const visitor = createAccessHandler({ access, getAdminSession: async () => false });
  const login = createDamLoginHandler({
    requestAdmin: async () => ({
      statusCode: 202, headers: {}, body: JSON.stringify({ message: 'If this address is authorized, a verification code has been sent.' }),
      multiValueHeaders: { 'Set-Cookie': [`${ADMIN_CHALLENGE_COOKIE}=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Strict`] }
    }),
    verifyAdmin: async () => { throw new Error('Unexpected verification.'); },
    visitor
  });
  const admin = await login(request('login.request', { email: ADMIN_EMAIL }));
  const unknown = await login(request('login.request', { email: 'unknown@example.com' }));
  assert.equal(admin.statusCode, unknown.statusCode);
  assert.equal(admin.body, unknown.body);
  assert.deepEqual(admin.multiValueHeaders['Set-Cookie'].map((value) => value.split('=')[0]),
    unknown.multiValueHeaders['Set-Cookie'].map((value) => value.split('=')[0]));
  assert.equal((await login({ ...request('login.request', { email: ADMIN_EMAIL }), headers: { host: 'primelinedist.com', origin: 'https://attacker.example' } })).statusCode, 403);
});
