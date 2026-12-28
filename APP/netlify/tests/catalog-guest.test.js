import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  CATALOG_PUBLIC_URL,
  GUEST_DEVICE_COOKIE,
  GUEST_SESSION_LIFETIME_SECONDS,
  GUEST_INVITATION_LIFETIME_MS,
  acquireGuestCustomerLock,
  claimGuestToken,
  createGuestInvitationRecord,
  createGuestSession,
  getGrantExpiresAt,
  hashEmail,
  hashDeviceId,
  hashToken,
  recoverGuestCustomerLock,
  saveEmployeeProfile,
  sendGuestEmailWithResult,
  labelCatalogAdminCopy,
  sendCatalogInvitationEmail,
  sendCatalogShareNotification,
  updateGuestGrant
} from '../shared/catalog-guest-access.js';
import { issueSellerMagicToken, SELLER_MAGIC_LIFETIME_MS } from '../shared/catalog-seller-link.js';
import { ADMIN_EMAIL, ADMIN_SESSION_COOKIE, getAdminSession } from '../shared/admin-auth.js';
import { requestSellerCode, verifySellerCode, getSellerAdminSession, SELLER_SESSION_COOKIE, SELLER_CHALLENGE_COOKIE, SELLER_RESOURCE } from '../shared/catalog-seller-auth.js';
import { createCatalogGuestAdminHandler } from '../functions/catalog-guest-admin.js';
import { createCatalogGuestRedeemHandler } from '../functions/catalog-guest-redeem.js';
import { createCatalogGuestRequestLinkHandler } from '../functions/catalog-guest-request-link.js';
import { createCatalogGuestSessionHandler } from '../functions/catalog-guest-session.js';
import { createCatalogGuestPdfHandler } from '../functions/catalog-guest-pdf.js';
import { createCatalogGuestTransferHandler } from '../functions/catalog-guest-transfer.js';
import { createCatalogStaffDownloadHandler } from '../functions/catalog-staff-download.js';
import { createCatalogStaffShareHandler } from '../functions/catalog-staff-share.js';
import { createGuestVerification } from '../shared/catalog-guest-verification.js';
import { createGuestEntryHandler } from '../functions/catalog-guest-entry.js';
import { notifyExpiredGuestInvitations } from '../functions/catalog-guest-expiration-notifications.js';

const createStore = () => {
  const data = new Map();
  const etag = (key) => createHash('sha256').update(data.get(key)).digest('hex');
  return {
    data,
    async get(key, options = {}) {
      if (!data.has(key)) return null;
      const value = data.get(key);
      return options.type === 'json' ? JSON.parse(value) : value;
    },
    async set(key, value) {
      data.set(key, String(value));
    },
    async getWithMetadata(key) {
      return data.has(key) ? { data: JSON.parse(data.get(key)), etag: etag(key) } : null;
    },
    async setJSON(key, value, options = {}) {
      if (options.onlyIfNew && data.has(key)) return { modified: false };
      if (options.onlyIfMatch && (!data.has(key) || etag(key) !== options.onlyIfMatch)) return { modified: false };
      data.set(key, JSON.stringify(value));
      return { modified: true, etag: etag(key) };
    },
    async delete(key) {
      data.delete(key);
    },
    async list({ prefix = '' } = {}) {
      return { blobs: [...data.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
    }
  };
};

const makeEvent = (method, body, cookie = '') => ({
  httpMethod: method,
  body: body === undefined ? undefined : JSON.stringify(body),
  headers: {
    host: 'primelinedist.com',
    origin: 'https://primelinedist.com',
    'x-forwarded-proto': 'https',
    ...((cookie || (body?.purpose ? `${GUEST_DEVICE_COOKIE}=11111111-1111-4111-8111-111111111119` : ''))
      ? { cookie: cookie || `${GUEST_DEVICE_COOKIE}=11111111-1111-4111-8111-111111111119` } : {})
  }
});

const responseBody = (response) => JSON.parse(response.body);
const sellerEvent = (method, body, query = {}) => ({
  ...makeEvent(method, body), queryStringParameters: { ...query, scope: 'mine' }
});
const sellerSession = email => async () => ({ session: { email, resource: SELLER_RESOURCE } });

const resetPayload = (grantId, sendLink = false, operationId = randomUUID()) =>
  ({ action: 'reset-devices', grantId, confirmed: true, operationId, sendLink });
const emailToken = (email, key) => {
  const token = email.text.match(new RegExp(`#${key}=([A-Za-z0-9_-]{43})`))?.[1];
  assert.ok(token, `Expected a ${key} token in the mocked email`);
  return token;
};

const fixture = (start = Date.UTC(2026, 0, 31, 13, 15)) => {
  let timestamp = start;
  const stores = {
    invitations: createStore(),
    grants: createStore(),
    sessions: createStore(),
    verifications: createStore(),
    claims: createStore(),
    admin: createStore(),
    profiles: createStore(),
    index: createStore(),
    expirations: createStore()
  };
  const emails = [];
  const notifications = [];
  const dependencies = {
    getInvitationStore: async () => stores.invitations,
    getGrantStore: async () => stores.grants,
    getGuestSessionStore: async () => stores.sessions,
    getVerificationStore: async () => stores.verifications,
    getClaimStore: async () => stores.claims,
    getAdminRateStore: async () => stores.admin,
    getSellerAuthStore: async () => stores.admin,
    getEmployeeProfileStore: async () => stores.profiles,
    getGuestAdminIndexStore: async () => stores.index,
    getExpirationNotificationStore: async () => stores.expirations,
    getEmployeeSession: async () => ({
      email: 'sales@primelinedist.com',
      resource: 'catalog-pdf',
      expiresAt: timestamp + 60_000
    }),
    claimToken: (hash) => claimGuestToken(hash, async () => stores.claims),
    sendEmail: async (message) => {
      emails.push(message);
      return true;
    },
    sendInvitation: async (invitation, token) => {
      emails.push({
        to: invitation.customerEmail,
        subject: 'Prime Line | Your Catalog Invitation',
        text: `Invitation: https://primelinedist.com/catalog-pdf/guest/#invite=${token}`,
        invitation
      });
      return true;
    },
    sendAccessCopyEmail: async (message) => { notifications.push(message); return true; },
    sendNotification: async (invitation, to) => {
      notifications.push({ invitation, to });
      return true;
    },
    getPublicBaseUrl: () => 'https://primelinedist.com',
    rateLimit: async () => true,
    now: () => timestamp
  };
  return {
    stores,
    emails,
    notifications,
    claims: stores.claims,
    dependencies,
    setNow(value) { timestamp = value; },
    get now() { return timestamp; }
  };
};

const inviteCustomer = async (
  fixtureState,
  duration = '7-days',
  email = 'buyer@example.com',
  fullName = 'Taylor Morgan'
) => {
  const handler = createCatalogStaffShareHandler(fixtureState.dependencies);
  const response = await handler(makeEvent('POST', {
    staffFullName: fullName,
    customerEmail: email,
    duration
  }));
  assert.equal(response.statusCode, 200);
  return emailToken(fixtureState.emails.at(-1), 'invite');
};

const createLegacyInvitation = async (state, duration, email, salesperson, name) => {
  const created = createGuestInvitationRecord({
    customerEmail: email, duration, sharedBy: salesperson, sharedByName: name, now: state.now
  });
  await state.stores.invitations.setJSON(`invitation:${created.invitation.id}`, { ...created.invitation, expiresAt: state.now + GUEST_INVITATION_LIFETIME_MS });
  await state.stores.invitations.setJSON(`token:${created.tokenHash}`, { invitationId: created.invitation.id });
  return created.token;
};

test('sharing an existing customer assigned to another salesperson shows the contact notice', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  state.dependencies.getEmployeeSession = async () => ({ email: 'other@primelinedist.com' });
  const handler = createCatalogStaffShareHandler(state.dependencies);
  const response = await handler(makeEvent('POST', {
    staffFullName: 'Other Seller', customerEmail: ' BUYER@Example.com ', duration: 'permanent'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal(responseBody(response).error,
    `This customer has already been invited by sales@primelinedist.com. Please contact IT or the Webmaster at ${ADMIN_EMAIL} for assistance.`);
  assert.equal(state.emails.length, 1);
  const redeemed = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' })
  );
  assert.equal(redeemed.statusCode, 200);
  const activeResponse = await handler(makeEvent('POST', {
    staffFullName: 'Other Seller', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(activeResponse.statusCode, 409);
  assert.match(responseBody(activeResponse).error, /sales@primelinedist\.com/);
  assert.equal(state.emails.length, 1);
  const cookies = redeemed.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
});

test('sharing fails safely when an existing salesperson is unavailable', async () => {
  const state = fixture();
  await state.stores.grants.setJSON('grant:legacy', {
    id: 'legacy', email: 'buyer@example.com', sharedBy: null, status: 'active', expiresAt: null
  });
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Seller', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 409);
  assert.match(responseBody(response).error, /salesperson is unavailable/);
  assert.ok(responseBody(response).error.includes(ADMIN_EMAIL));
  assert.equal(state.emails.length, 0);
});

test('simultaneous sharing by different salespeople cannot create duplicate invitations', async () => {
  const state = fixture();
  let release;
  let entered;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  const first = createCatalogStaffShareHandler({
    ...state.dependencies,
    sendInvitation: async () => { entered(); await gate; return true; }
  });
  const second = createCatalogStaffShareHandler({
    ...state.dependencies, getEmployeeSession: async () => ({ email: 'other@primelinedist.com' })
  });
  const body = { staffFullName: 'Seller', customerEmail: 'buyer@example.com', duration: '7-days' };
  const firstRequest = first(makeEvent('POST', body));
  await waiting;
  assert.equal((await second(makeEvent('POST', body))).statusCode, 409);
  release();
  assert.equal((await firstRequest).statusCode, 200);
  const retry = await second(makeEvent('POST', body));
  assert.equal(retry.statusCode, 409);
  assert.match(responseBody(retry).error, /sales@primelinedist\.com/);
  assert.equal([...state.stores.invitations.data.keys()].filter(key => key.startsWith('invitation:')).length, 1);
});

test('resharing reuses active access without shortening it or breaking the original link and session', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '3-months');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const original = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  const messages = [];
  const share = createCatalogStaffShareHandler({
    ...state.dependencies,
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  const request = duration => makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'Buyer@Example.com', duration
  });
  let result = responseBody(await share(request('7-days')));
  assert.equal(result.invited, true);
  assert.equal(result.existingAccess, true);
  assert.equal(result.expiresAt, original.expiresAt);
  assert.equal(messages.filter(message => message.to === 'buyer@example.com').length, 1);
  assert.deepEqual(messages.map(message => message.to).sort(),
    [original.email, original.sharedBy, ADMIN_EMAIL].sort());
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }, cookies))).statusCode, 200);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  result = responseBody(await share(request('permanent')));
  assert.equal(result.expiresAt, null);
  assert.match(messages.at(-3).subject, /extended/);
  assert.match(messages.at(-2).text, /Performed by: sales@primelinedist.com/);
  assert.match(messages.at(-3).html, /Logo1500.png/);
  result = responseBody(await share(request('7-days')));
  assert.equal(result.expiresAt, null);
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).sharedBy, original.sharedBy);
  assert.equal([...state.stores.invitations.data.keys()].filter(key => key.startsWith('invitation:')).length, 1);
});

test('resharing reports email failure separately from a completed access extension', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '7-days');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const share = createCatalogStaffShareHandler({
    ...state.dependencies, sendAdminAccessEmail: async () => ({ status: 'failed' })
  });
  const result = responseBody(await share(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: 'permanent'
  })));
  assert.equal(result.invited, false);
  assert.equal(result.emailStatus, 'failed');
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).expiresAt, null);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }));
});

test('resharing replaces a pending invitation only after sending its replacement', async () => {
  const state = fixture();
  const oldToken = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const share = createCatalogStaffShareHandler({
    ...state.dependencies,
    sendInvitation: async () => false
  });
  const request = makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '1-month'
  });
  assert.equal((await share(request)).statusCode, 502);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }));
  const newToken = await inviteCustomer(state, '1-month');
  assert.equal(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }), null);
  assert.equal((await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' })).status, 'deleted');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  assert.equal((await redeem(makeEvent('POST', { token: oldToken, purpose: 'invite' }))).statusCode, 401);
  assert.equal((await redeem(makeEvent('POST', { token: newToken, purpose: 'invite' }))).statusCode, 200);
});

test('replacing a permanent pending invitation never downgrades its access duration', async () => {
  const state = fixture();
  await inviteCustomer(state, 'permanent');
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 200);
  assert.equal(responseBody(response).durationLabel, 'Permanent');
  assert.equal(state.emails.at(-1).invitation.duration, 'permanent');
});

test('resharing preserves the stronger pending offer when reusing an active grant', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '7-days');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  await createLegacyInvitation(state, 'permanent', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const share = createCatalogStaffShareHandler({
    ...state.dependencies, sendAdminAccessEmail: async () => ({ status: 'accepted' })
  });
  const result = responseBody(await share(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  })));
  assert.equal(result.invited, true);
  assert.equal(result.expiresAt, null);
});

test('pending redemption and replacement cannot create two active grants', async () => {
  const state = fixture();
  const oldToken = await inviteCustomer(state);
  let release;
  let entered;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  const share = createCatalogStaffShareHandler({
    ...state.dependencies,
    sendInvitation: async () => { entered(); await gate; return true; }
  });
  const replacement = share(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  await waiting;
  const redemption = createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token: oldToken, purpose: 'invite' })
  );
  release();
  assert.equal((await replacement).statusCode, 200);
  assert.equal((await redemption).statusCode, 401);
  assert.equal([...state.stores.grants.data.values()].map(value => JSON.parse(value))
    .filter(grant => grant.status === 'active').length, 0);
});

test('an interrupted invitation activation is not replaced or duplicated', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const key = `invitation:${pointer.invitationId}`;
  const invitation = await state.stores.invitations.get(key, { type: 'json' });
  await state.stores.invitations.setJSON(key, {
    ...invitation, status: 'activating', usedAt: state.now, expiresAt: getGrantExpiresAt('7-days', state.now)
  });
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' })
  )).statusCode, 200);
  assert.equal([...state.stores.invitations.data.keys()].filter(item => item.startsWith('invitation:')).length, 1);
});

test('resharing revoked access requires administrative intervention', async () => {
  const state = fixture();
  await state.stores.grants.setJSON('grant:revoked', {
    id: 'revoked', email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'revoked', revokedAt: state.now, expiresAt: null
  });
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: 'permanent'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal(state.emails.length, 0);
});

test('expired access is not silently reactivated by a salesperson', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '24-hours');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  state.setNow(grant.expiresAt + 1);
  const share = createCatalogStaffShareHandler(state.dependencies);
  const response = await share(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 409);
  assert.match(responseBody(response).error, /expired access/);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'extend', grantId: grant.id, duration: '7-days'
  }))).statusCode, 200);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' })
  )).statusCode, 200);
});

test('a revoked duplicate blocks resharing even if another grant remains active', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
  await state.stores.grants.setJSON('grant:revoked', {
    id: 'revoked', email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'revoked', revokedAt: state.now, expiresAt: null
  });
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: 'permanent'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
});

test('deleting a revoked record retains its customer-level revocation safeguard', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', { action: 'revoke', grantId: invitation.grantId }))).statusCode, 200);
  assert.equal((await admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id: invitation.grantId }))).statusCode, 200);
  const marker = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.equal(marker.customerHash, hashEmail('buyer@example.com'));
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal(state.emails.length, 1);
});

test('duplicate cleanup previews and removes obsolete blobs without touching active access', async () => {
  const state = fixture();
  const activeToken = await inviteCustomer(state, 'permanent');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const active = await redeem(makeEvent('POST', { token: activeToken, purpose: 'invite' }));
  const activeCookies = active.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const oldToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const old = await redeem(makeEvent('POST', { token: oldToken, purpose: 'invite' }));
  const oldCookies = old.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const oldSession = oldCookies.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
  const oldPointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const oldInvitation = await state.stores.invitations.get(`invitation:${oldPointer.invitationId}`, { type: 'json' });
  const grantKey = `grant:${oldInvitation.grantId}`;
  const oldGrant = await state.stores.grants.get(grantKey, { type: 'json' });
  const verification = await createGuestVerification(oldGrant, state.dependencies);
  await state.stores.grants.setJSON(grantKey, { ...oldGrant, expiresAt: state.now - 1 });
  const pendingToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const pendingPointer = await state.stores.invitations.get(`token:${hashToken(pendingToken)}`, { type: 'json' });
  const pendingKey = `invitation:${pendingPointer.invitationId}`;
  const pending = await state.stores.invitations.get(pendingKey, { type: 'json' });
  await state.stores.invitations.setJSON(pendingKey, { ...pending, expiresAt: state.now - 1 });
  const validPendingToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal(responseBody(await admin(makeEvent('GET'))).total, 4);
  const previewEvent = makeEvent('GET');
  previewEvent.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(previewEvent));
  assert.equal(preview.customerCount, 1);
  assert.equal(preview.recordCount, 2);
  assert.ok(preview.candidates.some(item => item.id === oldGrant.id));
  assert.ok(preview.candidates.some(item => item.id === pendingPointer.invitationId));
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'buyer@example.com'
  }))).statusCode, 200);
  assert.equal((await state.stores.grants.get(grantKey, { type: 'json' })).status, 'deleted');
  assert.equal(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }), null);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(pendingToken)}`, { type: 'json' }), null);
  assert.equal(await state.stores.sessions.get(`session:${oldSession}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`token:${verification.tokenHash}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`verification:${oldGrant.id}:${verification.tokenHash}`, { type: 'json' }), null);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(validPendingToken)}`, { type: 'json' }));
  assert.equal((await redeem(makeEvent('POST', { token: activeToken, purpose: 'invite' }, activeCookies))).statusCode, 200);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, activeCookies))).statusCode, 200);
  const after = responseBody(await admin(previewEvent));
  assert.equal(after.recordCount, 0);
  assert.equal(responseBody(await admin(makeEvent('GET'))).total, 2);
});

test('duplicate cleanup requires a fresh Super Admin preview', async () => {
  const state = fixture();
  await inviteCustomer(state);
  const oldToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const oldPointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const oldKey = `invitation:${oldPointer.invitationId}`;
  const old = await state.stores.invitations.get(oldKey, { type: 'json' });
  await state.stores.invitations.setJSON(oldKey, { ...old, expiresAt: state.now - 1 });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(event));
  assert.equal(preview.recordCount, 1);
  await state.stores.invitations.setJSON(oldKey, { ...old, expiresAt: state.now + 1 });
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'buyer@example.com'
  }))).statusCode, 409);
  const denied = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await denied(event)).statusCode, 403);
});

test('duplicate cleanup processes only the selected customer and requires a fresh preview for the next', async () => {
  const state = fixture();
  const oldTokens = [];
  for (const email of ['first@example.com', 'second@example.com']) {
    await createLegacyInvitation(state, '7-days', email, 'sales@primelinedist.com', 'Taylor Morgan');
    const token = await createLegacyInvitation(state, '7-days', email, 'sales@primelinedist.com', 'Taylor Morgan');
    const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
    const key = `invitation:${pointer.invitationId}`;
    const invitation = await state.stores.invitations.get(key, { type: 'json' });
    await state.stores.invitations.setJSON(key, { ...invitation, expiresAt: state.now - 1 });
    oldTokens.push(token);
  }
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(event));
  assert.equal(preview.customerCount, 2);
  assert.equal((await admin(makeEvent('POST', { action: 'cleanup-duplicates', previewId: preview.previewId }))).statusCode, 400);
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'first@example.com'
  }))).statusCode, 200);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(oldTokens[0])}`, { type: 'json' }), null);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(oldTokens[1])}`, { type: 'json' }));
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'second@example.com'
  }))).statusCode, 409);
  const refreshed = responseBody(await admin(event));
  assert.equal(refreshed.customerCount, 1);
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: refreshed.previewId, customerEmail: 'second@example.com'
  }))).statusCode, 200);
});

test('failed deletion cleanup can be retried after the record disappears from the listing', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, 'permanent');
  const redemption = await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = redemption.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const sessionId = cookies.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  const verification = await createGuestVerification(grant, state.dependencies);
  const deleteSession = state.stores.sessions.delete.bind(state.stores.sessions);
  let fail = true;
  state.stores.sessions.delete = async key => {
    if (fail) { fail = false; throw new Error('Temporary session store failure.'); }
    return deleteSession(key);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const response = await admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id: grant.id }));
  assert.equal(response.statusCode, 503);
  assert.equal((await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' })).status, 'deleted');
  assert.ok(await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' }));
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(event));
  assert.ok(preview.pendingCleanup.some(item => item.recordType === 'grant' && item.id === grant.id));
  const retry = await admin(makeEvent('POST', { action: 'retry-cleanup', recordType: 'grant', id: grant.id }));
  assert.equal(retry.statusCode, 200);
  assert.equal(responseBody(retry).retried, true);
  assert.equal(await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`token:${verification.tokenHash}`, { type: 'json' }), null);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }), null);
  assert.equal(responseBody(await admin(event)).pendingCleanup.length, 0);
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'grant', id: grant.id
  }))).retried, false);
});

test('retry completes a deletion interrupted between grant and invitation tombstones', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const setJSON = state.stores.invitations.setJSON.bind(state.stores.invitations);
  let fail = true;
  state.stores.invitations.setJSON = async (key, value, options) => {
    if (fail && key === `invitation:${invitation.id}` && value.status === 'deleted') {
      fail = false;
      throw new Error('Temporary invitation store failure.');
    }
    return setJSON(key, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'delete', recordType: 'grant', id: invitation.grantId
  }))).statusCode, 503);
  assert.notEqual((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).status, 'deleted');
  assert.equal((await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'grant', id: invitation.grantId
  }))).statusCode, 200);
  assert.equal((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).status, 'deleted');
  assert.equal(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }), null);
});

test('retry refuses cleanup when the linked grant is still active', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redemption = await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = redemption.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const key = `invitation:${pointer.invitationId}`;
  const invitation = await state.stores.invitations.get(key, { type: 'json' });
  await state.stores.invitations.setJSON(key, {
    id: invitation.id, grantId: invitation.grantId, status: 'deleted', cleanupPending: true, tokenHash: invitation.tokenHash
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'invitation', id: invitation.id
  }))).statusCode, 503);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }));
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  const denied = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await denied(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'invitation', id: invitation.id
  }))).statusCode, 403);
});

test('failed cleanup after sharing leaves a retryable marker without invalidating the new invitation', async () => {
  const state = fixture();
  const oldToken = await inviteCustomer(state);
  const deleteBlob = state.stores.invitations.delete.bind(state.stores.invitations);
  let fail = true;
  state.stores.invitations.delete = async key => {
    if (fail && key === `token:${hashToken(oldToken)}`) {
      fail = false;
      throw new Error('Temporary token store failure.');
    }
    return deleteBlob(key);
  };
  const response = await createCatalogStaffShareHandler(state.dependencies)(makeEvent('POST', {
    staffFullName: 'Taylor Morgan', customerEmail: 'buyer@example.com', duration: '7-days'
  }));
  assert.equal(response.statusCode, 200);
  assert.equal(responseBody(response).cleanupFailed, true);
  const newToken = emailToken(state.emails.at(-1), 'invite');
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const preview = responseBody(await admin(event));
  const marker = preview.pendingCleanup.find(item => item.recordType === 'grant');
  assert.ok(marker);
  assert.equal((await admin(makeEvent('POST', { action: 'retry-cleanup', ...marker }))).statusCode, 200);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }), null);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', {
    token: newToken, purpose: 'invite'
  }))).statusCode, 200);
});

test('duplicate cleanup failure remains retryable after the candidate is tombstoned', async () => {
  const state = fixture();
  const activeToken = await inviteCustomer(state, 'permanent');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const active = await redeem(makeEvent('POST', { token: activeToken, purpose: 'invite' }));
  const cookies = active.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const oldToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  await redeem(makeEvent('POST', { token: oldToken, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const oldInvitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const key = `grant:${oldInvitation.grantId}`;
  const oldGrant = await state.stores.grants.get(key, { type: 'json' });
  await state.stores.grants.setJSON(key, { ...oldGrant, expiresAt: state.now - 1 });
  const deleteBlob = state.stores.invitations.delete.bind(state.stores.invitations);
  let fail = true;
  state.stores.invitations.delete = async target => {
    if (fail && target === `token:${hashToken(oldToken)}`) {
      fail = false;
      throw new Error('Temporary token store failure.');
    }
    return deleteBlob(target);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(event));
  assert.equal((await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'buyer@example.com'
  }))).statusCode, 503);
  const refreshed = responseBody(await admin(event));
  assert.equal(refreshed.recordCount, 0);
  assert.ok(refreshed.pendingCleanup.some(item => item.recordType === 'grant' && item.id === oldGrant.id));
  assert.equal((await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'grant', id: oldGrant.id
  }))).statusCode, 200);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }), null);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
});

test('lock recovery rejects recent, unverified, unbounded and non-Super-Admin requests', async () => {
  const state = fixture();
  const dependencies = { ...state.dependencies, hasBoundedFunctionRuntime: () => true, boundedCustomerLock: true };
  const release = await acquireGuestCustomerLock('buyer@example.com', dependencies);
  const admin = createCatalogGuestAdminHandler({
    ...dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const payload = { action: 'recover-customer-lock', customerEmail: 'buyer@example.com', confirmed: true };
  assert.equal((await admin(makeEvent('POST', payload))).statusCode, 409);
  state.setNow(state.now + 11 * 60_000);
  const unbounded = await recoverGuestCustomerLock('buyer@example.com', { ...dependencies, hasBoundedFunctionRuntime: () => false });
  assert.equal(unbounded.status, 503);
  const denied = createCatalogGuestAdminHandler({
    ...dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await denied(makeEvent('POST', payload))).statusCode, 403);
  assert.equal(responseBody(await admin(makeEvent('POST', payload))).recovered, true);
  const next = await acquireGuestCustomerLock('buyer@example.com', dependencies);
  assert.ok(next);
  await release();
  assert.equal(await acquireGuestCustomerLock('buyer@example.com', dependencies), null);
  await next();
  const key = `customer-share-lock:${hashEmail('buyer@example.com')}`;
  await state.stores.invitations.setJSON(key, { owner: randomUUID(), createdAt: state.now - 99_000_000 });
  assert.equal((await admin(makeEvent('POST', payload))).statusCode, 409);
});

test('lock recovery cannot replace a lock that changed during recovery', async () => {
  const state = fixture();
  const dependencies = { ...state.dependencies, hasBoundedFunctionRuntime: () => true, boundedCustomerLock: true };
  await acquireGuestCustomerLock('buyer@example.com', dependencies);
  state.setNow(state.now + 11 * 60_000);
  const key = `customer-share-lock:${hashEmail('buyer@example.com')}`;
  const setJSON = state.stores.invitations.setJSON.bind(state.stores.invitations);
  let raced = false;
  state.stores.invitations.setJSON = async (target, value, options) => {
    if (!raced && target === key && value.state === 'released') {
      raced = true;
      await setJSON(key, { owner: randomUUID(), createdAt: state.now, bounded: true });
    }
    return setJSON(target, value, options);
  };
  const result = await recoverGuestCustomerLock('buyer@example.com', dependencies);
  assert.equal(result.status, 409);
  assert.notEqual((await state.stores.invitations.get(key, { type: 'json' })).state, 'released');
});

test('deleting active access does not expose an older expiration as a new notification', async () => {
  const state = fixture();
  const activeToken = await inviteCustomer(state, 'permanent');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  await redeem(makeEvent('POST', { token: activeToken, purpose: 'invite' }));
  const activePointer = await state.stores.invitations.get(`token:${hashToken(activeToken)}`, { type: 'json' });
  const activeInvitation = await state.stores.invitations.get(`invitation:${activePointer.invitationId}`, { type: 'json' });
  const oldToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  await redeem(makeEvent('POST', { token: oldToken, purpose: 'invite' }));
  const oldPointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const oldInvitation = await state.stores.invitations.get(`invitation:${oldPointer.invitationId}`, { type: 'json' });
  const oldKey = `grant:${oldInvitation.grantId}`;
  const oldGrant = await state.stores.grants.get(oldKey, { type: 'json' });
  await state.stores.grants.setJSON(oldKey, { ...oldGrant, expiresAt: state.now - 1 });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'delete', recordType: 'grant', id: activeInvitation.grantId
  }))).statusCode, 200);
  let emails = 0;
  const result = await notifyExpiredGuestInvitations({
    ...state.dependencies, sendExpirationEmail: async () => { emails++; return { status: 'accepted' }; }
  });
  assert.equal(result.sent, 0);
  assert.equal(emails, 0);
});

test('duplicate cleanup does not delete a grant revoked during its conditional update', async () => {
  const state = fixture();
  const activeToken = await inviteCustomer(state, 'permanent');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  await redeem(makeEvent('POST', { token: activeToken, purpose: 'invite' }));
  const oldToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  await redeem(makeEvent('POST', { token: oldToken, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const key = `grant:${invitation.grantId}`;
  const grant = await state.stores.grants.get(key, { type: 'json' });
  await state.stores.grants.setJSON(key, { ...grant, expiresAt: state.now - 1 });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const event = makeEvent('GET');
  event.queryStringParameters = { cleanupPreview: '1' };
  const preview = responseBody(await admin(event));
  const setJSON = state.stores.grants.setJSON.bind(state.stores.grants);
  let raced = false;
  state.stores.grants.setJSON = async (target, value, options) => {
    if (!raced && target === key && value.status === 'deleted') {
      raced = true;
      const current = await state.stores.grants.get(key, { type: 'json' });
      await setJSON(key, { ...current, revokedAt: state.now });
    }
    return setJSON(target, value, options);
  };
  const response = await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'buyer@example.com'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal((await state.stores.grants.get(key, { type: 'json' })).revokedAt, state.now);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }));
});

test('guest durations use fixed periods and clamped UTC calendar months', () => {
  const start = Date.UTC(2026, 0, 31, 13, 15);
  assert.equal(getGrantExpiresAt('24-hours', start), start + 24 * 60 * 60 * 1000);
  assert.equal(getGrantExpiresAt('7-days', start), start + 7 * 24 * 60 * 60 * 1000);
  assert.equal(getGrantExpiresAt('1-month', start), Date.UTC(2026, 1, 28, 13, 15));
  assert.equal(getGrantExpiresAt('3-months', start), Date.UTC(2026, 3, 30, 13, 15));
  assert.equal(getGrantExpiresAt('6-months', start), Date.UTC(2026, 6, 31, 13, 15));
  assert.equal(getGrantExpiresAt('permanent', start), null);
});

test('super admin extends an existing grant without changing its link, session or salesperson', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const initial = await redeem(makeEvent('POST', { purpose: 'invite', token }));
  const cookies = initial.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const invitationId = (await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' })).invitationId;
  const invitation = await state.stores.invitations.get(`invitation:${invitationId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const response = await admin(makeEvent('POST', {
    action: 'extend', grantId: grant.id, duration: '6-months'
  }));
  assert.equal(response.statusCode, 200);
  const extended = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.equal(extended.expiresAt, getGrantExpiresAt('6-months', grant.expiresAt));
  assert.equal(extended.sharedBy, grant.sharedBy);
  assert.equal(extended.invitationId, grant.invitationId);
  assert.equal(responseBody(await admin(makeEvent('GET'))).entries[0].duration, 'Extended');
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token }))).statusCode, 200);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
});

test('notified extension preserves access and sends a reusable grant-bound link with private-free copies', async () => {
  const state = fixture();
  const originalToken = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const initial = await redeem(makeEvent('POST', { purpose: 'invite', token: originalToken }));
  const cookies = initial.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(originalToken)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const before = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  const result = responseBody(await admin(makeEvent('POST', {
    action: 'extend', grantId: before.id, duration: '7-days', notifyCustomer: true
  })));
  assert.equal(result.extended, true);
  assert.equal(result.emailStatus, 'accepted');
  assert.equal(result.copyStatus, 'accepted');
  assert.deepEqual(messages.map(message => message.to).sort(),
    [before.email, before.sharedBy, ADMIN_EMAIL].sort());
  const customer = messages.find(message => message.to === before.email);
  assert.match(customer.subject, /extended/);
  assert.match(customer.html, /Logo1500.png/);
  assert.match(customer.text, /Sales representative:/);
  const token = emailToken(customer, 'verify');
  assert.match(customer.text, /expires/i);
  for (const copy of messages.filter(message => message.to !== before.email)) {
    assert.doesNotMatch(copy.text + copy.html, /#verify=/);
    assert.match(copy.html, /Logo1500.png/);
    assert.match(copy.text, new RegExp(`Performed by: ${ADMIN_EMAIL}`));
  }
  const verification = await state.stores.verifications.get(`verification:${before.id}:${hashToken(token)}`, { type: 'json' });
  assert.equal(verification.expiresAt, null);
  const after = await state.stores.grants.get(`grant:${before.id}`, { type: 'json' });
  assert.equal(after.sharedBy, before.sharedBy);
  assert.equal(after.invitationId, before.invitationId);
  assert.equal(after.deviceVersion, before.deviceVersion);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  state.setNow(state.now + 48 * 60 * 60 * 1000);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'verify', token }))).statusCode, 200);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'verify', token, automatic:true }))).statusCode, 200);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: originalToken }))).statusCode, 200);
  assert.equal((await state.stores.grants.list({ prefix: 'grant:' })).blobs.length, 1);
  assert.equal((await state.stores.invitations.list({ prefix: 'invitation:' })).blobs.length, 1);
});

test('reactivation can be silent or send a permanent-access notice and reports email failures separately', async () => {
  for (const notifyCustomer of [false, true]) {
    const state = fixture();
    const id = randomUUID();
    await state.stores.grants.setJSON(`grant:${id}`, {
      id, invitationId: randomUUID(), email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
      status: 'active', duration: '7-days', expiresAt: state.now - 1
    });
    const messages = [];
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
      sendAdminAccessEmail: async message => {
        messages.push(message);
        return { status: message.to === 'buyer@example.com' ? 'failed' : 'accepted' };
      }
    });
    const response = await admin(makeEvent('POST', { action: 'extend', grantId: id, duration: 'permanent', notifyCustomer }));
    const result = responseBody(response);
    assert.equal(response.statusCode, 200);
    assert.equal(result.extended, true);
    assert.equal(result.expiresAt, null);
    assert.equal(result.emailStatus, notifyCustomer ? 'failed' : 'not_requested');
    assert.equal(messages.length, notifyCustomer ? 3 : 0);
    if (notifyCustomer) {
      assert.match(messages[0].subject, /reactivated/);
      assert.match(messages[0].text, /Permanent access/);
      assert.equal((await state.stores.verifications.list({ prefix: 'verification:' })).blobs.length, 0);
    }
    assert.equal((await state.stores.grants.get(`grant:${id}`, { type: 'json' })).expiresAt, null);
  }
});

test('resend preserves grant and sessions, follows grant validity, and rejects inactive access', async () => {
  const state = fixture();
  const originalToken = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const initial = await redeem(makeEvent('POST', { purpose: 'invite', token: originalToken }));
  const cookies = initial.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(originalToken)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const before = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  before.expiresAt = state.now + 60 * 60 * 1000;
  await state.stores.grants.setJSON(`grant:${before.id}`, before);
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => {
      messages.push(message);
      return { status: message.to === before.sharedBy ? 'failed' : 'accepted' };
    }
  });
  const event = makeEvent('POST', { action: 'resend-access', grantId: before.id });
  const response = responseBody(await admin(event));
  assert.equal(response.emailStatus, 'accepted');
  assert.equal(response.copyStatus, 'failed');
  assert.deepEqual(messages.map(message => message.to).sort(), [before.email, before.sharedBy, ADMIN_EMAIL].sort());
  assert.doesNotMatch(messages.find(message => message.to === before.sharedBy).text, /#verify=/);
  assert.doesNotMatch(messages.find(message => message.to === before.sharedBy).html, /#verify=/);
  const token = emailToken(messages.find(message => message.to === before.email), 'verify');
  const record = await state.stores.verifications.get(`verification:${before.id}:${hashToken(token)}`, { type: 'json' });
  assert.equal(record.expiresAt, null);
  assert.deepEqual(await state.stores.grants.get(`grant:${before.id}`, { type: 'json' }), before);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  assert.equal((await state.stores.invitations.list({ prefix: 'invitation:' })).blobs.length, 1);
  assert.equal((await state.stores.grants.list({ prefix: 'grant:' })).blobs.length, 1);
  state.setNow(before.expiresAt);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'verify', token }))).statusCode, 401);
  assert.equal((await admin(event)).statusCode, 409);
  const other = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await other(event)).statusCode, 403);
});

test('resent links follow grant expiration and ambiguous delivery does not invalidate the link', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId: randomUUID(), email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'active', duration: '7-days', expiresAt: state.now + 7 * 86400000
  });
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => {
      messages.push(message);
      return { status: message.to === 'buyer@example.com' ? 'unknown' : 'accepted' };
    }
  });
  const result = responseBody(await admin(makeEvent('POST', { action: 'resend-access', grantId: id })));
  assert.equal(result.emailStatus, 'unknown');
  assert.equal(result.copyStatus, 'accepted');
  const token = emailToken(messages[0], 'verify');
  assert.ok(await state.stores.verifications.get(`token:${hashToken(token)}`, { type: 'json' }));
  state.setNow(state.now + 72 * 60 * 60 * 1000);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { purpose: 'verify', token, automatic:true })
  )).statusCode, 200);
  state.setNow(state.now + 4 * 86400000);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', {purpose:'verify',token}))).statusCode,401);
});

test('resend reports a missing salesperson copy without suppressing the customer email', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId: randomUUID(), email: 'buyer@example.com',
    status: 'active', duration: 'permanent', expiresAt: null
  });
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  const result = responseBody(await admin(makeEvent('POST', { action: 'resend-access', grantId: id })));
  assert.equal(result.emailStatus, 'accepted');
  assert.equal(result.copyStatus, 'failed');
  assert.deepEqual(messages.map(message => message.to), ['buyer@example.com', ADMIN_EMAIL]);
});

test('super admin receives exactly one copy when also the salesperson', async () => {
  for (const action of ['extend', 'resend-access']) {
    const state = fixture();
    const id = randomUUID();
    await state.stores.grants.setJSON(`grant:${id}`, {
      id, invitationId: randomUUID(), email: 'buyer@example.com', sharedBy: ADMIN_EMAIL.toUpperCase(),
      status: 'active', duration: '7-days', expiresAt: state.now + 60 * 60 * 1000
    });
    const messages = [];
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
      sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
    });
    const response = await admin(makeEvent('POST', action === 'extend'
      ? { action, grantId: id, duration: '7-days', notifyCustomer: true }
      : { action, grantId: id }));
    assert.equal(response.statusCode, 200);
    assert.equal(responseBody(response).emailStatus, 'accepted');
    assert.deepEqual(messages.map(message => message.to), ['buyer@example.com', ADMIN_EMAIL]);
    const token = emailToken(messages[0], 'verify');
    assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
      makeEvent('POST', { purpose: 'verify', token })
    )).statusCode, 200);
  }
});

test('resend does not send a customer link if access is revoked during link preparation', async () => {
  const state = fixture();
  const id = randomUUID();
  const grant = {
    id, invitationId: randomUUID(), email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'active', duration: 'permanent', expiresAt: null
  };
  await state.stores.grants.setJSON(`grant:${id}`, grant);
  const originalGet = state.stores.grants.get.bind(state.stores.grants);
  let reads = 0;
  state.stores.grants.get = async (key, options) => {
    if (key === `grant:${id}` && ++reads === 3) {
      await state.stores.grants.setJSON(key, { ...grant, revokedAt: state.now });
    }
    return originalGet(key, options);
  };
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  const result = responseBody(await admin(makeEvent('POST', { action: 'resend-access', grantId: id })));
  assert.equal(result.emailStatus, 'failed');
  assert.equal(messages.some(message => message.to === grant.email), false);
  assert.equal((await state.stores.verifications.list({ prefix: 'verification:' })).blobs.length, 0);
  assert.equal((await state.stores.verifications.list({ prefix: 'token:' })).blobs.length, 0);
});

test('extension reactivates expired grants from now and never shortens or restores revoked access', async () => {
  const state = fixture();
  const grantId = randomUUID();
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const grant = {
    id: grantId, invitationId: randomUUID(), email: 'buyer@example.com',
    sharedBy: 'sales@primelinedist.com', duration: '7-days', status: 'active', expiresAt: state.now - 100
  };
  await state.stores.grants.setJSON(`grant:${grantId}`, grant);
  const request = duration => makeEvent('POST', { action: 'extend', grantId, duration });
  assert.equal((await admin(request('1-month'))).statusCode, 200);
  let updated = await state.stores.grants.get(`grant:${grantId}`, { type: 'json' });
  assert.equal(updated.expiresAt, getGrantExpiresAt('1-month', state.now));
  assert.equal((await admin(makeEvent('POST', {
    action: 'extend', grantId, duration: 'custom', date: '2026-02-01'
  }))).statusCode, 400);
  assert.equal((await admin(request('permanent'))).statusCode, 200);
  updated = await state.stores.grants.get(`grant:${grantId}`, { type: 'json' });
  assert.equal(updated.expiresAt, null);
  assert.equal(updated.duration, 'permanent');
  assert.equal((await admin(request('7-days'))).statusCode, 409);
  await state.stores.grants.setJSON(`grant:${grantId}`, { ...grant, revokedAt: state.now });
  assert.equal((await admin(request('7-days'))).statusCode, 409);
  const otherAdmin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await otherAdmin(request('7-days'))).statusCode, 403);
});

test('custom extension validates dates and applies the end of the selected UTC day', async () => {
  const state = fixture();
  const grantId = randomUUID();
  await state.stores.grants.setJSON(`grant:${grantId}`, {
    id: grantId, duration: '7-days', status: 'active', expiresAt: state.now + 100
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const request = date => makeEvent('POST', { action: 'extend', grantId, duration: 'custom', date });
  assert.equal((await admin(request('2026-02-31'))).statusCode, 400);
  assert.equal((await admin(request('2026-04-15'))).statusCode, 200);
  assert.equal((await state.stores.grants.get(`grant:${grantId}`, { type: 'json' })).expiresAt,
    Date.UTC(2026, 3, 15, 23, 59, 59, 999));
});

test('a concurrent revocation cannot be overwritten by an extension', async () => {
  const state = fixture();
  const grantId = randomUUID();
  const key = `grant:${grantId}`;
  const grant = { id: grantId, duration: '7-days', status: 'active', expiresAt: state.now + 100 };
  await state.stores.grants.setJSON(key, grant);
  const original = state.stores.grants.setJSON.bind(state.stores.grants);
  let raced = false;
  state.stores.grants.setJSON = async (target, value, options) => {
    if (!raced && target === key && options?.onlyIfMatch) {
      raced = true;
      await original(key, { ...grant, revokedAt: state.now });
    }
    return original(target, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', { action: 'extend', grantId, duration: '7-days' }))).statusCode, 409);
  assert.equal((await state.stores.grants.get(key, { type: 'json' })).revokedAt, state.now);
});

test('admin rows sort by the original invitation creation date, with legacy records last', async () => {
  const state = fixture();
  const invitation = (id, createdAt, expiresAt) => ({
    id, customerEmail: `${id}@example.com`, sharedBy: 'sales@primelinedist.com',
    duration: '7-days', status: 'pending', createdAt, expiresAt, usedAt: null
  });
  await state.stores.invitations.setJSON('invitation:old', invitation('old', 100, state.now + 9000));
  await state.stores.invitations.setJSON('invitation:new', invitation('new', 300, state.now + 1000));
  await state.stores.invitations.setJSON('invitation:linked', invitation('linked', 200, state.now + 500));
  await state.stores.invitations.setJSON('invitation:legacy', invitation('legacy', undefined, state.now + 10000));
  await state.stores.grants.setJSON('grant:grant', {
    id: 'grant', invitationId: 'linked', email: 'linked@example.com', sharedBy: 'sales@primelinedist.com',
    duration: '7-days', createdAt: 9999, expiresAt: state.now + 20000, revokedAt: null
  });
  await state.stores.grants.setJSON('grant:orphan', {
    id: 'orphan', invitationId: 'missing', email: 'orphan@example.com', sharedBy: 'sales@primelinedist.com',
    duration: '7-days', createdAt: 99999, expiresAt: null, revokedAt: null
  });
  const handler = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const response = await handler(makeEvent('GET'));
  assert.equal(response.statusCode, 200);
  const rows = responseBody(response).entries;
  assert.deepEqual(rows.map((row) => row.id), ['new', 'grant', 'old', 'legacy', 'orphan']);
  assert.deepEqual(rows.map((row) => row.createdAt), [300, 200, 100, null, null]);
});

test('admin pagination reads individual records only when rebuilding and searches the full index', async () => {
  const state = fixture();
  for (let i = 0; i < 61; i++) {
    const id = randomUUID();
    await state.stores.invitations.setJSON(`invitation:${id}`, {
      id, grantId: randomUUID(), customerEmail: `buyer${String(i).padStart(3, '0')}@example.com`,
      sharedBy: 'sales@primelinedist.com', duration: '7-days', status: 'pending',
      createdAt: state.now - (61 - i) * 1000, expiresAt: state.now + (i === 1 ? -1 : 100_000), usedAt: null
    });
  }
  let reads = 0;
  const read = state.stores.invitations.get.bind(state.stores.invitations);
  state.stores.invitations.get = async (...args) => { reads++; return read(...args); };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const get = async query => responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: query }));
  const first = await get({});
  assert.equal(first.entries.length, 25);
  assert.equal(first.total, 61);
  assert.equal(first.pages, 3);
  assert.equal(first.entries[0].customerEmail, 'buyer060@example.com');
  const firstReads = reads;
  assert.equal(firstReads, 61);
  const second = await get({ page: '2' });
  assert.equal(second.entries.length, 25);
  assert.equal(second.entries[0].customerEmail, 'buyer035@example.com');
  const third = await get({ page: '3' });
  assert.equal(third.entries.length, 11);
  const search = await get({ search: 'buyer001', sort: 'customerEmail', direction: 'ascending' });
  assert.equal(search.total, 1);
  assert.equal(search.entries[0].customerEmail, 'buyer001@example.com');
  const filtered = await get({ status: 'expired', sharedBy: 'sales@primelinedist.com' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.entries[0].customerEmail, 'buyer001@example.com');
  const sorted = await get({ sort: 'customerEmail', direction: 'ascending' });
  assert.equal(sorted.entries[0].customerEmail, 'buyer000@example.com');
  assert.equal(reads, firstReads);
  await get({ refresh: '1' });
  assert.equal(reads, firstReads * 2);
});

test('bulk deletion includes eligible records beyond the current page and preserves active records', async () => {
  const state = fixture();
  for (let i = 0; i < 31; i++) {
    const id = randomUUID();
    await state.stores.invitations.setJSON(`invitation:${id}`, {
      id, grantId: randomUUID(), customerEmail: `buyer${i}@example.com`,
      duration: '7-days', status: 'pending', createdAt: state.now - i - 100,
      expiresAt: state.now + (i === 30 ? 1000 : -1), usedAt: null
    });
  }
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  assert.equal(list.entries.length, 25);
  assert.equal(list.bulkEligibleCount, 30);
  const preview = responseBody(await admin({
    ...makeEvent('GET'), queryStringParameters: { expiredPreview: '1', snapshotId: list.snapshotId, asOf: String(list.asOf) }
  }));
  assert.equal(preview.candidates.length, 30);
  for (const { id, recordType } of preview.candidates) {
    const result = await admin(makeEvent('POST', { action: 'delete-expired', asOf: list.asOf, records: [{ id, recordType }] }));
    assert.equal(result.statusCode, 200);
    assert.equal(responseBody(result).deleted, 1);
  }
  const after = responseBody(await admin(makeEvent('GET')));
  assert.equal(after.total, 1);
  assert.equal(after.entries[0].customerEmail, 'buyer30@example.com');
});

test('bulk deletion refuses a confirmation whose indexed snapshot has changed', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), customerEmail: 'buyer@example.com',
    duration: '7-days', status: 'pending', createdAt: state.now - 100, expiresAt: state.now - 1
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const before = responseBody(await admin(makeEvent('GET')));
  const refreshed = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { refresh: '1' } }));
  assert.notEqual(before.snapshotId, refreshed.snapshotId);
  const result = await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: before.asOf, all: true, snapshotId: before.snapshotId
  }));
  assert.equal(result.statusCode, 409);
  assert.equal((await admin({ ...makeEvent('GET'), queryStringParameters: {
    expiredPreview: '1', snapshotId: before.snapshotId, asOf: String(before.asOf)
  } })).statusCode, 409);
  assert.equal((await state.stores.invitations.get(`invitation:${id}`, { type: 'json' })).status, 'pending');
});

test('bulk preview rejects invalidated snapshots and reports malformed expired records', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), customerEmail: 'valid@example.com',
    duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  await state.stores.invitations.setJSON('invitation:malformed', {
    customerEmail: 'malformed@example.com', duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  const request = () => admin({ ...makeEvent('GET'), queryStringParameters: {
    expiredPreview: '1', snapshotId: list.snapshotId, asOf: String(list.asOf)
  } });
  const preview = responseBody(await request());
  assert.equal(preview.candidates.length, 1);
  assert.equal(preview.skipped[0].id, 'unavailable');
  assert.match(preview.skipped[0].reason, /identifier is invalid/);
  await state.stores.index.setJSON('revision', { revision: randomUUID() });
  assert.equal((await request()).statusCode, 409);
});

test('admin index is invalidated when an invitation is created or activated', async () => {
  const state = fixture();
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal(responseBody(await admin(makeEvent('GET'))).total, 0);
  const token = await inviteCustomer(state);
  assert.equal(responseBody(await admin(makeEvent('GET'))).entries[0].status, 'pending');
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { purpose: 'invite', token })
  )).statusCode, 200);
  assert.equal(responseBody(await admin(makeEvent('GET'))).entries[0].status, 'active');
});

test('index rebuild retries when an invitation is created during the initial scan', async () => {
  const state = fixture();
  await inviteCustomer(state, '7-days', 'first@example.com');
  const read = state.stores.invitations.get.bind(state.stores.invitations);
  let inserted = false;
  state.stores.invitations.get = async (...args) => {
    if (!inserted && String(args[0]).startsWith('invitation:')) {
      inserted = true;
      await inviteCustomer(state, '7-days', 'second@example.com');
    }
    return read(...args);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const result = await admin(makeEvent('GET'));
  assert.equal(result.statusCode, 200);
  assert.equal(responseBody(result).total, 2);
});

test('cached index derives expiration from the current time without rereading grants', async () => {
  const state = fixture();
  const grantId = randomUUID();
  await state.stores.grants.setJSON(`grant:${grantId}`, {
    id: grantId, invitationId: randomUUID(), email: 'buyer@example.com',
    duration: '7-days', status: 'active', expiresAt: state.now + 1000
  });
  let reads = 0;
  const read = state.stores.grants.get.bind(state.stores.grants);
  state.stores.grants.get = async (...args) => { reads++; return read(...args); };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const before = responseBody(await admin(makeEvent('GET')));
  assert.equal(before.entries[0].status, 'active');
  assert.equal(before.cacheForMs, 1000);
  const firstReads = reads;
  state.setNow(state.now + 1001);
  const after = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { status: 'expired' } }));
  assert.equal(after.entries[0].status, 'expired');
  assert.equal(after.entries[0].canRevoke, false);
  assert.equal(reads, firstReads);
});

test('index unavailability does not prevent guest invitation redemption', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler({
    ...state.dependencies,
    getGuestAdminIndexStore: async () => { throw new Error('test index failure'); }
  });
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token }))).statusCode, 200);
});

test('only an authenticated employee can create a guest invitation and tokens are stored hashed', async () => {
  const state = fixture();
  const response = await createCatalogStaffShareHandler(state.dependencies)(
    makeEvent('POST', {
      staffFullName: 'Taylor Morgan',
      customerEmail: 'Buyer@Example.com',
      duration: '7-days'
    })
  );
  assert.equal(response.statusCode, 200);
  assert.equal(state.emails.length, 1);
  assert.deepEqual(state.notifications.map(({ to }) => to), [
    'sales@primelinedist.com',
    ADMIN_EMAIL
  ]);
  assert.equal(state.notifications.every(({ invitation }) => invitation.customerEmail === 'buyer@example.com'), true);
  assert.equal(state.emails[0].to, 'buyer@example.com');
  const token = emailToken(state.emails[0], 'invite');
  const tokenHash = hashToken(token);
  const invitation = await state.stores.invitations.get(`invitation:${(await state.stores.invitations.get(`token:${tokenHash}`, { type: 'json' })).invitationId}`, { type: 'json' });
  assert.equal(invitation.customerEmail, 'buyer@example.com');
  assert.equal(invitation.duration, '7-days');
  assert.equal(invitation.sharedBy, 'sales@primelinedist.com');
  assert.equal(invitation.sharedByName, 'Taylor Morgan');
  assert.equal(invitation.expiresAt, null);
  assert.equal(invitation.tokenHash, tokenHash);
  assert.equal(JSON.stringify([...state.stores.invitations.data.values()]).includes(token), false);

  const denied = await createCatalogStaffShareHandler({
    ...state.dependencies,
    getEmployeeSession: async () => null
  })(makeEvent('POST', { customerEmail: 'buyer@example.com', duration: '7-days' }));
  assert.equal(denied.statusCode, 401);
  assert.equal(state.emails.length, 1);
});

test('staff invitation creation rejects malformed email and does not require private storage setup', async () => {
  const state = fixture();
  const invalid = await createCatalogStaffShareHandler(state.dependencies)(
    makeEvent('POST', { customerEmail: 'not-an-email', duration: '7-days' })
  );
  assert.equal(invalid.statusCode, 400);

  const invited = await createCatalogStaffShareHandler(state.dependencies)(
    makeEvent('POST', {
      staffFullName: 'Taylor Morgan',
      customerEmail: 'buyer@example.com',
      duration: '7-days'
    })
  );
  assert.equal(invited.statusCode, 200);
  assert.equal(state.emails.length, 1);
});

test('Resend failure does not leave a redeemable invitation record', async () => {
  const state = fixture();
  const response = await createCatalogStaffShareHandler({
    ...state.dependencies,
    sendInvitation: async () => false
  })(makeEvent('POST', {
    staffFullName: 'Taylor Morgan',
    customerEmail: 'buyer@example.com',
    duration: '7-days'
  }));
  assert.equal(response.statusCode, 502);
  assert.equal([...state.stores.invitations.data.keys()].filter(key => key.startsWith('invitation:') || key.startsWith('token:')).length, 0);
});

test('staff profile is loaded and updated only for the verified employee email', async () => {
  const state = fixture();
  const handler = createCatalogStaffShareHandler(state.dependencies);
  const profileKey = `staff-profile:${hashEmail('sales@primelinedist.com')}`;

  const initial = await handler(makeEvent('GET'));
  assert.equal(responseBody(initial).email, 'sales@primelinedist.com');
  assert.equal(responseBody(initial).fullName, '');

  const impersonation = await handler(makeEvent('POST', {
    staffFullName: 'Taylor Morgan',
    email: 'another@primelinedist.com',
    customerEmail: 'buyer@example.com',
    duration: '7-days'
  }));
  assert.equal(impersonation.statusCode, 400);
  assert.equal(await state.stores.profiles.get(profileKey), null);
  assert.equal(state.emails.length, 0);

  const invited = await handler(makeEvent('POST', {
    staffFullName: '  Taylor   Morgan ',
    customerEmail: 'buyer@example.com',
    duration: '7-days'
  }));
  assert.equal(invited.statusCode, 200);
  assert.equal(state.emails[0].invitation.sharedBy, 'sales@primelinedist.com');
  assert.equal(state.emails[0].invitation.sharedByName, 'Taylor Morgan');
  assert.deepEqual(await state.stores.profiles.get(profileKey, { type: 'json' }), {
    email: 'sales@primelinedist.com',
    fullName: 'Taylor Morgan',
    updatedAt: state.now
  });

  const corrected = await handler(makeEvent('POST', {
    staffFullName: 'Taylor Lee Morgan',
    customerEmail: 'another-buyer@example.com',
    duration: '7-days'
  }));
  assert.equal(corrected.statusCode, 200);
  assert.equal(responseBody(await handler(makeEvent('GET'))).fullName, 'Taylor Lee Morgan');
  assert.equal(state.emails[1].invitation.sharedByName, 'Taylor Lee Morgan');
});

test('catalog invitation Resend request includes escaped inviter details in HTML and plain text', async () => {
  const previousFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFromEmail = process.env.FROM_EMAIL;
  let request;
  process.env.RESEND_API_KEY = 'mock-resend-key';
  process.env.FROM_EMAIL = 'catalog@primelinedist.com';
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true };
  };

  try {
    const sent = await sendCatalogInvitationEmail({
      customerEmail: 'buyer@example.com',
      duration: '7-days',
      sharedBy: 'sales@primelinedist.com',
      sharedByName: '<img src=x onerror=alert(1)> & Morgan'
    }, 'mocked-invitation-token', {
      getPublicBaseUrl: () => 'https://primelinedist.com'
    });

    assert.equal(sent, true);
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers.Authorization, 'Bearer mock-resend-key');
    const message = JSON.parse(request.options.body);
    assert.equal(message.from, 'catalog@primelinedist.com');
    assert.match(message.text, /INVITED BY\n<img src=x onerror=alert\(1\)> & Morgan\nPrime Line Distributors\nsales@primelinedist\.com/);
    assert.match(message.html, /INVITED BY/i);
    assert.match(message.html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; Morgan/);
    assert.doesNotMatch(message.html, /<img src=x onerror=alert\(1\)>/);
    assert.match(message.html, /href="mailto:sales@primelinedist\.com"/);
    assert.match(message.html, /VIEW CATALOG/);
    assert.match(message.html, /invitation link has no expiration/);
    assert.match(message.html, /reuse it on any browser or device/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFromEmail === undefined) delete process.env.FROM_EMAIL;
    else process.env.FROM_EMAIL = previousFromEmail;
  }
});

test('legacy catalog invitations include a known inviter email without an unverified name', async () => {
  let message;
  await sendCatalogInvitationEmail({
    customerEmail: 'buyer@example.com',
    duration: '7-days',
    sharedBy: 'sales@primelinedist.com'
  }, 'mocked-invitation-token', {
    getPublicBaseUrl: () => 'https://primelinedist.com',
    sendEmail: async (email) => {
      message = email;
      return true;
    }
  });
  assert.match(message.text, /INVITED BY\nsales@primelinedist\.com/);
  assert.doesNotMatch(message.text, /Prime Line Distributors/);
  assert.match(message.html, /mailto:sales@primelinedist\.com/);
  assert.doesNotMatch(message.html, /Prime Line Distributors/);
});

test('staff and Super Admin receive internal copies without the customer access link', async () => {
  const previousFetch = globalThis.fetch;
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFromEmail = process.env.FROM_EMAIL;
  const requests = [];
  process.env.RESEND_API_KEY = 'mock-resend-key';
  process.env.FROM_EMAIL = 'catalog@primelinedist.com';
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return { ok: true };
  };

  try {
    const sent = await sendCatalogShareNotification({
      customerEmail: 'buyer@example.com',
      duration: '7-days',
      sharedBy: 'sales@primelinedist.com',
      sharedByName: 'Taylor <Morgan>'
    }, ADMIN_EMAIL, {
      getPublicBaseUrl: () => 'https://primelinedist.com'
    });

    assert.equal(sent, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api.resend.com/emails');
    const message = JSON.parse(requests[0].options.body);
    assert.deepEqual(message.to, [ADMIN_EMAIL]);
    assert.match(message.text, /generated by Taylor <Morgan> \(sales@primelinedist\.com\) for buyer@example\.com/);
    assert.match(message.html, /Taylor &lt;Morgan&gt;/);
    assert.match(message.html, /buyer@example\.com/);
    assert.doesNotMatch(message.text, /#invite=/);
    assert.doesNotMatch(message.html, /#invite=/);
    assert.match(message.text, /does not contain that link/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFromEmail === undefined) delete process.env.FROM_EMAIL;
    else process.env.FROM_EMAIL = previousFromEmail;
  }
});

test('customer invitation remains active when an internal sharing notification fails', async () => {
  const state = fixture();
  const response = await createCatalogStaffShareHandler({
    ...state.dependencies,
    sendNotification: async (invitation, to) => {
      state.notifications.push({ invitation, to });
      return to !== ADMIN_EMAIL;
    }
  })(makeEvent('POST', {
    staffFullName: 'Taylor Morgan',
    customerEmail: 'buyer@example.com',
    duration: '7-days'
  }));

  assert.equal(response.statusCode, 200);
  assert.deepEqual(responseBody(response), { invited: true, notificationsSent: false });
  assert.equal(state.emails.length, 1);
  assert.equal(state.notifications.length, 2);
  assert.equal([...state.stores.invitations.data.keys()].filter(key => key.startsWith('invitation:') || key.startsWith('token:')).length, 2);
});

test('GET never redeems a Magic Link and explicit POST creates the selected grant and finite session', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '7-days');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const getResponse = await redeem(makeEvent('GET', { token, purpose: 'invite' }));
  assert.equal(getResponse.statusCode, 405);
  assert.equal(state.claims.data.size, 0);

  const response = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  assert.equal(response.statusCode, 200);
  const result = responseBody(response);
  assert.equal(result.authenticated, true);
  assert.equal(result.resource, 'catalog-guest');
  assert.equal(result.expiresAt, state.now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(result.sharedBy, 'sales@primelinedist.com');
  assert.equal(result.sharedByName, 'Taylor Morgan');
  const cookies = response.multiValueHeaders['Set-Cookie'];
  assert.equal(cookies.length, 2);
  assert.match(cookies[0], /HttpOnly; Secure; SameSite=Strict/);
  assert.match(cookies[0], new RegExp(`Max-Age=${GUEST_SESSION_LIFETIME_SECONDS}`));
  assert.match(cookies[1], new RegExp(`^${GUEST_DEVICE_COOKIE}=`));
  const sessionId = cookies[0].match(/__Host-pl-guest-catalog-session=([^;]+)/)?.[1];
  const session = await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' });
  assert.equal(session.resource, 'catalog-guest');
  assert.equal(session.expiresAt, state.now + GUEST_SESSION_LIFETIME_SECONDS * 1000);
  const browserCookie = `${cookies[0].split(';')[0]}; ${cookies[1].split(';')[0]}`;
  const sessionResponse = await createCatalogGuestSessionHandler(state.dependencies)(
    makeEvent('GET', undefined, browserCookie)
  );
  assert.equal(responseBody(sessionResponse).sharedBy, 'sales@primelinedist.com');
  assert.equal(responseBody(sessionResponse).sharedByName, 'Taylor Morgan');
});

test('invitation link is reusable on the same device without creating another grant', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const handler = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await handler(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = first.multiValueHeaders['Set-Cookie'];
  const deviceCookie = cookies[1].split(';')[0];
  const replay = await handler(makeEvent('POST', { token, purpose: 'invite' }, deviceCookie));
  assert.equal(first.statusCode, 200);
  assert.equal(replay.statusCode, 200);
  assert.equal(state.stores.grants.data.size, 1);
  assert.equal(state.stores.sessions.data.size, 2);
  assert.equal((await state.stores.grants.get(
    `grant:${(await state.stores.invitations.get(`invitation:${(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' })).invitationId}`, { type: 'json' })).grantId}`,
    { type: 'json' }
  )).deviceHashes.length, 0);
});

test('device cookie is established before redemption and failed session creation reserves no device', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const event = makeEvent('POST', { token, purpose: 'invite' });
  delete event.headers.cookie;
  const handler = createCatalogGuestRedeemHandler(state.dependencies);
  const preparation = await handler(event);
  assert.equal(preparation.statusCode, 428);
  assert.equal(state.stores.grants.data.size, 0);
  event.headers.cookie = preparation.multiValueHeaders['Set-Cookie'][0].split(';')[0];
  const failure = await createCatalogGuestRedeemHandler({
    ...state.dependencies, createSession: async () => { throw new Error('test failure'); }
  })(event);
  assert.equal(failure.statusCode, 503);
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  assert.deepEqual(grant.deviceHashes, []);
  assert.equal((await handler(event)).statusCode, 200);
});

test('administrator invalidates sessions without changing legacy device or reset history', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  for (const id of ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']) {
    assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }, `${GUEST_DEVICE_COOKIE}=${id}`))).statusCode, 200);
  }
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  grant.deviceHashes = ['legacy-device-1', 'legacy-device-2', 'legacy-device-3'];
  const historicalReset = {
    action: 'reset-authorized-devices', administrator: ADMIN_EMAIL,
    timestamp: state.now - 1000, previousDeviceCount: 3, emailStatus: 'accepted'
  };
  grant.deviceResetAudit = [historicalReset];
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: grant.email }));
  const verification = emailToken(state.emails.at(-1), 'verify');
  const newDevice = `${GUEST_DEVICE_COOKIE}=33333333-3333-4333-8333-333333333333`;
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', { action: 'reset-devices', grantId: grant.id }))).statusCode, 400);
  const crossOrigin = makeEvent('POST', resetPayload(grant.id));
  crossOrigin.headers.origin = 'https://other.example';
  assert.equal((await admin(crossOrigin)).statusCode, 403);
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 200);
  const reset = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.equal(reset.expiresAt, grant.expiresAt);
  assert.equal(reset.email, grant.email);
  assert.equal(reset.sharedBy, grant.sharedBy);
  assert.equal(reset.sharedByName, grant.sharedByName);
  assert.equal(reset.invitationId, grant.invitationId);
  assert.equal(reset.revokedAt, grant.revokedAt);
  assert.equal(reset.status, grant.status);
  assert.deepEqual(reset.deviceHashes, grant.deviceHashes);
  assert.deepEqual(reset.deviceResetAudit[0], historicalReset);
  assert.equal(reset.deviceResetAudit[1].action, 'invalidate-guest-sessions');
  assert.equal(reset.deviceResetAudit[1].administrator, ADMIN_EMAIL);
  assert.equal(reset.deviceResetAudit[1].timestamp, state.now);
  assert.equal(reset.deviceResetAudit[1].previousDeviceCount, null);
  assert.equal(reset.deviceResetAudit[1].emailStatus, 'not_requested');
  const rows = responseBody(await admin(makeEvent('GET'))).entries;
  assert.equal(rows.find(row => row.id === grant.id).canViewResetHistory, true);
  const history = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { history: grant.id } })).resetHistory;
  assert.equal(history.length, 2);
  assert.equal(history[0].previousDeviceCount, 3);
  assert.equal(history[0].emailStatus, 'accepted');
  assert.equal(history[1].previousDeviceCount, null);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 401);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 401);
  assert.equal((await redeem(makeEvent('POST', { token: verification, purpose: 'verify' }, newDevice))).statusCode, 200);
  assert.equal((await redeem(makeEvent('POST', { token: verification, purpose: 'verify' }, newDevice))).statusCode, 200);

  const unauthorized = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  assert.equal((await unauthorized(makeEvent('POST', resetPayload(grant.id)))).statusCode, 403);
  state.setNow(grant.expiresAt + 1);
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 409);
});

test('reset and recovery send one link for the selected grant under concurrent duplicate requests', async () => {
  const state = fixture();
  const firstToken = await inviteCustomer(state, '3-months', 'buyer@example.com', 'First Seller');
  state.dependencies.getEmployeeSession = async () => ({
    email: 'other@primelinedist.com', resource: 'catalog-pdf', expiresAt: state.now + 60000
  });
  const secondToken = await createLegacyInvitation(state, 'permanent', 'buyer@example.com', 'other@primelinedist.com', 'Second Seller');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token: firstToken, purpose: 'invite' }));
  const second = await redeem(makeEvent('POST', { token: secondToken, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(firstToken)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const before = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  let release;
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendRecoveryEmail: async message => { messages.push(message); entered(); await gate; return { status: 'accepted' }; }
  });
  const payload = resetPayload(before.id, true);
  const firstRequest = admin(makeEvent('POST', payload));
  await waiting;
  const duplicate = await admin(makeEvent('POST', payload));
  assert.equal(responseBody(duplicate).emailStatus, 'pending');
  assert.equal(messages.length, 1);
  release();
  assert.equal(responseBody(await firstRequest).emailStatus, 'accepted');
  assert.equal(responseBody(await admin(makeEvent('POST', payload))).emailStatus, 'accepted');
  assert.equal((await admin(makeEvent('POST', { ...payload, sendLink: false }))).statusCode, 409);

  const after = await state.stores.grants.get(`grant:${before.id}`, { type: 'json' });
  assert.equal(after.deviceVersion, 1);
  assert.equal(after.deviceResetAudit.length, 1);
  assert.equal(after.email, before.email);
  assert.equal(after.invitationId, before.invitationId);
  assert.equal(after.sharedBy, before.sharedBy);
  assert.equal(after.expiresAt, before.expiresAt);
  const sessionCookies = response => response.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pdf = createCatalogGuestPdfHandler(state.dependencies);
  assert.equal((await pdf(makeEvent('GET', undefined, sessionCookies(first)))).statusCode, 401);
  assert.equal((await pdf(makeEvent('GET', undefined, sessionCookies(second)))).statusCode, 200);
  assert.equal(messages[0].to, before.email);
  assert.match(messages[0].subject, /reset/);
  assert.match(messages[0].html, /Logo1500.png/);
  const resetCopies = state.notifications.filter(copy => copy.subject?.includes('Catalog access reset'));
  assert.deepEqual(resetCopies.map(copy => copy.to).sort(), [ADMIN_EMAIL, before.sharedBy].sort());
  assert.ok(resetCopies.every(copy => !/#verify=/.test(copy.text + copy.html)));
  assert.match(messages[0].text, /First Seller/);
  assert.doesNotMatch(messages[0].text, /Second Seller/);
  const verification = emailToken(messages[0], 'verify');
  const deviceCookie = first.multiValueHeaders['Set-Cookie'][1].split(';')[0];
  const recovered = await redeem(makeEvent('POST', { token: verification, purpose: 'verify' }, deviceCookie));
  assert.equal(recovered.statusCode, 200);
  assert.equal(responseBody(recovered).sharedBy, before.sharedBy);
  assert.equal(responseBody(recovered).expiresAt, before.expiresAt);

  const rows = responseBody(await admin(makeEvent('GET'))).entries;
  const row = rows.find(item => item.id === before.id);
  assert.equal(row.resetCount, 1);
  assert.equal(Object.hasOwn(row, 'resetHistory'), false);
  const snapshot = await state.stores.index.get('snapshot', { type: 'json' });
  assert.equal(Object.hasOwn(snapshot.rows.find(item => item.id === before.id), 'resetHistory'), false);
  const history = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { history: before.id } })).resetHistory;
  assert.equal(history[0].emailStatus, 'accepted');
  assert.equal(history[0].emailStatusAt, state.now);
  assert.equal(history[0].previousDeviceCount, null);
  assert.equal(JSON.stringify(history).includes(payload.operationId), false);
  assert.equal(JSON.stringify(history).includes(verification), false);
  assert.equal(JSON.stringify(history).includes('deviceHashes'), false);
  const otherAdmin = createCatalogGuestAdminHandler({
    ...state.dependencies, getSellerSession: sellerSession('other@primelinedist.com')
  });
  const otherRows = responseBody(await otherAdmin(sellerEvent('GET'))).entries;
  assert.equal(otherRows.some(item => item.id === before.id), false);
  assert.equal(Object.hasOwn(otherRows[0], 'resetHistory'), false);
  assert.equal((await otherAdmin(sellerEvent('GET', undefined, { history: before.id }))).statusCode, 403);
  assert.equal((await otherAdmin(sellerEvent('POST', resetPayload(before.id, true)))).statusCode, 404);
});

test('reset only is idempotent under concurrent requests and never sends email', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  let emailsSent = 0;
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendRecoveryEmail: async () => { emailsSent++; return { status: 'accepted' }; }
  });
  const payload = resetPayload(grant.id);
  const responses = await Promise.all(Array.from({ length: 5 }, () => admin(makeEvent('POST', payload))));
  assert.ok(responses.every(response => response.statusCode === 200));
  assert.ok(responses.every(response => responseBody(response).emailStatus === 'not_requested'));
  const saved = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.equal(saved.deviceVersion, 1);
  assert.equal(saved.deviceResetAudit.length, 1);
  assert.equal(emailsSent, 0);
});

test('reset email failures and uncertain results remain separate from the successful reset', async () => {
  for (const status of ['failed', 'unknown']) {
    const state = fixture();
    const token = await inviteCustomer(state);
    await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
    const grant = JSON.parse([...state.stores.grants.data.values()][0]);
    let message;
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
      sendRecoveryEmail: async value => { message = value; return { status }; }
    });
    const payload = resetPayload(grant.id, true);
    const response = await admin(makeEvent('POST', payload));
    assert.equal(response.statusCode, 200);
    assert.equal(responseBody(response).devicesReset, true);
    assert.equal(responseBody(response).emailStatus, status);
    assert.equal(responseBody(await admin(makeEvent('POST', payload))).emailStatus, status);
    const saved = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
    assert.equal(saved.deviceResetAudit.length, 1);
    assert.equal(saved.deviceResetAudit[0].emailStatus, status);
    const verify = emailToken(message, 'verify');
    const pointer = await state.stores.verifications.get(`token:${hashToken(verify)}`, { type: 'json' });
    assert.equal(Boolean(pointer), status === 'unknown');
  }
});

test('deletion during recovery preserves the reset outcome without restoring access', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  let release;
  let entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let message;
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendRecoveryEmail: async value => { message = value; entered(); await gate; return { status: 'accepted' }; }
  });
  const resetting = admin(makeEvent('POST', resetPayload(grant.id, true)));
  await waiting;
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id: grant.id }))).deleted, 1);
  release();
  assert.equal(responseBody(await resetting).emailStatus, 'accepted');
  const marker = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.equal(marker.status, 'deleted');
  assert.equal(marker.email, undefined);
  assert.equal(marker.deviceResetAudit[0].emailStatus, 'accepted');
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token: emailToken(message, 'verify'), purpose: 'verify' })
  )).statusCode, 401);
});

test('Resend acceptance, rejection and ambiguous failures are distinguished with an idempotency key', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'mock-key';
  const message = { to: 'buyer@example.com', subject: 'Test', text: 'Test', html: '<p>Test</p>' };
  try {
    for (const [status, expected] of [[200, 'accepted'], [400, 'failed'], [500, 'unknown'], [409, 'unknown']]) {
      globalThis.fetch = async (_url, options) => {
        assert.equal(options.headers['Idempotency-Key'], 'catalog-reset/test');
        return { ok: status === 200, status };
      };
      assert.equal((await sendGuestEmailWithResult(message, 'catalog-reset/test')).status, expected);
    }
    globalThis.fetch = async () => { throw new Error('test network failure'); };
    assert.equal((await sendGuestEmailWithResult(message, 'catalog-reset/test')).status, 'unknown');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  }
});

test('concurrent devices are unrestricted and session invalidation prevents stale authorization', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222',
    '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
  const results = await Promise.all(ids.map(id => redeem(makeEvent('POST', { token, purpose: 'invite' }, `${GUEST_DEVICE_COOKIE}=${id}`))));
  assert.equal(results.filter(result => result.statusCode === 200).length, 4);
  assert.equal((await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' })).deviceHashes.length, 0);

  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 200);
  let release;
  let entered;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  const original = state.stores.grants.setJSON;
  let blocked = false;
  state.stores.grants.setJSON = async (key, value, options) => {
    if (!blocked && value.deviceVersion === 1 && options?.onlyIfMatch) {
      blocked = true;
      entered();
      await gate;
    }
    return original(key, value, options);
  };
  const stale = redeem(makeEvent('POST', { token, purpose: 'invite' }, `${GUEST_DEVICE_COOKIE}=${ids[0]}`));
  await waiting;
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 200);
  release();
  assert.equal((await stale).statusCode, 409);
  const final = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.deepEqual(final.deviceHashes, []);
  assert.equal(final.deviceVersion, 2);
  assert.equal(final.deviceResetAudit.length, 2);
  assert.equal((await admin(makeEvent('POST', { action: 'revoke', grantId: grant.id }))).statusCode, 200);
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 409);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }, `${GUEST_DEVICE_COOKIE}=${ids[0]}`))).statusCode, 401);
});

test('one-use verification is atomic and session failures leave the link reusable', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
  await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: 'buyer@example.com' }));
  const verification = emailToken(state.emails.at(-1), 'verify');
  const legacyPointer = await state.stores.verifications.get(`token:${hashToken(verification)}`,{type:'json'});
  const legacyKey = `verification:${legacyPointer.grantId}:${hashToken(verification)}`;
  await state.stores.verifications.setJSON(legacyKey,{...(await state.stores.verifications.get(legacyKey,{type:'json'})),expiresAt:state.now+900000});
  const cookies = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    .map(id => `${GUEST_DEVICE_COOKIE}=${id}`);
  const failure = createCatalogGuestRedeemHandler({
    ...state.dependencies, createSession: async () => { throw new Error('test failure'); }
  });
  assert.equal((await failure(makeEvent('POST', { token: verification, purpose: 'verify' }, cookies[0]))).statusCode, 503);
  const results = await Promise.all(cookies.map(cookie => redeem(makeEvent('POST', { token: verification, purpose: 'verify' }, cookie))));
  assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409]);
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  assert.equal(grant.deviceHashes.length, 0);
});

test('concurrent first redemption and revocation cannot overwrite grant changes', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const cookies = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    .map(id => `${GUEST_DEVICE_COOKIE}=${id}`);
  const responses = await Promise.all(cookies.map(cookie => redeem(makeEvent('POST', { token, purpose: 'invite' }, cookie))));
  assert.deepEqual(responses.map(result => result.statusCode), [200, 200]);
  const grant = JSON.parse([...state.stores.grants.data.values()][0]);
  assert.equal(grant.deviceHashes.length, 0);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  let release;
  let entered;
  const gate = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { entered = resolve; });
  const original = state.stores.grants.setJSON;
  let blocked = false;
  state.stores.grants.setJSON = async (key, value, options) => {
    if (!blocked && value.revokedAt && options?.onlyIfMatch) {
      blocked = true;
      entered();
      await gate;
    }
    return original(key, value, options);
  };
  const revoke = admin(makeEvent('POST', { action: 'revoke', grantId: grant.id }));
  await waiting;
  assert.equal((await admin(makeEvent('POST', resetPayload(grant.id)))).statusCode, 200);
  release();
  assert.equal((await revoke).statusCode, 200);
  const final = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.ok(final.revokedAt);
  assert.equal(final.deviceVersion, 1);
  assert.equal(final.deviceResetAudit.length, 1);
  assert.equal(final.expiresAt, grant.expiresAt);
});

test('Netlify Blobs conditional grant update retries a real SDK conflict', async () => {
  const { getStore } = await import('@netlify/blobs');
  let version = 1;
  let stored = { status: 'active', expiresAt: null, deviceHashes: [] };
  let puts = 0;
  const store = getStore({
    name: 'guest-grant-test', siteID: 'test', token: 'test', consistency: 'strong',
    edgeURL: 'https://example.invalid', uncachedEdgeURL: 'https://example.invalid',
    fetch: async (_url, options) => {
      if (options.method === 'get') {
        return new Response(JSON.stringify(stored), { status: 200, headers: { etag: `"${version}"` } });
      }
      assert.equal(options.method, 'put');
      puts++;
      if (puts === 1) {
        stored = { ...stored, sharedBy: 'sales@example.com' };
        version++;
      }
      if (options.headers['if-match'] !== `"${version}"`) return new Response(null, { status: 412 });
      stored = JSON.parse(options.body);
      version++;
      return new Response(null, { status: 200, headers: { etag: `"${version}"` } });
    }
  });
  const result = await updateGuestGrant(store, 'grant', async grant => ({ grant: { ...grant, deviceVersion: 1 } }));
  assert.equal(puts, 2);
  assert.equal(result.grant.sharedBy, 'sales@example.com');
  assert.equal(stored.deviceVersion, 1);
});

test('invitation opens automatically, preparing fresh browser cookies only once', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      hidden: true, listeners: {}, classList: { toggle() {} },
      addEventListener(type, handler) { this.listeners[type] = handler; },
      querySelector() { return { textContent: '' }; }
    });
    return elements.get(selector);
  };
  const requests = [];
  let fragmentRemoved = false;
  const context = {
    document: { querySelector: element },
    location: { hash: `#invite=${'a'.repeat(43)}`, pathname: '/catalog-pdf/guest/', search: '' },
    history: { replaceState() { fragmentRemoved = true; } },
    URLSearchParams, setTimeout: () => 1, clearTimeout() {},
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (url.endsWith('/redeem')) {
        assert.equal(fragmentRemoved, true);
        assert.equal(JSON.parse(options.body).purpose, 'invite');
        if (requests.filter(request => request.url.endsWith('/redeem')).length === 1) return { status: 428 };
        return { status: 200, ok: true, json: async () => ({
          authenticated: true, resource: 'catalog-guest', expiresAt: null, sharedBy: 'seller@primelinedist.com'
        }) };
      }
      return { status: 200, ok: true };
    }
  };
  const script = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8')
    .replace('initialize();', 'globalThis.guestInitialization = initialize();');
  runInNewContext(script, context);
  await context.guestInitialization;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.filter(request => request.url.endsWith('/redeem')).length, 2);
  assert.equal(requests.filter(request => request.url.endsWith('/pdf')).length, 1);
  assert.equal(requests.some(request => request.url.endsWith('/session') || request.url.endsWith('/request-link')), false);
  assert.equal(element('#guestLinkPanel').hidden, true);
  assert.equal(element('#retryGuestInvitation').hidden, true);
  assert.equal(element('#guestViewer').hidden, false);
  assert.equal(element('#guestInviterEmail').textContent, 'seller@primelinedist.com');
});

test('failed automatic invitation redemption shows the error and allows a guarded retry', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      hidden: true, listeners: {}, classList: { toggle() {} },
      addEventListener(type, handler) { this.listeners[type] = handler; },
      querySelector() { return { textContent: '' }; }
    });
    return elements.get(selector);
  };
  let requests = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const context = {
    document: { querySelector: element },
    location: { hash: `#invite=${'a'.repeat(43)}`, pathname: '/catalog-pdf/guest/', search: '' },
    history: { replaceState() {} }, URLSearchParams, setTimeout: () => 1, clearTimeout() {},
    fetch: async url => {
      assert.equal(url, '/api/catalog/guest/redeem');
      requests++;
      if (requests === 1) return { status: 401, ok: false, json: async () => ({ error: 'This catalog access has expired or been revoked.' }) };
      await pending;
      return { status: 401, ok: false, json: async () => ({ error: 'This catalog access has expired or been revoked.' }) };
    }
  };
  const script = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8')
    .replace('initialize();', 'globalThis.guestInitialization = initialize();');
  runInNewContext(script, context);
  await context.guestInitialization;
  assert.match(element('#guestStatus').textContent, /expired or been revoked/);
  assert.equal(element('#guestLinkPanel').hidden, true);
  assert.equal(element('#retryGuestInvitation').hidden, false);
  const first = element('#retryGuestInvitation').listeners.click();
  await element('#retryGuestInvitation').listeners.click();
  assert.equal(requests, 2);
  release();
  await first;
  assert.match(element('#guestStatus').textContent, /expired or been revoked/);
  assert.equal(element('#guestViewer').hidden, true);
});

test('single-use verification links still require confirmation and guard against duplicate clicks', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      hidden: true, listeners: {}, classList: { toggle() {} },
      addEventListener(type, handler) { this.listeners[type] = handler; },
      querySelector() { return { textContent: '' }; }
    });
    return elements.get(selector);
  };
  let requests = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const context = {
    document: { querySelector: element },
    location: { hash: `#verify=${'b'.repeat(43)}`, pathname: '/catalog-pdf/guest/', search: '' },
    history: { replaceState() {} }, URLSearchParams, setTimeout: () => 1, clearTimeout() {},
    fetch: async (url, options) => {
      if (url.endsWith('/pdf')) return { ok: true };
      requests++;
      assert.equal(JSON.parse(options.body).purpose, 'verify');
      if (JSON.parse(options.body).automatic) return { status: 409, ok: false, json: async () => ({ code: 'confirmation_required' }) };
      await pending;
      return { status: 200, ok: true, json: async () => ({ authenticated: true, resource: 'catalog-guest', expiresAt: null }) };
    }
  };
  const script = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8')
    .replace('initialize();', 'globalThis.guestInitialization = initialize();');
  runInNewContext(script, context);
  await context.guestInitialization;
  assert.equal(requests, 1);
  assert.equal(element('#guestLinkPanel').hidden, false);
  const first = element('#openGuestCatalog').listeners.click();
  await element('#openGuestCatalog').listeners.click();
  assert.equal(requests, 2);
  release();
  await first;
  assert.equal(element('#guestViewer').hidden, false);
});

test('new unopened invitations do not expire; old temporary pending invitations retain their deadlines', async () => {
  const validState = fixture();
  const validToken = await inviteCustomer(validState);
  validState.setNow(validState.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const stillValid = await createCatalogGuestRedeemHandler(validState.dependencies)(
    makeEvent('POST', { token: validToken, purpose: 'invite' })
  );
  assert.equal(stillValid.statusCode, 200);

  const expiredState = fixture();
  const expiredToken = await createLegacyInvitation(expiredState, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  expiredState.setNow(expiredState.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const expired = await createCatalogGuestRedeemHandler(expiredState.dependencies)(
    makeEvent('POST', { token: expiredToken, purpose: 'invite' })
  );
  assert.equal(expired.statusCode, 401);
  assert.equal(expiredState.claims.data.size, 0);
  assert.equal(expiredState.stores.grants.data.size, 0);
});

test('an invitation with exhausted legacy slots works repeatedly in fresh browsers and incognito', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  const invitation = (await state.stores.invitations.get(
    `invitation:${(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' })).invitationId}`,
    { type: 'json' }
  ));
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  grant.deviceHashes = ['old-one', 'old-two', 'old-three'];
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  assert.equal(first.statusCode, 200);
  const sessionHandler = createCatalogGuestSessionHandler(state.dependencies);
  for (let i = 0; i < 10; i++) {
    const request = makeEvent('POST', { token, purpose: 'invite' });
    delete request.headers.cookie;
    const preparation = await redeem(request);
    assert.equal(preparation.statusCode, 428);
    request.headers.cookie = preparation.multiValueHeaders['Set-Cookie'][0].split(';')[0];
    const opened = await redeem(request);
    assert.equal(opened.statusCode, 200);
    assert.equal(responseBody(opened).expiresAt, grant.expiresAt);
    assert.equal(responseBody(opened).sharedBy, grant.sharedBy);
    const cookies = opened.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
    assert.equal((await sessionHandler(makeEvent('GET', undefined, cookies))).statusCode, 200);
    assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
    assert.equal((await redeem(request)).statusCode, 200);
  }
  const after = await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' });
  assert.deepEqual(after, grant);
  assert.equal(state.stores.sessions.data.size, 21);
  const firstCookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  assert.equal((await sessionHandler(makeEvent('GET', undefined, firstCookies))).statusCode, 200);
  await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: grant.email }));
  const verification = emailToken(state.emails.at(-1), 'verify');
  const freshDevice = `${GUEST_DEVICE_COOKIE}=${randomUUID()}`;
  assert.equal((await redeem(makeEvent('POST', { token: verification, purpose: 'verify' }, freshDevice))).statusCode, 200);
  assert.deepEqual((await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' })).deviceHashes, grant.deviceHashes);
});

test('reused invitation expires with the authorized access period', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '7-days');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  assert.equal(first.statusCode, 200);

  state.setNow(state.now + 7 * 24 * 60 * 60 * 1000 + 1);
  const expired = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  assert.equal(expired.statusCode, 401);
  assert.match(responseBody(expired).error, /expired or been revoked/i);
});

test('an expired session requires the original invitation or verified email, not just the device', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '3-months');
  const redeemed = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' })
  );
  const deviceCookie = redeemed.multiValueHeaders['Set-Cookie'][1].split(';')[0];
  const invitation = (await state.stores.invitations.get(
    `invitation:${(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' })).invitationId}`,
    { type: 'json' }
  ));
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });

  state.setNow(state.now + GUEST_SESSION_LIFETIME_SECONDS * 1000 + 1000);
  const sessionHandler = createCatalogGuestSessionHandler(state.dependencies);
  assert.equal((await sessionHandler(makeEvent('GET', undefined, deviceCookie))).statusCode, 401);
  const refreshed = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' }, deviceCookie)
  );
  assert.equal(refreshed.statusCode, 200);
  assert.equal(responseBody(refreshed).expiresAt, grant.expiresAt);
  const refreshedCookie = refreshed.multiValueHeaders['Set-Cookie'].map(cookie => cookie.split(';')[0]).join('; ');
  const viewerAccess = await createCatalogGuestPdfHandler(state.dependencies)(
    makeEvent('GET', undefined, refreshedCookie)
  );
  assert.equal(viewerAccess.statusCode, 200);
});

test('shared devices cannot recover another customer after missing, invalid, expired or revoked sessions', async () => {
  const state = fixture();
  const firstToken = await inviteCustomer(state, '3-months', 'alice@example.com', 'Alice Seller');
  state.dependencies.getEmployeeSession = async () => ({
    email: 'other@primelinedist.com', resource: 'catalog-pdf', expiresAt: state.now + 60000
  });
  const secondToken = await inviteCustomer(state, 'permanent', 'bob@example.com', 'Bob Seller');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token: firstToken, purpose: 'invite' }));
  const second = await redeem(makeEvent('POST', { token: secondToken, purpose: 'invite' }));
  const cookie = response => response.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const firstCookie = cookie(first);
  const secondCookie = cookie(second);
  const deviceCookie = first.multiValueHeaders['Set-Cookie'][1].split(';')[0];
  const sessionHandler = createCatalogGuestSessionHandler(state.dependencies);
  const transfer = createCatalogGuestTransferHandler({ ...state.dependencies, getSigningSecret: () => transferSecret });
  for (const [cookies, customer, salesperson] of [
    [firstCookie, 'alice@example.com', 'sales@primelinedist.com'],
    [secondCookie, 'bob@example.com', 'other@primelinedist.com']
  ]) {
    assert.equal((await sessionHandler(makeEvent('GET', undefined, cookies))).statusCode, 200);
    const response = await transfer(makeEvent('POST', undefined, cookies));
    const payload = JSON.parse(Buffer.from(responseBody(response).credential.split('.')[1], 'base64url'));
    assert.equal(payload.customerEmail, customer);
    assert.equal(payload.sharedBy, salesperson);
  }
  for (const cookies of [deviceCookie, `${deviceCookie}; __Host-pl-guest-catalog-session=invalid`]) {
    assert.equal((await sessionHandler(makeEvent('GET', undefined, cookies))).statusCode, 401);
    assert.equal((await transfer(makeEvent('POST', undefined, cookies))).statusCode, 401);
  }

  const firstSessionId = firstCookie.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
  const firstSession = await state.stores.sessions.get(`session:${firstSessionId}`, { type: 'json' });
  const firstGrant = await state.stores.grants.get(`grant:${firstSession.grantId}`, { type: 'json' });
  await state.stores.grants.setJSON(`grant:${firstGrant.id}`, { ...firstGrant, status: 'revoked', revokedAt: state.now });
  assert.equal((await sessionHandler(makeEvent('GET', undefined, firstCookie))).statusCode, 401);
  assert.equal((await transfer(makeEvent('POST', undefined, firstCookie))).statusCode, 401);
  assert.equal((await sessionHandler(makeEvent('GET', undefined, secondCookie))).statusCode, 200);
  await state.stores.grants.delete(`grant:${firstGrant.id}`);
  assert.equal((await sessionHandler(makeEvent('GET', undefined, firstCookie))).statusCode, 401);

  state.setNow(state.now + GUEST_SESSION_LIFETIME_SECONDS * 1000 + 1);
  assert.equal((await sessionHandler(makeEvent('GET', undefined, secondCookie))).statusCode, 401);
  assert.equal((await sessionHandler(makeEvent('GET', undefined, deviceCookie))).statusCode, 401);
  assert.equal((await transfer(makeEvent('POST', undefined, secondCookie))).statusCode, 401);
});

test('email recovery offers an explicit link for each salesperson and preserves the selected grant', async () => {
  const state = fixture();
  const firstToken = await inviteCustomer(state, '3-months', 'buyer@example.com', 'First Seller');
  state.dependencies.getEmployeeSession = async () => ({
    email: 'other@primelinedist.com', resource: 'catalog-pdf', expiresAt: state.now + 60000
  });
  const secondToken = await createLegacyInvitation(state, 'permanent', 'buyer@example.com', 'other@primelinedist.com', 'Second Seller');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  await redeem(makeEvent('POST', { token: firstToken, purpose: 'invite' }));
  await redeem(makeEvent('POST', { token: secondToken, purpose: 'invite' }));
  const invitations = await Promise.all([firstToken, secondToken].map(async token => {
    const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
    return state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  }));
  const response = await createCatalogGuestRequestLinkHandler(state.dependencies)(
    makeEvent('POST', { email: 'Buyer@Example.com' })
  );
  assert.equal(response.statusCode, 202);
  const message = state.emails.at(-1);
  assert.match(message.text, /First Seller.*sales@primelinedist\.com/);
  assert.match(message.text, /Second Seller.*other@primelinedist\.com/);
  assert.match(message.html, /Logo1500.png/);
  const copies = state.notifications.filter(copy => copy.subject?.includes('Catalog recovery link requested'));
  assert.deepEqual(copies.map(copy => copy.to).sort(), [ADMIN_EMAIL, 'sales@primelinedist.com', 'other@primelinedist.com'].sort());
  for (const copy of copies) {
    assert.doesNotMatch(copy.text + copy.html, /#verify=/);
    assert.match(copy.html, /Logo1500.png/);
    assert.match(copy.text, /requester identity not verified/);
  }
  assert.doesNotMatch(copies.find(copy => copy.to === 'sales@primelinedist.com').text, /Second Seller/);
  assert.doesNotMatch(copies.find(copy => copy.to === 'other@primelinedist.com').text, /First Seller/);
  for (const invitation of invitations) assert.ok(message.text.includes(invitation.id));
  const tokens = [...message.text.matchAll(/#verify=([A-Za-z0-9_-]{43})/g)].map(match => match[1]);
  assert.equal(tokens.length, 2);
  const transfer = createCatalogGuestTransferHandler({ ...state.dependencies, getSigningSecret: () => transferSecret });
  for (const token of tokens) {
    const pointer = await state.stores.verifications.get(`token:${hashToken(token)}`, { type: 'json' });
    const invitation = invitations.find(item => item.grantId === pointer.grantId);
    assert.ok(invitation);
    const recovered = await redeem(makeEvent('POST', { token, purpose: 'verify' }));
    assert.equal(recovered.statusCode, 200);
    const cookies = recovered.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
    const id = cookies.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
    const session = await state.stores.sessions.get(`session:${id}`, { type: 'json' });
    const grant = await state.stores.grants.get(`grant:${session.grantId}`, { type: 'json' });
    assert.equal(grant.id, invitation.grantId);
    assert.equal(grant.invitationId, invitation.id);
    assert.equal(grant.expiresAt, invitation.expiresAt);
    assert.equal(grant.sharedBy, invitation.sharedBy);
    const signed = await transfer(makeEvent('POST', undefined, cookies));
    const claims = JSON.parse(Buffer.from(responseBody(signed).credential.split('.')[1], 'base64url'));
    assert.equal(claims.customerEmail, invitation.customerEmail);
    assert.equal(claims.sharedBy, invitation.sharedBy);
  }
});

test('a verification link cannot fall through to another grant after its invitation is revoked or deleted', async () => {
  for (const action of ['revoke', 'delete']) {
    const state = fixture();
    const firstToken = await inviteCustomer(state, '3-months');
    state.dependencies.getEmployeeSession = async () => ({
      email: 'other@primelinedist.com', resource: 'catalog-pdf', expiresAt: state.now + 60000
    });
    const secondToken = await createLegacyInvitation(state, 'permanent', 'buyer@example.com', 'other@primelinedist.com', 'Second Seller');
    const redeem = createCatalogGuestRedeemHandler(state.dependencies);
    await redeem(makeEvent('POST', { token: firstToken, purpose: 'invite' }));
    await redeem(makeEvent('POST', { token: secondToken, purpose: 'invite' }));
    const pointer = await state.stores.invitations.get(`token:${hashToken(firstToken)}`, { type: 'json' });
    const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
    await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: 'buyer@example.com' }));
    const tokens = [...state.emails.at(-1).text.matchAll(/#verify=([A-Za-z0-9_-]{43})/g)].map(match => match[1]);
    const pairs = await Promise.all(tokens.map(async token => ({
      token, pointer: await state.stores.verifications.get(`token:${hashToken(token)}`, { type: 'json' })
    })));
    const selected = pairs.find(pair => pair.pointer.grantId === invitation.grantId);
    const other = pairs.find(pair => pair.pointer.grantId !== invitation.grantId);
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
    });
    const request = action === 'revoke'
      ? { action, grantId: invitation.grantId }
      : { action, recordType: 'grant', id: invitation.grantId };
    assert.equal((await admin(makeEvent('POST', request))).statusCode, 200);
    assert.equal((await redeem(makeEvent('POST', { token: selected.token, purpose: 'verify' }))).statusCode, 401);
    const recovered = await redeem(makeEvent('POST', { token: other.token, purpose: 'verify' }));
    assert.equal(recovered.statusCode, 200);
    assert.equal(responseBody(recovered).sharedBy, 'other@primelinedist.com');
  }
});

test('permanent grants create only seven-day browser sessions and remain revocable', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, 'permanent');
  const response = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'invite' })
  );
  assert.equal(response.statusCode, 200);
  const cookie = response.multiValueHeaders['Set-Cookie'][0];
  assert.match(cookie, new RegExp(`Max-Age=${GUEST_SESSION_LIFETIME_SECONDS}`));
  const sessionId = cookie.match(/__Host-pl-guest-catalog-session=([^;]+)/)?.[1];
  const session = await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${session.grantId}`, { type: 'json' });
  assert.equal(grant.expiresAt, null);
  assert.equal(session.expiresAt, state.now + GUEST_SESSION_LIFETIME_SECONDS * 1000);

  const adminHandler = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: 'pietro@primelinedist.com' } })
  });
  const revoke = await adminHandler(makeEvent('POST', { action: 'revoke', grantId: grant.id }));
  assert.equal(revoke.statusCode, 200);
  const sessionResponse = await createCatalogGuestSessionHandler(state.dependencies)(
    makeEvent('GET', undefined, cookie.split(';')[0])
  );
  assert.equal(sessionResponse.statusCode, 401);
});

test('expired guest browser sessions are deleted while grants remain independent', async () => {
  const state = fixture();
  const grant = {
    id: '98bd32e1-9af0-42fd-a1e8-a966e3d4579d',
    email: 'buyer@example.com',
    duration: 'permanent',
    createdAt: state.now,
    expiresAt: null,
    revokedAt: null,
    status: 'active'
  };
  const sessionId = 'c184cbba-94d8-4c8f-a565-ec2c149b8bd9';
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  await state.stores.sessions.setJSON(`session:${sessionId}`, {
    email: grant.email,
    grantId: grant.id,
    resource: 'catalog-guest',
    createdAt: state.now - 10_000,
    expiresAt: state.now - 1
  });
  const response = await createCatalogGuestSessionHandler(state.dependencies)(
    makeEvent('GET', undefined, `__Host-pl-guest-catalog-session=${sessionId}`)
  );
  assert.equal(response.statusCode, 401);
  assert.equal(await state.stores.sessions.get(`session:${sessionId}`), null);
  assert.ok(await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' }));
});

test('active guests can request a reusable verification link without extending the grant', async () => {
  const state = fixture();
  const grant = {
    id: '98bd32e1-9af0-42fd-a1e8-a966e3d4579d',
    email: 'buyer@example.com',
    duration: '7-days',
    createdAt: state.now - 1000,
    expiresAt: state.now + 6 * 24 * 60 * 60 * 1000,
    revokedAt: null,
    status: 'active'
  };
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);

  const request = await createCatalogGuestRequestLinkHandler(state.dependencies)(
    makeEvent('POST', { email: 'Buyer@Example.com' })
  );
  assert.equal(request.statusCode, 202);
  assert.equal(state.emails.length, 1);
  const token = emailToken(state.emails[0], 'verify');
  const redeemed = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'verify' })
  );
  assert.equal(redeemed.statusCode, 200);
  assert.equal(responseBody(redeemed).expiresAt, grant.expiresAt);
  assert.equal((await state.stores.grants.get(`grant:${grant.id}`, { type: 'json' })).expiresAt, grant.expiresAt);

  const replay = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token, purpose: 'verify' })
  );
  assert.equal(replay.statusCode, 200);
});

test('verification requests do not send links for unknown or expired grants', async () => {
  const state = fixture();
  const response = await createCatalogGuestRequestLinkHandler(state.dependencies)(
    makeEvent('POST', { email: 'unknown@example.com' })
  );
  assert.equal(response.statusCode, 202);
  assert.equal(state.emails.length, 0);
});

test('guest PDF endpoint returns the existing public catalog URL only after session validation', async () => {
  const state = fixture();
  const response = await createCatalogGuestPdfHandler({
    validateSession: async () => ({ session: {}, grant: {} })
  })(makeEvent('GET'));
  assert.equal(response.statusCode, 200);
  assert.equal(responseBody(response).url, CATALOG_PUBLIC_URL);

  const denied = await createCatalogGuestPdfHandler({
    validateSession: async () => null
  })(makeEvent('GET'));
  assert.equal(denied.statusCode, 401);
});

const transferSecret = 'test-only-transfer-signing-secret-123456789';

const createTransferFixture = async (duration = '7-days') => {
  const state = fixture();
  const invitationToken = await inviteCustomer(state, duration);
  const redeemed = await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { token: invitationToken, purpose: 'invite' })
  );
  const cookies = redeemed.multiValueHeaders['Set-Cookie'].map((cookie) => cookie.split(';')[0]).join('; ');
  const sessionId = cookies.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
  const session = await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${session.grantId}`, { type: 'json' });
  const transfer = createCatalogGuestTransferHandler({
    ...state.dependencies,
    getSigningSecret: () => transferSecret
  });
  return { state, invitationToken, cookies, grant, transfer };
};

test('guest transfer signs the validated grant identity, not request data', async () => {
  const { state, grant, invitationToken, cookies, transfer } = await createTransferFixture();
  const event = makeEvent('POST', { customerEmail: 'other@example.com', sharedBy: 'other@primelinedist.com', pdfGrantId: randomUUID() }, cookies);
  const response = await transfer(event);
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(response.headers['Referrer-Policy'], 'no-referrer');

  const credential = responseBody(response).credential;
  const [headerPart, payloadPart, signature] = credential.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(headerPart, 'base64url')), { alg: 'HS256', typ: 'JWT' });
  assert.equal(signature, createHmac('sha256', transferSecret).update(`${headerPart}.${payloadPart}`).digest('base64url'));
  const claims = JSON.parse(Buffer.from(payloadPart, 'base64url'));
  assert.equal(claims.customerEmail, 'buyer@example.com');
  assert.equal(claims.sharedBy, 'sales@primelinedist.com');
  assert.equal(claims.pdfGrantId, grant.id);
  assert.equal(claims.pdfGrantExpiresAt, Math.floor(grant.expiresAt / 1000));
  assert.equal(claims.source, 'pdf_catalog_share');
  assert.equal(claims.iss, 'https://primelinedist.com');
  assert.equal(claims.aud, 'https://catalog.primelinedist.com');
  assert.equal(claims.iat, Math.floor(state.now / 1000));
  assert.equal(claims.exp, claims.iat + 300);
  assert.match(claims.jti, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(JSON.stringify(claims).includes(invitationToken), false);
  assert.equal(JSON.stringify(claims).includes(cookies), false);

  const next = responseBody(await transfer(event)).credential;
  assert.notEqual(JSON.parse(Buffer.from(next.split('.')[1], 'base64url')).jti, claims.jti);
});

test('guest transfer expiration is capped by finite grants and five minutes for permanent grants', async () => {
  const finite = await createTransferFixture();
  finite.grant.expiresAt = finite.state.now + 74_999;
  await finite.state.stores.grants.setJSON(`grant:${finite.grant.id}`, finite.grant);
  const response = await finite.transfer(makeEvent('POST', undefined, finite.cookies));
  const claims = JSON.parse(Buffer.from(responseBody(response).credential.split('.')[1], 'base64url'));
  assert.equal(claims.exp, Math.floor(finite.grant.expiresAt / 1000));
  assert.ok(claims.exp * 1000 <= finite.grant.expiresAt);
  assert.ok(claims.exp - claims.iat <= 300);

  const permanent = await createTransferFixture('permanent');
  const permanentResponse = await permanent.transfer(makeEvent('POST', undefined, permanent.cookies));
  const permanentClaims = JSON.parse(Buffer.from(responseBody(permanentResponse).credential.split('.')[1], 'base64url'));
  assert.equal(permanentClaims.exp - permanentClaims.iat, 300);
  assert.equal(permanentClaims.pdfGrantExpiresAt, null);

  finite.state.setNow(finite.grant.expiresAt - 500);
  assert.equal((await finite.transfer(makeEvent('POST', undefined, finite.cookies))).statusCode, 401);
  finite.state.setNow(finite.grant.expiresAt);
  assert.equal((await finite.transfer(makeEvent('POST', undefined, finite.cookies))).statusCode, 401);
});

test('guest transfer rejects missing sessions, expired or revoked grants, and wrong devices', async () => {
  const { state, grant, cookies, transfer } = await createTransferFixture();
  assert.equal((await transfer(makeEvent('POST'))).statusCode, 401);
  assert.equal((await transfer(makeEvent('POST', undefined, cookies.split('; ')[0]))).statusCode, 401);

  grant.revokedAt = state.now;
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  assert.equal((await transfer(makeEvent('POST', undefined, cookies))).statusCode, 401);

  grant.revokedAt = null;
  grant.expiresAt = state.now - 1;
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  assert.equal((await transfer(makeEvent('POST', undefined, cookies))).statusCode, 401);
});

test('guest transfer rejects cross-origin requests and unavailable signer or inviter details', async () => {
  const { state, grant, cookies, transfer } = await createTransferFixture();
  assert.equal((await transfer(makeEvent('GET', undefined, cookies))).statusCode, 405);
  const crossOrigin = makeEvent('POST', undefined, cookies);
  crossOrigin.headers.origin = 'https://example.com';
  assert.equal((await transfer(crossOrigin)).statusCode, 403);

  const unconfigured = createCatalogGuestTransferHandler({
    ...state.dependencies,
    getSigningSecret: () => ''
  });
  assert.equal((await unconfigured(makeEvent('POST', undefined, cookies))).statusCode, 503);
  grant.sharedBy = null;
  await state.stores.grants.setJSON(`grant:${grant.id}`, grant);
  assert.equal((await transfer(makeEvent('POST', undefined, cookies))).statusCode, 422);
});

test('guest Web Mode transfer requires a click and handles expired access', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: true,
        disabled: false,
        textContent: '',
        classList: { toggle() {} },
        listeners: {},
        addEventListener(type, handler) { this.listeners[type] = handler; },
        querySelector() { return { textContent: '' }; }
      });
    }
    return elements.get(selector);
  };
  const requests = [];
  const redirects = [];
  let transferStatus = 200;
  const fetch = async (url) => {
    requests.push(url);
    if (url.endsWith('/session')) {
      return { status: 200, ok: true, json: async () => ({ authenticated: true, resource: 'catalog-guest', expiresAt: null }) };
    }
    if (url.endsWith('/pdf')) return { status: 200, ok: true };
    return { status: transferStatus, ok: transferStatus === 200, json: async () => ({ credential: 'header.payload.signature' }) };
  };
  const script = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8');
  runInNewContext(script, {
    document: { querySelector: element },
    location: { hash: '', pathname: '/catalog-pdf/guest/', search: '' },
    window: { location: { assign: (url) => redirects.push(url) } },
    URLSearchParams,
    fetch,
    setTimeout: () => 1,
    clearTimeout() {}
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(element('#catalogMode').hidden, false);
  assert.equal(requests.includes('/api/catalog/guest/transfer'), false);
  assert.deepEqual(redirects, []);

  await element('#guestWebTransfer').listeners.click();
  assert.deepEqual(redirects, ['https://catalog.primelinedist.com/#pdf_transfer=header.payload.signature']);

  transferStatus = 503;
  await element('#guestWebTransfer').listeners.click();
  assert.equal(redirects.length, 1);
  assert.match(element('#guestStatus').textContent, /could not be opened/i);
  assert.equal(element('#guestWebTransfer').disabled, false);

  transferStatus = 401;
  await element('#guestWebTransfer').listeners.click();
  assert.equal(redirects.length, 1);
  assert.equal(element('#guestRenewPanel').hidden, false);
  assert.equal(element('#catalogMode').hidden, true);
});

test('Catalog Mode remains hidden while an invitation is being redeemed', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: true,
        classList: { toggle() {} },
        addEventListener() {},
        querySelector() { return {}; }
      });
    }
    return elements.get(selector);
  };
  const requests = [];
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const context = {
    document: { querySelector: element },
    location: { hash: '#invite=sample', pathname: '/catalog-pdf/guest/', search: '' },
    history: { replaceState() {} },
    URLSearchParams,
    fetch: async (url) => {
      requests.push(url);
      await waiting;
      return { status: 401, ok: false, json: async () => ({ error: 'Invalid invitation.' }) };
    },
    setTimeout,
    clearTimeout
  };
  const script = readFileSync(new URL('../../catalog-pdf/guest/guest-catalog.js', import.meta.url), 'utf8')
    .replace('initialize();', 'globalThis.guestInitialization = initialize();');
  runInNewContext(script, context);
  assert.equal(element('#guestLinkPanel').hidden, true);
  assert.equal(element('#catalogMode').hidden, true);
  assert.deepEqual(requests, ['/api/catalog/guest/redeem']);
  release();
  await context.guestInitialization;
  assert.equal(element('#catalogMode').hidden, true);
});

test('staff Catalog Mode appears only after the employee session is verified', async () => {
  const script = readFileSync(new URL('../../catalog-pdf/catalog-pdf.js', import.meta.url), 'utf8');
  for (const result of [
    { authenticated: true, resource: 'catalog-pdf', role: 'staff' },
    { authenticated: true, resource: 'catalog-pdf', role: 'guest' }
  ]) {
    const elements = new Map();
    const element = (selector) => {
      if (!elements.has(selector)) {
        elements.set(selector, {
          hidden: true,
          classList: { toggle() {} },
          addEventListener() {},
          querySelector() { return {}; }
        });
      }
      return elements.get(selector);
    };
    const requests = [];
    runInNewContext(script, {
      document: { querySelector: element },
      fetch: async (url) => {
        requests.push(url);
        return { status: 200, ok: true, json: async () => result };
      },
      setTimeout: () => 1,
      clearTimeout() {}
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(element('#catalogMode').hidden, result.role !== 'staff');
    assert.deepEqual(requests, ['/api/access/catalog-session']);
  }
});

test('the share modal displays the salesperson conflict notice returned by the server', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: false, value: '', textContent: '', listeners: {},
        classList: { add() {}, remove() {}, toggle() {} },
        addEventListener(type, handler) { this.listeners[type] = handler; },
        querySelector(child) { return element(`${selector} ${child}`); },
        reportValidity() { return true; }, focus() {}, showModal() {}, close() {}
      });
    }
    return elements.get(selector);
  };
  const notice = `This customer has already been invited by sales@primelinedist.com. Please contact IT or the Webmaster at ${ADMIN_EMAIL} for assistance.`;
  runInNewContext(readFileSync(new URL('../../catalog-pdf/catalog-pdf.js', import.meta.url), 'utf8'), {
    document: { querySelector: element },
    fetch: async (url, options) => {
      if (url === '/api/access/catalog-session') return { status: 401 };
      if (options.method === 'GET') return {
        ok: true, json: async () => ({ email: 'other@primelinedist.com', fullName: 'Other Seller' })
      };
      return { ok: false, json: async () => ({ error: notice }) };
    },
    setTimeout, clearTimeout
  });
  element('#shareCatalogButton').listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  element('#customerEmail').value = 'buyer@example.com';
  element('#guestDuration').value = '7-days';
  await element('#shareCatalogForm').listeners.submit({ preventDefault() {} });
  assert.equal(element('#shareCatalogStatus').textContent, notice);
  assert.equal(element('#shareCatalogStatus').hidden, false);
  assert.equal(element('#shareCatalogFields').hidden, false);
  assert.equal(element('#shareCatalogSuccess').hidden, true);
});

test('Catalog Mode explanation supports hover, focus and touch without blocking normal clicks', () => {
  const createElement = () => ({
    hidden: true,
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; }
  });
  const mode = createElement();
  const switcher = createElement();
  const popover = createElement();
  mode.querySelector = (selector) => selector === '.catalog-mode-switch' ? switcher : popover;
  mode.contains = (target) => target === mode || target === switcher || target === popover;
  const doc = createElement();
  doc.querySelector = () => mode;
  let nextTimer = 0;
  const timers = new Map();
  runInNewContext(readFileSync(new URL('../../catalog-pdf/catalog-mode.js', import.meta.url), 'utf8'), {
    document: doc,
    setTimeout: (callback) => { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout: (id) => timers.delete(id)
  });

  switcher.listeners.mouseenter();
  assert.equal(popover.hidden, false);
  mode.listeners.mouseleave();
  assert.equal(popover.hidden, true);
  switcher.listeners.focusin();
  assert.equal(popover.hidden, false);
  doc.listeners.keydown({ key: 'Escape' });
  assert.equal(popover.hidden, true);
  mode.listeners.focusout({ relatedTarget: null });
  switcher.listeners.pointerdown({ pointerType: 'touch', clientX: 10, clientY: 10 });
  timers.get(nextTimer)();
  switcher.listeners.pointerup();
  assert.equal(popover.hidden, false);
  let prevented = false;
  let stopped = false;
  mode.listeners.click({ preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  doc.listeners.click({ target: {} });
  assert.equal(popover.hidden, true);

  switcher.listeners.pointerdown({ pointerType: 'touch', clientX: 10, clientY: 10 });
  switcher.listeners.pointerup();
  prevented = false;
  mode.listeners.click({ preventDefault() { prevented = true; }, stopPropagation() {} });
  assert.equal(prevented, false);

  switcher.listeners.pointerdown({ pointerType: 'touch', clientX: 10, clientY: 10 });
  switcher.listeners.pointermove({ clientX: 30, clientY: 10 });
  assert.equal(timers.has(nextTimer), false);
});

test('guest access cannot use the employee download endpoint', async () => {
  const response = await createCatalogStaffDownloadHandler({
    getEmployeeSession: async () => null
  })(makeEvent('GET', undefined, '__Host-pl-guest-catalog-session=guest-session'));
  assert.equal(response.statusCode, 401);
});

test('staff download requires an employee session and returns the existing public PDF as an attachment', async () => {
  const response = await createCatalogStaffDownloadHandler({
    getEmployeeSession: async () => ({ email: 'sales@primelinedist.com', resource: 'catalog-pdf' })
  })(makeEvent('GET'));
  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.Location, `${CATALOG_PUBLIC_URL}?download=Prime-Line-Catalog.pdf`);
  assert.equal(response.headers['Cache-Control'], 'no-store');
});

test('guest token claims persist so sequential replays are rejected without Supabase storage', async () => {
  const store = createStore();
  const key = 'a'.repeat(64);
  const getStore = async () => store;
  assert.equal(await claimGuestToken(key, getStore), true);
  assert.equal(await claimGuestToken(key, getStore), false);
  const claim = await store.get(`claim:${key}`, { type: 'json' });
  assert.equal(typeof claim.claimedAt, 'number');
});

test('Admin guest operations require authorization and can reissue an expired invitation', async () => {
  const state = fixture();
  const originalToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  state.emails.push({text: 'legacy invitation'});
  await saveEmployeeProfile('pietro@primelinedist.com', 'Pietro Giordano', {
    getProfileStore: async () => state.stores.profiles,
    now: () => state.now
  });
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const tokenHash = hashToken(originalToken);
  const pointer = await state.stores.invitations.get(`token:${tokenHash}`, { type: 'json' });
  const handler = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: 'pietro@primelinedist.com' } })
  });
  const response = await handler(makeEvent('POST', { action: 'reissue', invitationId: pointer.invitationId }));
  assert.equal(response.statusCode, 200);
  assert.equal(state.emails.length, 2);
  assert.notEqual(emailToken(state.emails[1], 'invite'), originalToken);
  assert.equal(state.emails[1].invitation.sharedBy, 'sales@primelinedist.com');
  assert.equal(state.emails[1].invitation.sharedByName, 'Taylor Morgan');

  const denied = await createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: false, reason: 'unauthorized' })
  })(makeEvent('GET'));
  assert.equal(denied.statusCode, 401);
});

test('Super Admin can reissue with each duration while retaining salesperson and removing obsolete artifacts', async () => {
  for (const duration of ['7-days', '1-month', '3-months', '6-months', 'permanent']) {
    const state = fixture();
    const oldToken = await inviteCustomer(state, '3-months');
    const pointer = await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' });
    const oldInvitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
    const verification = await createGuestVerification({
      id: oldInvitation.grantId, email: oldInvitation.customerEmail, expiresAt: state.now + 60_000
    }, state.dependencies);
    const obsoleteSession = randomUUID();
    await state.stores.sessions.setJSON(`session:${obsoleteSession}`, { id: obsoleteSession, grantId: oldInvitation.grantId });
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
    });
    const notificationsBefore = state.notifications.length;
    const response = await admin(makeEvent('POST', { action: 'reissue', invitationId: oldInvitation.id, duration }));
    assert.equal(response.statusCode, 200, duration);
    assert.equal(responseBody(response).invited, true);
    assert.equal(state.emails.length, 2);
    assert.equal(state.emails.at(-1).to, oldInvitation.customerEmail);
    assert.equal(state.notifications.length, notificationsBefore + 2);
    const newInvitation = state.emails.at(-1).invitation;
    assert.equal(newInvitation.duration, duration);
    assert.equal(newInvitation.sharedBy, 'sales@primelinedist.com');
    assert.equal(newInvitation.sharedByName, 'Taylor Morgan');
    assert.equal(await state.stores.invitations.get(`token:${hashToken(oldToken)}`, { type: 'json' }), null);
    assert.equal(await state.stores.verifications.get(`token:${verification.tokenHash}`, { type: 'json' }), null);
    assert.equal(await state.stores.sessions.get(`session:${obsoleteSession}`, { type: 'json' }), null);
    assert.equal((await state.stores.invitations.get(`invitation:${oldInvitation.id}`, { type: 'json' })).status, 'deleted');
    const token = emailToken(state.emails.at(-1), 'invite');
    assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
    const grant = await state.stores.grants.get(`grant:${newInvitation.grantId}`, { type: 'json' });
    assert.equal(grant.expiresAt, getGrantExpiresAt(duration, state.now));
  }
});

test('reissue validates duration and allows only the owner or Super Admin, preserving legacy defaults', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '24-hours');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const superAdmin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, getSellerSession: sellerSession('other@primelinedist.com')
  });
  assert.equal((await admin(sellerEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: 'permanent'
  }))).statusCode, 404);
  assert.equal((await superAdmin(makeEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: 'invalid'
  }))).statusCode, 400);
  assert.equal(state.emails.length, 1);
  const owner = createCatalogGuestAdminHandler({ ...state.dependencies, getSellerSession: sellerSession('sales@primelinedist.com') });
  assert.equal((await owner(sellerEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId
  }))).statusCode, 200);
  assert.equal(state.emails.at(-1).invitation.duration, '24-hours');
  const current = state.emails.at(-1).invitation;
  assert.equal((await superAdmin(makeEvent('POST', {
    action: 'reissue', invitationId: current.id, duration: '24-hours'
  }))).statusCode, 200);
  assert.equal(state.emails.at(-1).invitation.duration, '24-hours');
});

test('failed reissue email preserves the original valid invitation', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendInvitation: async () => false
  });
  const response = await admin(makeEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: '6-months'
  }));
  assert.equal(response.statusCode, 502);
  assert.equal((await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' })).status, 'pending');
  assert.ok(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }));
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 200);
  assert.equal([...state.stores.invitations.data.keys()].filter(key => key.startsWith('token:')).length, 1);
});

test('reissue reports cleanup failure separately and permits retry', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const deleteBlob = state.stores.invitations.delete.bind(state.stores.invitations);
  let fail = true;
  state.stores.invitations.delete = async key => {
    if (fail && key === `token:${hashToken(token)}`) { fail = false; throw new Error('Temporary token failure.'); }
    return deleteBlob(key);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const response = await admin(makeEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: '1-month'
  }));
  assert.deepEqual(responseBody(response), { invited: true, cleanupFailed: true });
  const newToken = emailToken(state.emails.at(-1), 'invite');
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token: newToken, purpose: 'invite' }))).statusCode, 200);
  assert.equal((await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'invitation', id: pointer.invitationId
  }))).statusCode, 200);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }), null);
});

test('a concurrent deletion cancels a replacement invitation sent during reissue', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  let release, entered, replacementToken;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendInvitation: async (_invitation, value) => { replacementToken = value; entered(); await blocked; return true; }
  });
  const pending = admin(makeEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: 'permanent'
  }));
  await waiting;
  const deleted = await admin(makeEvent('POST', {
    action: 'delete', recordType: 'invitation', id: pointer.invitationId
  }));
  assert.equal(responseBody(deleted).deleted, 1);
  release();
  const result = await pending;
  assert.equal(result.statusCode, 409);
  assert.match(responseBody(result).error, /sent but cancelled/i);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', {
    token: replacementToken, purpose: 'invite'
  }))).statusCode, 401);
});

test('reissue does not overwrite an invitation changed during cleanup', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const key = `invitation:${pointer.invitationId}`;
  const invitation = await state.stores.invitations.get(key, { type: 'json' });
  const setJSON = state.stores.grants.setJSON.bind(state.stores.grants);
  let changed = false;
  state.stores.grants.setJSON = async (target, value, options) => {
    if (!changed && target === `grant:${invitation.grantId}` && value.status === 'deleted') {
      changed = true;
      await state.stores.invitations.setJSON(key, { ...invitation, sharedByName: 'Updated Name' });
    }
    return setJSON(target, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const response = await admin(makeEvent('POST', {
    action: 'reissue', invitationId: invitation.id, duration: '1-month'
  }));
  assert.equal(response.statusCode, 409);
  assert.equal((await state.stores.invitations.get(key, { type: 'json' })).sharedByName, 'Updated Name');
  const replacement = emailToken(state.emails.at(-1), 'invite');
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', {
    token: replacement, purpose: 'invite'
  }))).statusCode, 401);
});

test('replacement activation waits for reissue cleanup and keeps the selected duration', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  let release, entered, replacementToken;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendInvitation: async (_invitation, value) => { replacementToken = value; entered(); await blocked; return true; }
  });
  const reissue = admin(makeEvent('POST', {
    action: 'reissue', invitationId: pointer.invitationId, duration: '6-months'
  }));
  await waiting;
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const activation = redeem(makeEvent('POST', { token: replacementToken, purpose: 'invite' }));
  release();
  assert.equal((await reissue).statusCode, 200);
  assert.equal((await activation).statusCode, 200);
  const newPointer = await state.stores.invitations.get(`token:${hashToken(replacementToken)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${newPointer.invitationId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.equal(grant.expiresAt, getGrantExpiresAt('6-months', state.now));
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }))).statusCode, 401);
});

test('individual deletion requires Super Admin and invalidates only the revoked invitation', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const otherToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { purpose: 'invite', token }));
  assert.equal(first.statusCode, 200);
  const cookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const sessionId = cookies.match(/__Host-pl-guest-catalog-session=([^;]+)/)[1];
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: 'buyer@example.com' }));
  const verification = emailToken(state.emails.at(-1), 'verify');
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: otherToken }))).statusCode, 200);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const otherAdmin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: 'other@primelinedist.com' } })
  });
  const request = { action: 'delete', recordType: 'grant', id: invitation.grantId };
  assert.equal((await otherAdmin(makeEvent('POST', request))).statusCode, 403);
  assert.equal((await otherAdmin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id: invitation.grantId }]
  }))).statusCode, 403);
  assert.equal((await createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: false })
  })(makeEvent('POST', request))).statusCode, 401);
  const crossOrigin = makeEvent('POST', request);
  crossOrigin.headers.origin = 'https://other.example.com';
  assert.equal((await admin(crossOrigin)).statusCode, 403);
  assert.equal((await admin(makeEvent('POST', { action: 'revoke', grantId: invitation.grantId }))).statusCode, 200);
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id: invitation.grantId }]
  }))).deleted, 0);
  assert.equal(responseBody(await admin(makeEvent('POST', request))).deleted, 1);
  assert.equal(responseBody(await admin(makeEvent('POST', request))).deleted, 0);
  const marker = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.equal(marker.status, 'deleted');
  assert.equal(marker.revokedBy, ADMIN_EMAIL);
  assert.equal(marker.deletedBy, ADMIN_EMAIL);
  assert.equal(marker.email, undefined);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }), null);
  assert.equal(await state.stores.sessions.get(`session:${sessionId}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`token:${hashToken(verification)}`, { type: 'json' }), null);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token }))).statusCode, 401);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'verify', token: verification }))).statusCode, 401);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 401);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: otherToken }))).statusCode, 200);
  assert.equal(responseBody(await admin(makeEvent('GET'))).entries.length, 1);
});

for (const duration of ['7-days', 'permanent']) {
  test(`individual deletion immediately invalidates ${duration} access without affecting another invitation`, async () => {
    const state = fixture();
    const token = await inviteCustomer(state, duration);
    const redeem = createCatalogGuestRedeemHandler(state.dependencies);
    const first = await redeem(makeEvent('POST', { purpose: 'invite', token }));
    assert.equal(first.statusCode, 200);
    const cookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
    await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: 'buyer@example.com' }));
    const verification = emailToken(state.emails.at(-1), 'verify');
    const otherToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor Morgan');
    assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: otherToken }))).statusCode, 200);
    const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
    const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
    const transfer = createCatalogGuestTransferHandler({
      ...state.dependencies, getSigningSecret: () => 'test-only-secret-that-is-long-enough'
    });
    assert.equal((await transfer(makeEvent('POST', {}, cookies))).statusCode, 200);
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
    });
    const rows = responseBody(await admin(makeEvent('GET'))).entries;
    const target = rows.find(row => row.id === invitation.grantId);
    assert.equal(target.canDelete, true);
    assert.equal(target.canBulkDelete, false);
    assert.equal(responseBody(await admin(makeEvent('POST', {
      action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id: invitation.grantId }]
    }))).deleted, 0);
    assert.equal(responseBody(await admin(makeEvent('POST', {
      action: 'delete', recordType: 'grant', id: invitation.grantId
    }))).deleted, 1);
    assert.equal((await transfer(makeEvent('POST', {}, cookies))).statusCode, 401);
    assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 401);
    assert.equal((await redeem(makeEvent('POST', { purpose: 'verify', token: verification }))).statusCode, 401);
    assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token }))).statusCode, 401);
    assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: otherToken }))).statusCode, 200);
    assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).deletedBy, ADMIN_EMAIL);
  });
}

test('all invitation states display delete only for Super Admin', async () => {
  const state = fixture();
  for (const [status, duration] of [['pending', '7-days'], ['revoked', '7-days'], ['reissued', '7-days'], ['pending', 'permanent']]) {
    const id = randomUUID();
    await state.stores.invitations.setJSON(`invitation:${id}`, {
      id, grantId: randomUUID(), customerEmail: 'buyer@example.com', sharedBy: 'sales@primelinedist.com', duration, status,
      expiresAt: state.now + 100, usedAt: null
    });
  }
  const grantId = randomUUID();
  await state.stores.grants.setJSON(`grant:${grantId}`, {
    id: grantId, invitationId: randomUUID(), sharedBy: 'sales@primelinedist.com', duration: '7-days', status: 'active', expiresAt: state.now + 100
  });
  for (const [email, allowed] of [[ADMIN_EMAIL, true], ['sales@primelinedist.com', false]]) {
    const admin = createCatalogGuestAdminHandler({
      ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email } }), getSellerSession: sellerSession(email)
    });
    const rows = responseBody(await admin(allowed ? makeEvent('GET') : sellerEvent('GET'))).entries;
    assert.equal(rows.length, 5);
    assert.ok(rows.every(row => row.canDelete === allowed));
  }
});

test('deleting a pending invitation during activation blocks grant creation', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, 'permanent');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const original = state.stores.grants.setJSON.bind(state.stores.grants);
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  state.stores.grants.setJSON = async (key, value, options) => {
    if (key === `grant:${invitation.grantId}` && value.status === 'active') {
      entered();
      await blocked;
    }
    return original(key, value, options);
  };
  const redemption = createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { purpose: 'invite', token }));
  await waiting;
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'delete', recordType: 'invitation', id: invitation.id
  }))).deleted, 1);
  release();
  assert.equal((await redemption).statusCode, 401);
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).status, 'deleted');
});

test('concurrent deletion by grant and invitation counts the record only once', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, 'permanent');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { purpose: 'invite', token }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const results = await Promise.all([
    admin(makeEvent('POST', { action: 'delete', recordType: 'invitation', id: invitation.id })),
    admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id: invitation.grantId }))
  ]);
  assert.ok(results.every(response => response.statusCode === 200));
  assert.equal(results.reduce((total, response) => total + responseBody(response).deleted, 0), 1);
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).status, 'deleted');
  assert.equal((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).status, 'deleted');
});

test('bulk deletion preserves unused permanent invitations, permanent grants and audit', async () => {
  const state = fixture();
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const makeInvitation = async (duration, status, expiresAt) => {
    const id = randomUUID();
    await state.stores.invitations.setJSON(`invitation:${id}`, {
      id, grantId: randomUUID(), customerEmail: 'same@example.com', sharedBy: 'sales@primelinedist.com',
      duration, status, expiresAt, createdAt: state.now - 100, usedAt: null
    });
    return id;
  };
  const expired = await makeInvitation('7-days', 'pending', state.now - 1);
  const valid = await makeInvitation('7-days', 'pending', state.now + 100);
  const revokedValid = await makeInvitation('7-days', 'revoked', state.now + 100);
  const permanent = await makeInvitation('permanent', 'pending', state.now - 1);
  const grantId = randomUUID();
  const invitationId = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${invitationId}`, {
    id: invitationId, grantId, usedAt: state.now - 200, duration: '7-days', status: 'redeemed',
    customerEmail: 'same@example.com', expiresAt: state.now - 1
  });
  await state.stores.grants.setJSON(`grant:${grantId}`, {
    id: grantId, invitationId, duration: '7-days', status: 'active', expiresAt: state.now - 1,
    email: 'same@example.com', deviceResetAudit: [{ action: 'reset-authorized-devices', timestamp: state.now - 100 }]
  });
  const permanentGrantId = randomUUID();
  await state.stores.grants.setJSON(`grant:${permanentGrantId}`, {
    id: permanentGrantId, invitationId: randomUUID(), duration: 'permanent', status: 'active',
    expiresAt: null, email: 'same@example.com'
  });
  const rows = responseBody(await admin(makeEvent('GET'))).entries;
  assert.equal(rows.find(row => row.id === permanent).expiresAt, null);
  assert.equal(rows.find(row => row.id === permanent).status, 'pending');
  assert.equal(rows.filter(row => row.canBulkDelete).length, 2);
  for (const { recordType, id } of rows.filter(row => row.canBulkDelete)) {
    assert.equal(responseBody(await admin(makeEvent('POST', {
      action: 'delete-expired', asOf: state.now, records: [{ recordType, id }]
    }))).deleted, 1);
  }
  assert.equal((await state.stores.invitations.get(`invitation:${expired}`, { type: 'json' })).status, 'deleted');
  assert.equal((await state.stores.invitations.get(`invitation:${permanent}`, { type: 'json' })).status, 'pending');
  assert.equal((await state.stores.invitations.get(`invitation:${invitationId}`, { type: 'json' })).status, 'deleted');
  assert.equal((await state.stores.grants.get(`grant:${grantId}`, { type: 'json' })).deviceResetAudit.length, 1);
  for (const id of [valid, revokedValid]) {
    assert.notEqual((await state.stores.invitations.get(`invitation:${id}`, { type: 'json' })).status, 'deleted');
  }
  assert.equal((await state.stores.grants.get(`grant:${permanentGrantId}`, { type: 'json' })).status, 'active');
  for (const [recordType, id] of [['invitation', valid], ['grant', permanentGrantId]]) {
    assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete', recordType, id }))).deleted, 1);
  }
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete', recordType: 'invitation', id: revokedValid }))).deleted, 1);
});

test('bulk deletion rebuilds the old index, removes expired invitation artifacts and preserves active access', async () => {
  const state = fixture();
  const expiredToken = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  const activeToken = await createLegacyInvitation(state, 'permanent', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  const expiredPointer = await state.stores.invitations.get(`token:${hashToken(expiredToken)}`, { type: 'json' });
  const expiredInvitation = await state.stores.invitations.get(`invitation:${expiredPointer.invitationId}`, { type: 'json' });
  const activePointer = await state.stores.invitations.get(`token:${hashToken(activeToken)}`, { type: 'json' });
  const activeInvitation = await state.stores.invitations.get(`invitation:${activePointer.invitationId}`, { type: 'json' });
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: activeToken }))).statusCode, 200);
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const activeSession = await redeem(makeEvent('POST', { purpose: 'invite', token: activeToken }));
  assert.equal(activeSession.statusCode, 200);
  const cookies = activeSession.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const orphanSessionId = randomUUID();
  const verificationHash = hashToken('obsolete-verification');
  await state.stores.sessions.setJSON(`session:${orphanSessionId}`, { id: orphanSessionId, grantId: expiredInvitation.grantId });
  await state.stores.verifications.setJSON(`verification:${expiredInvitation.grantId}:${verificationHash}`, {
    grantId: expiredInvitation.grantId, tokenHash: verificationHash
  });
  await state.stores.verifications.setJSON(`token:${verificationHash}`, { grantId: expiredInvitation.grantId });
  await state.stores.claims.setJSON('security-claim', { retained: true });
  const protectedId = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${protectedId}`, {
    id: protectedId, grantId: activeInvitation.grantId, customerEmail: 'buyer@example.com',
    duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const initial = responseBody(await admin(makeEvent('GET')));
  const snapshot = await state.stores.index.get('snapshot', { type: 'json' });
  await state.stores.index.setJSON('snapshot', { ...snapshot, version: 1 });
  assert.equal((await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: initial.asOf, all: true, snapshotId: initial.snapshotId
  }))).statusCode, 409);
  const list = responseBody(await admin(makeEvent('GET')));
  assert.notEqual(list.snapshotId, initial.snapshotId);
  assert.equal(list.bulkEligibleCount, 1);
  const result = await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: list.asOf, all: true, snapshotId: list.snapshotId
  }));
  assert.equal(result.statusCode, 200);
  assert.deepEqual(responseBody(result), {
    deleted: 1, skipped: 1, failed: 0,
    reasons: { protected: 1, changed: 0, unprocessed: 0, cleanup: 0, storage: 0 }, details: []
  });
  const marker = await state.stores.invitations.get(`invitation:${expiredInvitation.id}`, { type: 'json' });
  assert.equal(marker.status, 'deleted');
  assert.equal(marker.cleanupPending, undefined);
  assert.equal(marker.tokenHash, undefined);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(expiredToken)}`, { type: 'json' }), null);
  assert.equal(await state.stores.sessions.get(`session:${orphanSessionId}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`token:${verificationHash}`, { type: 'json' }), null);
  assert.equal(await state.stores.verifications.get(`verification:${expiredInvitation.grantId}:${verificationHash}`, { type: 'json' }), null);
  assert.deepEqual(await state.stores.claims.get('security-claim', { type: 'json' }), { retained: true });
  assert.equal((await state.stores.invitations.get(`invitation:${protectedId}`, { type: 'json' })).status, 'pending');
  assert.equal((await state.stores.grants.get(`grant:${activeInvitation.grantId}`, { type: 'json' })).status, 'active');
  const protectedResult = responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'invitation', id: protectedId }]
  })));
  assert.equal(protectedResult.skipped, 1);
  assert.equal(protectedResult.reasons.changed, 1);
  assert.equal((await createCatalogGuestPdfHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token: activeToken }))).statusCode, 200);
  const after = responseBody(await admin(makeEvent('GET')));
  assert.equal(after.total, 2);
  assert.equal(after.entries.some(entry => entry.id === expiredInvitation.id), false);
});

test('bulk cleanup reports an incomplete deletion and can retry the remaining artifacts', async () => {
  const state = fixture();
  const records = [];
  for (let i = 0; i < 3; i++) {
    const token = await createLegacyInvitation(state, '7-days', `buyer${i}@example.com`, 'sales@primelinedist.com', 'Taylor');
    const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
    const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
    await state.stores.invitations.setJSON(`invitation:${invitation.id}`, { ...invitation, createdAt: state.now - i });
    records.push({ token, id: invitation.id });
  }
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  const remove = state.stores.invitations.delete.bind(state.stores.invitations);
  state.stores.invitations.delete = async key => {
    if (key === `token:${hashToken(records[1].token)}`) throw new Error('simulated Blob failure');
    return remove(key);
  };
  const post = id => admin(makeEvent('POST', {
    action: 'delete-expired', asOf: list.asOf, records: [{ recordType: 'invitation', id }]
  }));
  assert.equal(responseBody(await post(records[0].id)).deleted, 1);
  const result = await post(records[1].id);
  assert.equal(result.statusCode, 503);
  const summary = responseBody(result);
  assert.equal(summary.deleted, 0);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.failed, 1);
  assert.equal(summary.reasons.cleanup, 1);
  assert.match(summary.details[0].reason, /Blob cleanup is incomplete/);
  assert.equal((await state.stores.invitations.get(`invitation:${records[1].id}`, { type: 'json' })).cleanupPending, true);
  assert.equal((await state.stores.invitations.get(`invitation:${records[2].id}`, { type: 'json' })).status, 'pending');
  assert.equal(responseBody(await post(records[2].id)).deleted, 1);
  assert.equal(responseBody(await admin(makeEvent('GET'))).total, 0);
  state.stores.invitations.delete = remove;
  const preview = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { cleanupPreview: '1' } }));
  assert.ok(preview.pendingCleanup.some(item => item.id === records[1].id));
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'retry-cleanup', recordType: 'invitation', id: records[1].id
  }))).retried, true);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(records[1].token)}`, { type: 'json' }), null);
  assert.equal((await state.stores.invitations.get(`invitation:${records[1].id}`, { type: 'json' })).cleanupPending, undefined);
});

test('expired unused legacy invitations without a grant reference clean up their token', async () => {
  const state = fixture();
  const token = await createLegacyInvitation(state, '7-days', 'legacy@example.com', 'sales@primelinedist.com', 'Taylor');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  delete invitation.grantId;
  await state.stores.invitations.setJSON(`invitation:${invitation.id}`, invitation);
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  assert.equal(list.bulkEligibleCount, 1);
  const result = responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: list.asOf, all: true, snapshotId: list.snapshotId
  })));
  assert.equal(result.deleted, 1);
  assert.equal(result.failed, 0);
  assert.equal(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }), null);
  assert.equal((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).cleanupPending, undefined);
});

test('concurrent renewal and deletion recheck eligibility with conditional writes', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId: randomUUID(), duration: '7-days', status: 'active', expiresAt: state.now - 1
  });
  const original = state.stores.grants.setJSON.bind(state.stores.grants);
  let raced = false;
  state.stores.grants.setJSON = async (key, value, options) => {
    if (!raced && value.status === 'deleted') {
      raced = true;
      const current = await state.stores.grants.get(key, { type: 'json' });
      await original(key, { ...current, expiresAt: state.now + 10000 });
    }
    return original(key, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const result = responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id }]
  })));
  assert.equal(result.deleted, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.reasons.changed, 1);
  assert.equal((await state.stores.grants.get(`grant:${id}`, { type: 'json' })).expiresAt, state.now + 10000);
});

test('individual deletion wins a concurrent renewal without losing the updated audit', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId: randomUUID(), duration: '7-days', status: 'active', expiresAt: state.now + 100
  });
  const original = state.stores.grants.setJSON.bind(state.stores.grants);
  let raced = false;
  state.stores.grants.setJSON = async (key, value, options) => {
    if (!raced && value.status === 'deleted') {
      raced = true;
      const current = await state.stores.grants.get(key, { type: 'json' });
      await original(key, {
        ...current, expiresAt: state.now + 10000,
        deviceResetAudit: [{ action: 'reset-authorized-devices', timestamp: state.now }]
      });
    }
    return original(key, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id }))).deleted, 1);
  const marker = await state.stores.grants.get(`grant:${id}`, { type: 'json' });
  assert.equal(marker.originalExpiresAt, state.now + 10000);
  assert.equal(marker.deviceResetAudit.length, 1);
});

test('individual deletion refuses conflicting invitation links without changing another grant', async () => {
  const state = fixture();
  const id = randomUUID();
  const grantId = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId, duration: '7-days', status: 'pending', expiresAt: state.now + 100
  });
  const grant = {
    id: grantId, invitationId: randomUUID(), duration: 'permanent', status: 'active', expiresAt: null
  };
  await state.stores.grants.setJSON(`grant:${grantId}`, grant);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', { action: 'delete', recordType: 'invitation', id }))).statusCode, 503);
  assert.deepEqual(await state.stores.grants.get(`grant:${grantId}`, { type: 'json' }), grant);
  assert.equal((await state.stores.invitations.get(`invitation:${id}`, { type: 'json' })).status, 'pending');
});

test('a concurrent revocation is preserved in the deletion audit', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId: randomUUID(), duration: '7-days', status: 'active', expiresAt: state.now - 1
  });
  const original = state.stores.grants.setJSON.bind(state.stores.grants);
  let raced = false;
  state.stores.grants.setJSON = async (key, value, options) => {
    if (!raced && value.status === 'deleted') {
      raced = true;
      const current = await state.stores.grants.get(key, { type: 'json' });
      await original(key, { ...current, revokedAt: state.now, revokedBy: ADMIN_EMAIL });
    }
    return original(key, value, options);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete', recordType: 'grant', id }))).deleted, 1);
  const marker = await state.stores.grants.get(`grant:${id}`, { type: 'json' });
  assert.equal(marker.revokedAt, state.now);
  assert.equal(marker.revokedBy, ADMIN_EMAIL);
});

test('deletion fails closed when storage lacks conditional writes', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  const original = state.stores.invitations.setJSON.bind(state.stores.invitations);
  state.stores.invitations.setJSON = async (key, value) => {
    await original(key, value);
  };
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', { action: 'delete', recordType: 'invitation', id }))).statusCode, 503);
  assert.equal((await state.stores.invitations.get(`invitation:${id}`, { type: 'json' })).status, 'pending');
});

test('bulk deletion reports when storage checks prevent all records from being processed', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), customerEmail: 'buyer@example.com',
    duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  const original = state.stores.invitations.setJSON.bind(state.stores.invitations);
  state.stores.invitations.setJSON = async (key, value) => { await original(key, value); };
  const result = await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: list.asOf, all: true, snapshotId: list.snapshotId
  }));
  assert.equal(result.statusCode, 503);
  const summary = responseBody(result);
  assert.equal(summary.deleted, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.reasons.unprocessed, 1);
  assert.match(summary.error, /Storage checks failed/);
  assert.equal((await state.stores.invitations.get(`invitation:${id}`, { type: 'json' })).status, 'pending');
});

test('bulk deletion uses the confirmed expiry cutoff and excludes later expirations', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), customerEmail: 'buyer@example.com', duration: '7-days',
    status: 'pending', expiresAt: state.now + 1, usedAt: null
  });
  const asOf = state.now;
  state.setNow(asOf + 2);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const records = [{ recordType: 'invitation', id }];
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete-expired', asOf, records }))).deleted, 0);
  assert.equal(responseBody(await admin(makeEvent('POST', { action: 'delete-expired', asOf: state.now, records }))).deleted, 1);
  assert.equal((await admin(makeEvent('POST', { action: 'delete-expired', asOf: state.now + 1, records }))).statusCode, 400);
});

test('a concurrent activation cannot resurrect a deleted invitation and duplicate deletes count once', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const key = `invitation:${pointer.invitationId}`;
  const original = state.stores.invitations.setJSON.bind(state.stores.invitations);
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  state.stores.invitations.setJSON = async (recordKey, value, options) => {
    if (recordKey === key && value.status === 'activating') {
      entered();
      await blocked;
    }
    return original(recordKey, value, options);
  };
  const redemption = createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { purpose: 'invite', token }));
  await waiting;
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const payload = { action: 'delete', recordType: 'invitation', id: pointer.invitationId };
  const results = await Promise.all([admin(makeEvent('POST', payload)), admin(makeEvent('POST', payload))]);
  assert.equal(results.reduce((sum, response) => sum + responseBody(response).deleted, 0), 1);
  release();
  assert.equal((await redemption).statusCode, 401);
  assert.equal((await state.stores.invitations.get(key, { type: 'json' })).status, 'deleted');
});

test('bulk deletion skips a locked in-flight activation of a temporary invitation', async () => {
  const state = fixture();
  const token = await createLegacyInvitation(state, '3-months', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const key = `invitation:${pointer.invitationId}`;
  const invitation = await state.stores.invitations.get(key, { type: 'json' });
  const original = state.stores.invitations.setJSON.bind(state.stores.invitations);
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  state.stores.invitations.setJSON = async (recordKey, value, options) => {
    if (recordKey === key && value.status === 'activating') {
      entered();
      await blocked;
    }
    return original(recordKey, value, options);
  };
  const redemption = createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { purpose: 'invite', token }));
  await waiting;
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  const result = await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: list.asOf, all: true, snapshotId: list.snapshotId
  }));
  assert.equal(responseBody(result).deleted, 0);
  assert.match(responseBody(result).details[0].reason, /lock requires recovery/);
  release();
  assert.equal((await redemption).statusCode, 200);
  assert.equal((await state.stores.invitations.get(key, { type: 'json' })).status, 'redeemed');
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).status, 'active');
});

test('awaiting response protects expired access until cleared or extended without changing access', async () => {
  const state = fixture();
  const token = await inviteCustomer(state, '7-days');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const initial = await redeem(makeEvent('POST', { purpose: 'invite', token }));
  const cookies = initial.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const setFlag = action => admin(makeEvent('POST', { action, recordType: 'grant', id: invitation.grantId }));
  assert.equal((await setFlag('mark-awaiting-response')).statusCode, 409);
  state.setNow(state.now + 8 * 24 * 60 * 60 * 1000);
  const before = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.equal(responseBody(await setFlag('mark-awaiting-response')).awaitingResponseAt, state.now);
  const marked = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.deepEqual(marked, { ...before, awaitingResponseAt: state.now });
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 401);
  const list = responseBody(await admin(makeEvent('GET')));
  const entry = list.entries.find(row => row.id === invitation.grantId);
  assert.equal(entry.status, 'awaiting-response');
  assert.equal(entry.canExtend, true);
  assert.equal(entry.canClearAwaiting, true);
  assert.equal(entry.canBulkDelete, false);
  assert.equal(entry.awaitingResponseAt, state.now);
  assert.equal(responseBody(await admin({
    ...makeEvent('GET'), queryStringParameters: { status: 'awaiting-response' }
  })).total, 1);
  const staff = createCatalogGuestAdminHandler({
    ...state.dependencies, getSellerSession: sellerSession('sales@primelinedist.com')
  });
  const staffEntry = responseBody(await staff(sellerEvent('GET'))).entries.find(row => row.id === invitation.grantId);
  assert.equal(staffEntry.status, 'expired');
  assert.equal(staffEntry.awaitingResponseAt, undefined);
  const preview = responseBody(await admin({
    ...makeEvent('GET'), queryStringParameters: { expiredPreview: '1', snapshotId: list.snapshotId, asOf: String(list.asOf) }
  }));
  assert.equal(preview.candidates.length, 0);
  assert.match(preview.skipped[0].reason, /Awaiting Response/);
  const skipped = responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id: invitation.grantId }]
  })));
  assert.equal(skipped.skipped, 1);
  assert.match(skipped.details[0].reason, /Awaiting Response/);
  assert.equal(responseBody(await setFlag('clear-awaiting-response')).awaitingResponseAt, null);
  assert.equal((await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' })).expiresAt, before.expiresAt);
  assert.equal(responseBody(await setFlag('mark-awaiting-response')).awaitingResponseAt, state.now);
  const extended = await admin(makeEvent('POST', {
    action: 'extend', grantId: invitation.grantId, duration: '7-days', notifyCustomer: false
  }));
  assert.equal(responseBody(extended).extended, true);
  const after = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  assert.equal(after.awaitingResponseAt, undefined);
  assert.ok(after.expiresAt > state.now);
  assert.equal(after.sharedBy, before.sharedBy);
  assert.equal((await redeem(makeEvent('POST', { purpose: 'invite', token }))).statusCode, 200);
});

test('awaiting expired invitations survive automatic cleanup and clear on successful reissue', async () => {
  const state = fixture();
  const token = await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  state.setNow(state.now + GUEST_INVITATION_LIFETIME_MS + 1);
  let sendInvitation = state.dependencies.sendInvitation;
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, sendInvitation: (...args) => sendInvitation(...args),
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'mark-awaiting-response', recordType: 'invitation', id: invitation.id
  }))).statusCode, 200);
  await createLegacyInvitation(state, '7-days', 'buyer@example.com', 'sales@primelinedist.com', 'Taylor');
  const cleanup = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { cleanupPreview: '1' } }));
  assert.equal(cleanup.candidates.some(item => item.id === invitation.id), false);
  const share = createCatalogStaffShareHandler(state.dependencies);
  assert.equal((await share(makeEvent('POST', {
    customerEmail: 'buyer@example.com', staffFullName: 'Taylor', duration: '7-days'
  }))).statusCode, 200);
  assert.equal((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).awaitingResponseAt, state.now);
  assert.ok(await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' }));
  const allInvitations = await Promise.all((await state.stores.invitations.list({ prefix: 'invitation:' })).blobs
    .map(blob => state.stores.invitations.get(blob.key, { type: 'json' })));
  for (const other of allInvitations.filter(item => item.id !== invitation.id && item.status !== 'deleted')) {
    await admin(makeEvent('POST', { action: 'delete', recordType: 'invitation', id: other.id }));
  }
  const originalSend = sendInvitation;
  sendInvitation = async () => false;
  assert.equal((await admin(makeEvent('POST', {
    action: 'reissue', invitationId: invitation.id, duration: '1-month'
  }))).statusCode, 502);
  assert.equal((await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' })).awaitingResponseAt, state.now);
  sendInvitation = originalSend;
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'reissue', invitationId: invitation.id, duration: '1-month'
  }))).invited, true);
  const old = await state.stores.invitations.get(`invitation:${invitation.id}`, { type: 'json' });
  assert.equal(old.status, 'deleted');
  assert.equal(old.awaitingResponseAt, undefined);
  const replacementToken = emailToken(state.emails.at(-1), 'invite');
  const replacementPointer = await state.stores.invitations.get(`token:${hashToken(replacementToken)}`, { type: 'json' });
  const replacement = await state.stores.invitations.get(`invitation:${replacementPointer.invitationId}`, { type: 'json' });
  assert.equal(replacement.sharedBy, 'sales@primelinedist.com');
  assert.equal(replacement.awaitingResponseAt, undefined);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(
    makeEvent('POST', { purpose: 'invite', token: replacementToken })
  )).statusCode, 200);
});

test('awaiting response is restricted to Super Admin and never blocks individual deletion', async () => {
  const state = fixture();
  const id = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${id}`, {
    id, grantId: randomUUID(), customerEmail: 'buyer@example.com',
    duration: '7-days', status: 'pending', expiresAt: state.now - 1
  });
  const handler = email => createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email } })
  });
  const mark = { action: 'mark-awaiting-response', recordType: 'invitation', id };
  assert.equal((await handler('staff@primelinedist.com')(makeEvent('POST', mark))).statusCode, 403);
  assert.equal((await handler(ADMIN_EMAIL)(makeEvent('POST', mark))).statusCode, 200);
  assert.equal(responseBody(await handler(ADMIN_EMAIL)(makeEvent('POST', {
    action: 'delete', recordType: 'invitation', id
  }))).deleted, 1);
});

test('duplicate cleanup excludes marked grants while still cleaning eligible duplicates', async () => {
  const state = fixture();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, id] of ids.entries()) {
    await state.stores.grants.setJSON(`grant:${id}`, {
      id, invitationId: randomUUID(), email: 'buyer@example.com',
      duration: '7-days', status: 'active', expiresAt: state.now - (index + 1)
    });
  }
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  assert.equal((await admin(makeEvent('POST', {
    action: 'mark-awaiting-response', recordType: 'grant', id: ids[2]
  }))).statusCode, 200);
  const preview = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { cleanupPreview: '1' } }));
  assert.equal(preview.candidates.length, 1);
  assert.notEqual(preview.candidates[0].id, ids[2]);
  const result = await admin(makeEvent('POST', {
    action: 'cleanup-duplicates', previewId: preview.previewId, customerEmail: 'buyer@example.com'
  }));
  assert.equal(responseBody(result).deleted, 1);
  assert.equal((await state.stores.grants.get(`grant:${ids[2]}`, { type: 'json' })).awaitingResponseAt, state.now);
  assert.equal((await state.stores.grants.get(`grant:${ids[2]}`, { type: 'json' })).status, 'active');
});

test('expired grants remain eligible when their original invitation requested permanent access', async () => {
  const state = fixture();
  const id = randomUUID();
  const invitationId = randomUUID();
  await state.stores.invitations.setJSON(`invitation:${invitationId}`, {
    id: invitationId, grantId: id, duration: 'permanent', status: 'redeemed',
    customerEmail: 'buyer@example.com', usedAt: state.now - 100, expiresAt: state.now - 1
  });
  await state.stores.grants.setJSON(`grant:${id}`, {
    id, invitationId, email: 'buyer@example.com', duration: '7-days', status: 'active', expiresAt: state.now - 1
  });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } })
  });
  const list = responseBody(await admin(makeEvent('GET')));
  assert.equal(list.entries[0].canBulkDelete, true);
  assert.equal(responseBody(await admin(makeEvent('POST', {
    action: 'delete-expired', asOf: state.now, records: [{ recordType: 'grant', id }]
  }))).deleted, 1);
});

test('a failed concurrent reissue cannot restore a deleted invitation', async () => {
  const state = fixture();
  const token = await inviteCustomer(state);
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendInvitation: async () => { entered(); await blocked; return false; }
  });
  const reissue = admin(makeEvent('POST', { action: 'reissue', invitationId: pointer.invitationId }));
  await waiting;
  const deleted = await admin(makeEvent('POST', {
    action: 'delete', recordType: 'invitation', id: pointer.invitationId
  }));
  assert.equal(responseBody(deleted).deleted, 1);
  release();
  assert.equal((await reissue).statusCode, 502);
  assert.equal((await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' })).status, 'deleted');
});


test('seller management lists only owned records and blocks all cross-seller actions and admin tools', async () => {
  const state = fixture();
  const own = randomUUID(), other = randomUUID(), foreignInvitation = randomUUID(), ownInvitation = randomUUID();
  const base = { duration: '7-days', status: 'active', expiresAt: state.now + 60000 };
  const ownGrant = { ...base, id: own, invitationId: randomUUID(), email: 'own@example.com', sharedBy: 'sales@primelinedist.com' };
  const foreignGrant = { ...base, id: other, invitationId: randomUUID(), email: 'foreign@example.com', sharedBy: 'other@primelinedist.com' };
  await state.stores.grants.setJSON(`grant:${own}`, ownGrant);
  await state.stores.grants.setJSON(`grant:${other}`, foreignGrant);
  await state.stores.invitations.setJSON(`invitation:${foreignInvitation}`, { ...base, status: 'pending', id: foreignInvitation, grantId: randomUUID(), customerEmail: 'another@example.com', sharedBy: foreignGrant.sharedBy });
  await state.stores.invitations.setJSON(`invitation:${ownInvitation}`, { ...base, status: 'pending', id: ownInvitation, grantId: randomUUID(), customerEmail: 'pending@example.com', sharedBy: ownGrant.sharedBy });
  const handler = createCatalogGuestAdminHandler({ ...state.dependencies, getSellerSession: sellerSession(ownGrant.sharedBy),
    authorizeAdmin: async () => ({ ok: false }) });
  const response = responseBody(await handler(sellerEvent('GET')));
  assert.equal(response.total, 2);
  assert.equal(response.sellerMode, true);
  assert.equal(response.isSuperAdmin, false);
  assert.equal(response.snapshotId, null);
  assert.deepEqual(response.salespeople, [ownGrant.sharedBy]);
  assert.equal(response.bulkEligibleCount, 0);
  assert.equal(response.entries.find(row => row.id === own).canReset, true);
  assert.equal(response.entries.find(row => row.id === own).canExtend, true);
  assert.ok(response.entries.every(row => !row.canDelete && !row.canBulkDelete));
  assert.ok(!JSON.stringify(response).includes('foreign@example.com'));
  assert.equal(responseBody(await handler(sellerEvent('GET', undefined, { sharedBy: foreignGrant.sharedBy }))).total, 0);
  for (const action of ['resend-access', 'extend', 'reset-devices', 'revoke']) {
    const body = action === 'reset-devices' ? resetPayload(other, true) : { action, grantId: other, duration: 'permanent', notifyCustomer: true };
    assert.equal((await handler(sellerEvent('POST', body))).statusCode, 404, action);
  }
  assert.equal((await handler(sellerEvent('POST', { action: 'reissue', invitationId: foreignInvitation, duration: 'permanent' }))).statusCode, 404);
  for (const action of ['delete', 'delete-expired', 'cleanup-duplicates', 'retry-cleanup', 'recover-customer-lock', 'mark-awaiting-response', 'clear-awaiting-response']) {
    assert.equal((await handler(sellerEvent('POST', { action, id: own, recordType: 'grant' }))).statusCode, 403, action);
  }
  for (const query of [{ history: other }, { cleanupPreview: '1' }, { expiredPreview: '1' }]) {
    assert.equal((await handler(sellerEvent('GET', undefined, query))).statusCode, 403);
  }
  assert.equal((await handler(makeEvent('GET'))).statusCode, 401);
  const forged = sellerEvent('POST', { action: 'revoke', grantId: own });
  forged.headers.origin = 'https://evil.example';
  assert.equal((await handler(forged)).statusCode, 403);
  assert.deepEqual(await state.stores.grants.get(`grant:${other}`, { type: 'json' }), foreignGrant);
  assert.equal(state.emails.length, 0);
  assert.equal(state.notifications.length, 0);
});

test('seller manages own access, sends internal-only notices for silent actions and preserves customer privacy', async () => {
  const state = fixture();
  const id = randomUUID();
  const grant = { id, invitationId: randomUUID(), email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'active', duration: '7-days', expiresAt: state.now - 1 };
  await state.stores.grants.setJSON(`grant:${id}`, grant);
  const messages = [];
  const handler = createCatalogGuestAdminHandler({ ...state.dependencies,
    getSellerSession: sellerSession(grant.sharedBy),
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; },
    sendRecoveryEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  const extend = responseBody(await handler(sellerEvent('POST', { action: 'extend', grantId: id, duration: 'permanent', notifyCustomer: false })));
  assert.equal(extend.extended, true);
  assert.equal(extend.expiresAt, null);
  assert.equal(extend.copyStatus, 'accepted');
  assert.equal(messages.length, 0);
  assert.equal(state.notifications.length, 2);
  assert.equal((await handler(sellerEvent('POST', { action: 'resend-access', grantId: id }))).statusCode, 200);
  assert.equal(messages.length, 3);
  assert.match(messages.find(m => m.to === grant.sharedBy).html, /MANAGE MY CUSTOMERS/);
  assert.doesNotMatch(messages.find(m => m.to === grant.email).html, /MANAGE MY CUSTOMERS/);
  assert.doesNotMatch(messages.find(m => m.to === ADMIN_EMAIL).html, /MANAGE MY CUSTOMERS/);
  const reset = resetPayload(id, false);
  assert.equal(responseBody(await handler(sellerEvent('POST', reset))).copyStatus, 'accepted');
  assert.equal(state.notifications.length, 4);
  assert.equal((await handler(sellerEvent('POST', reset))).statusCode, 200);
  assert.equal(state.notifications.length, 4);
  assert.equal(responseBody(await handler(sellerEvent('POST', { action: 'revoke', grantId: id }))).copyStatus, 'accepted');
  assert.equal(state.notifications.length, 6);
  for (const copy of state.notifications) {
    assert.doesNotMatch(copy.text + copy.html, /#verify=|#invite=/);
    assert.equal(/MANAGE MY CUSTOMERS/.test(copy.html), copy.to === grant.sharedBy);
  }
  assert.equal((await state.stores.grants.get(`grant:${id}`, { type: 'json' })).revokedBy, grant.sharedBy);
});

test('seller OTP is six digits, rate-limited, single use and isolated from admin cookie', async () => {
  const store = createStore(), sent = [];
  const now = () => Date.UTC(2026, 0, 1);
  const deps = { getStore: async () => store, now, sendVerificationCode: async (code, email) => { sent.push({ code, email }); return true; } };
  const request = await requestSellerCode(makeEvent('POST', { email: 'Sales@primelinedist.com' }), deps);
  assert.equal(request.statusCode, 202);
  assert.equal(sent.length, 1);
  assert.match(sent[0].code, /^\d{6}$/);
  const challenge = request.multiValueHeaders['Set-Cookie'][0].split(';')[0];
  assert.ok(challenge.startsWith(SELLER_CHALLENGE_COOKIE + '='));
  const event = makeEvent('POST', { code: sent[0].code, email: 'other@primelinedist.com' }, challenge);
  const attempts = await Promise.all([verifySellerCode(event, deps), verifySellerCode(event, deps)]);
  assert.deepEqual(attempts.map(item => item.statusCode).sort(), [200, 401]);
  const sessionCookie = attempts.find(item => item.statusCode === 200).multiValueHeaders['Set-Cookie'][0].split(';')[0];
  assert.ok(sessionCookie.startsWith(SELLER_SESSION_COOKIE + '='));
  const auth = await getSellerAdminSession(makeEvent('GET', undefined, sessionCookie), deps);
  assert.equal(auth.session.email, 'sales@primelinedist.com');
  assert.equal(auth.session.resource, SELLER_RESOURCE);
  assert.equal(await getSellerAdminSession(makeEvent('GET', undefined, sessionCookie.replace(SELLER_SESSION_COOKIE, ADMIN_SESSION_COOKIE)), deps), null);
  assert.equal(await getAdminSession(makeEvent('GET', undefined, sessionCookie)), null);
  for (let index = 0; index < 4; index++) await requestSellerCode(makeEvent('POST', { email: 'sales@primelinedist.com' }), deps);
  assert.equal(sent.length, 3);
  await requestSellerCode(makeEvent('POST', { email: 'outside@example.com' }), deps);
  assert.equal(sent.length, 3);
});

test('seller OTP wrong attempts lock the challenge and expired seller sessions fail closed', async () => {
  const store = createStore();
  let time = Date.UTC(2026, 0, 1), code;
  const deps = { getStore: async () => store, now: () => time,
    sendVerificationCode: async value => { code = value; return true; } };
  const requested = await requestSellerCode(makeEvent('POST', { email: 'sales@primelinedist.com' }), deps);
  const cookie = requested.multiValueHeaders['Set-Cookie'][0].split(';')[0];
  const invalid = code === '000000' ? '111111' : '000000';
  for (let index = 0; index < 5; index++) {
    assert.equal((await verifySellerCode(makeEvent('POST', { code: invalid }, cookie), deps)).statusCode, 401);
  }
  assert.equal((await verifySellerCode(makeEvent('POST', { code }, cookie), deps)).statusCode, 401);
  const id = randomUUID();
  await store.setJSON(`seller:session:${id}`, { email: 'sales@primelinedist.com', resource: SELLER_RESOURCE, expiresAt: time + 1000 });
  const event = makeEvent('GET', undefined, `${SELLER_SESSION_COOKIE}=${id}`);
  assert.ok(await getSellerAdminSession(event, deps));
  time += 1000;
  assert.equal(await getSellerAdminSession(event, deps), null);
});

test('Super Admin transfers all customer ownership without changing access, links, sessions or creating duplicates', async () => {
  const state = fixture();
  const old = 'sales@primelinedist.com', next = 'new@primelinedist.com', email = 'buyer@example.com';
  const token = await inviteCustomer(state, '3-months');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const first = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
  assert.equal(first.statusCode, 200);
  const cookies = first.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const originalInvitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const id = originalInvitation.grantId;
  const originalGrant = await state.stores.grants.get(`grant:${id}`, { type: 'json' });
  const pendingToken = await createLegacyInvitation(state, '7-days', email, old, 'Taylor Morgan');
  const pending = await state.stores.invitations.get(`token:${hashToken(pendingToken)}`, { type: 'json' });
  await saveEmployeeProfile(next, 'New Seller', { getProfileStore: state.dependencies.getEmployeeProfileStore, now: state.dependencies.now });
  const admin = createCatalogGuestAdminHandler({ ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }) });
  const seller = owner => createCatalogGuestAdminHandler({ ...state.dependencies, getSellerSession: sellerSession(owner) });
  const request = { action: 'transfer-customer', customerEmail: ' BUYER@EXAMPLE.COM ', newSellerEmail: next, confirmed: true };
  assert.equal((await seller(old)(sellerEvent('POST', request))).statusCode, 403);
  assert.equal((await admin(makeEvent('POST', { ...request, newSellerEmail: 'outside@example.com' }))).statusCode, 400);
  assert.equal((await admin(makeEvent('POST', { ...request, confirmed: false }))).statusCode, 400);
  const release = await acquireGuestCustomerLock(email, state.dependencies);
  assert.equal((await admin(makeEvent('POST', request))).statusCode, 409);
  await release();
  assert.ok(responseBody(await seller(old)(sellerEvent('GET'))).total > 0);
  const oldSnapshot = await state.stores.index.get('snapshot', { type: 'json' });
  const oldRevision = await state.stores.index.get('revision', { type: 'json' });
  state.notifications.length = 0;
  const result = responseBody(await admin(makeEvent('POST', request)));
  assert.deepEqual(result, { transferred: true, changed: 3, copyStatus: 'accepted' });
  const grant = await state.stores.grants.get(`grant:${id}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  for (const [before, after] of [[originalGrant, grant], [originalInvitation, invitation]]) {
    assert.equal(after.sharedBy, next);
    assert.equal(after.sharedByName, 'New Seller');
    assert.equal(after.originalSharedBy, old);
    assert.equal(after.lastTransferredBy, ADMIN_EMAIL);
    for (const key of Object.keys(before).filter(key => !['sharedBy', 'sharedByName'].includes(key))) assert.deepEqual(after[key], before[key], key);
  }
  assert.equal((await state.stores.invitations.get(`invitation:${pending.invitationId}`, { type: 'json' })).sharedBy, next);
  assert.deepEqual(state.notifications.map(message => message.to).sort(), [ADMIN_EMAIL, old, next].sort());
  assert.ok(state.notifications.every(message => !/#invite=|#verify=/.test(message.text + message.html)));
  assert.match(state.notifications.find(message => message.to === next).html, /MANAGE MY CUSTOMERS/);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  assert.equal((await redeem(makeEvent('POST', { token, purpose: 'invite' }, cookies))).statusCode, 200);
  // Even an old snapshot cannot expose the transferred customer.
  await state.stores.index.setJSON('snapshot', oldSnapshot);
  await state.stores.index.setJSON('revision', oldRevision);
  assert.equal(responseBody(await seller(old)(sellerEvent('GET'))).total, 0);
  assert.ok(responseBody(await seller(next)(sellerEvent('GET', undefined, { refresh: '1' }))).total > 0);
  assert.equal((await seller(old)(sellerEvent('POST', { action: 'revoke', grantId: id }))).statusCode, 404);
  const share = owner => createCatalogStaffShareHandler({ ...state.dependencies, getEmployeeSession: async () => ({ email: owner }),
    sendAdminAccessEmail: async () => ({ status: 'accepted' }) });
  const shareRequest = makeEvent('POST', { staffFullName: 'New Seller', customerEmail: email, duration: '7-days' });
  assert.equal((await share(old)(shareRequest)).statusCode, 409);
  const activeIds = () => [...state.stores.grants.data.entries()].filter(([key, value]) =>
    key.startsWith('grant:') && JSON.parse(value).status === 'active').map(([key]) => key);
  const beforeShare = activeIds();
  assert.equal(responseBody(await share(next)(shareRequest)).existingAccess, true);
  assert.deepEqual(activeIds(), beforeShare);
});

test('interrupted transfer is explicit and retry completes without altering the grant', async () => {
  const state = fixture(), email = 'buyer@example.com';
  const token = await inviteCustomer(state);
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const key = `grant:${invitation.grantId}`, original = await state.stores.grants.get(key, { type: 'json' });
  const set = state.stores.grants.setJSON;
  state.stores.grants.setJSON = async () => { throw new Error('simulated storage failure'); };
  const admin = createCatalogGuestAdminHandler({ ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }) });
  const payload = { action: 'transfer-customer', customerEmail: email, newSellerEmail: 'new@primelinedist.com', confirmed: true };
  const failed = await admin(makeEvent('POST', payload));
  assert.equal(failed.statusCode, 503);
  assert.equal(responseBody(failed).changed, 1);
  assert.deepEqual(await state.stores.grants.get(key, { type: 'json' }), original);
  state.stores.grants.setJSON = set;
  assert.equal(responseBody(await admin(makeEvent('POST', payload))).transferred, true);
  const grant = await state.stores.grants.get(key, { type: 'json' });
  assert.equal(grant.sharedBy, payload.newSellerEmail);
  assert.equal(grant.expiresAt, original.expiresAt);
  assert.equal(responseBody(await admin(makeEvent('POST', payload))).changed, 0);
});

test('bulk transfer previews unique customers, resumes safely, skips mixed owners and sends one branded summary per recipient', async () => {
  const state = fixture(), source = 'sales@primelinedist.com', target = 'new@primelinedist.com';
  const token = await inviteCustomer(state, '3-months', 'first@example.com');
  const redemption = await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const cookies = redemption.multiValueHeaders['Set-Cookie'].map(value => value.split(';')[0]).join('; ');
  const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const grantKey = `grant:${invitation.grantId}`;
  const original = await state.stores.grants.get(grantKey, { type: 'json' });
  await createLegacyInvitation(state, '7-days', 'second@example.com', source, 'Taylor');
  await createLegacyInvitation(state, '7-days', 'second@example.com', source, 'Taylor');
  await createLegacyInvitation(state, '7-days', 'mixed@example.com', source, 'Taylor');
  await createLegacyInvitation(state, '7-days', 'mixed@example.com', 'other@primelinedist.com', 'Other');
  const messages = [];
  let rejectTarget = true;
  const admin = createCatalogGuestAdminHandler({ ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendBulkTransferEmail: async (message, key) => {
      messages.push({ ...message, key });
      return { status: rejectTarget && message.to === target ? 'failed' : 'accepted' };
    } });
  const pair = { source, target };
  const previewEvent = { ...makeEvent('GET'), queryStringParameters: { ...pair, bulkTransferPreview: '1' } };
  const seller = createCatalogGuestAdminHandler({ ...state.dependencies, getSellerSession: sellerSession(source) });
  assert.equal((await seller({ ...previewEvent, queryStringParameters: { ...previewEvent.queryStringParameters, scope: 'mine' } })).statusCode, 403);
  assert.equal((await seller(sellerEvent('POST', { ...pair, action: 'bulk-transfer-start' }))).statusCode, 403);
  const plan = responseBody(await admin(previewEvent));
  assert.equal(plan.total, 2);
  assert.deepEqual(plan.skipped, ['mixed@example.com']);
  assert.equal((await admin(makeEvent('POST', { ...pair, action: 'bulk-transfer-start', confirmed: true, fingerprint: 'bad' }))).statusCode, 409);
  let job = responseBody(await admin(makeEvent('POST', { ...pair, action: 'bulk-transfer-start', confirmed: true, fingerprint: plan.fingerprint })));
  assert.equal(job.processed, 0);
  const advance = () => admin(makeEvent('POST', { ...pair, action: 'bulk-transfer-step', id: job.id }));
  const release = await acquireGuestCustomerLock('first@example.com', state.dependencies);
  assert.equal((await advance()).statusCode, 409);
  await release();
  job = responseBody(await advance());
  assert.equal(job.processed, 1);
  assert.equal(job.transferred, 1);
  assert.equal(messages.length, 0);
  assert.equal(responseBody(await admin(previewEvent)).resume.id, job.id);
  const grant = await state.stores.grants.get(grantKey, { type: 'json' });
  assert.equal(grant.sharedBy, target);
  assert.equal(grant.expiresAt, original.expiresAt);
  assert.equal(grant.id, original.id);
  assert.equal((await createCatalogGuestSessionHandler(state.dependencies)(makeEvent('GET', undefined, cookies))).statusCode, 200);
  job = responseBody(await advance());
  assert.equal(job.processed, 2);
  assert.equal(job.transferred, 2);
  assert.equal(job.issues.length, 1);
  assert.equal(messages.length, 0);
  job = responseBody(await advance());
  assert.equal(job.copyStatus, 'failed');
  assert.equal(job.done, false);
  assert.deepEqual(messages.map(m => m.to).sort(), [ADMIN_EMAIL, source, target].sort());
  const targetEmail = messages.find(m => m.to === target);
  assert.match(targetEmail.html, /Your catalog customers have been transferred/);
  assert.match(targetEmail.html, /MANAGE MY CUSTOMERS/);
  assert.ok(messages.every(m => !/#invite=|#verify=/.test(m.text + m.html)));
  rejectTarget = false;
  job = responseBody(await advance());
  assert.equal(job.done, true);
  assert.equal(messages.filter(m => m.to === target).at(-1).key, targetEmail.key);
  assert.equal(messages.filter(m => m.to === target).at(-1).html, targetEmail.html);
  assert.match(targetEmail.html, /#seller=/);
  assert.equal(messages.length, 4); // Only the failed recipient is retried.
  const count = messages.length;
  assert.equal(responseBody(await advance()).done, true);
  assert.equal(messages.length, count);
  assert.equal(responseBody(await admin(previewEvent)).total, 0);
});

test('bulk transfer resumes after a partial record write without taking unrelated ownership', async () => {
  const state = fixture(), source = 'sales@primelinedist.com', target = 'new@primelinedist.com';
  const token = await inviteCustomer(state);
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST', { token, purpose: 'invite' }));
  const admin = createCatalogGuestAdminHandler({ ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendBulkTransferEmail: async () => ({ status: 'accepted' }) });
  const pair = { source, target };
  const preview = responseBody(await admin({ ...makeEvent('GET'), queryStringParameters: { ...pair, bulkTransferPreview: '1' } }));
  const job = responseBody(await admin(makeEvent('POST', { ...pair, action: 'bulk-transfer-start', confirmed: true, fingerprint: preview.fingerprint })));
  const step = () => admin(makeEvent('POST', { ...pair, action: 'bulk-transfer-step', id: job.id }));
  const set = state.stores.grants.setJSON;
  state.stores.grants.setJSON = async () => { throw new Error('temporary storage failure'); };
  assert.equal((await step()).statusCode, 503);
  state.stores.grants.setJSON = set;
  const result = responseBody(await step());
  assert.equal(result.transferred, 1);
  assert.equal(result.processed, 1);
  assert.equal(responseBody(await step()).done, true);
});

test('Super Admin supervision scopes the salesperson panel without adopting seller identity', async () => {
  const state = fixture();
  const owner = 'sales@primelinedist.com', other = 'other@primelinedist.com';
  const ownId = randomUUID(), otherId = randomUUID();
  const base = { duration: '7-days', status: 'active', expiresAt: state.now + 60000 };
  const own = { ...base, id: ownId, invitationId: randomUUID(), email: 'owned@example.com', sharedBy: owner };
  const foreign = { ...base, id: otherId, invitationId: randomUUID(), email: 'foreign@example.com', sharedBy: other };
  await state.stores.grants.setJSON(`grant:${ownId}`, own);
  await state.stores.grants.setJSON(`grant:${otherId}`, foreign);
  let sellerAuthCalls = 0;
  const handler = createCatalogGuestAdminHandler({ ...state.dependencies,
    authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    getSellerSession: async () => { sellerAuthCalls++; return null; }
  });
  const event = (method, body, query = {}) => ({ ...makeEvent(method, body),
    queryStringParameters: { scope: 'supervise', seller: owner, ...query } });
  const listing = responseBody(await handler(event('GET')));
  assert.equal(listing.supervisorMode, true);
  assert.equal(listing.viewedSeller, owner);
  assert.equal(listing.sellerMode, true);
  assert.equal(listing.isSuperAdmin, false);
  assert.equal(listing.total, 1);
  assert.equal(listing.entries[0].id, ownId);
  assert.equal(listing.entries[0].canDelete, false);
  assert.equal(listing.entries[0].canExtend, true);
  assert.equal(listing.snapshotId, null);
  assert.equal((await handler(event('GET', undefined, { seller: 'outside@example.com' }))).statusCode, 400);
  assert.equal((await handler(event('GET', undefined, { history: ownId }))).statusCode, 403);
  assert.equal((await handler(event('POST', { action: 'transfer-customer', customerEmail: own.email, newSellerEmail: other, confirmed: true }))).statusCode, 403);
  assert.equal((await handler(event('POST', { action: 'revoke', grantId: otherId }))).statusCode, 404);
  assert.equal((await handler(event('POST', { action: 'extend', grantId: ownId, duration: 'permanent', notifyCustomer: false }))).statusCode, 200);
  let changed = await state.stores.grants.get(`grant:${ownId}`, { type: 'json' });
  assert.equal(changed.sharedBy, owner);
  assert.equal(changed.lastExtendedBy, ADMIN_EMAIL);
  assert.equal(changed.expiresAt, null);
  assert.deepEqual(state.notifications.map(message => message.to).sort(), [ADMIN_EMAIL, owner].sort());
  assert.ok(state.notifications.every(message => message.text.includes(ADMIN_EMAIL)));
  assert.equal((await handler(event('POST', resetPayload(ownId, false)))).statusCode, 200);
  changed = await state.stores.grants.get(`grant:${ownId}`, { type: 'json' });
  assert.equal(changed.deviceResetAudit.at(-1).administrator, ADMIN_EMAIL);
  assert.equal((await handler(event('POST', { action: 'revoke', grantId: ownId }))).statusCode, 200);
  changed = await state.stores.grants.get(`grant:${ownId}`, { type: 'json' });
  assert.equal(changed.revokedBy, ADMIN_EMAIL);
  assert.equal(changed.sharedBy, owner);
  assert.equal(sellerAuthCalls, 0);
  assert.deepEqual(await state.stores.grants.get(`grant:${otherId}`, { type: 'json' }), foreign);
  const unprivileged = createCatalogGuestAdminHandler({ ...state.dependencies, authorizeAdmin: async () => ({ ok: false }),
    getSellerSession: sellerSession(owner) });
  assert.equal((await unprivileged(event('GET'))).statusCode, 401);
  const nonAdmin = createCatalogGuestAdminHandler({ ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: owner } }) });
  assert.equal((await nonAdmin(event('GET'))).statusCode, 403);
});

test('personal seller email links authenticate once, expire, and cannot create Admin sessions', async () => {
  const state = fixture();
  const owner = 'sales@primelinedist.com';
  const messages = [];
  const invite = { customerEmail: 'buyer@example.com', sharedBy: owner, sharedByName: 'Taylor', duration: '7-days' };
  const deps = { ...state.dependencies, getStore: async () => state.stores.admin,
    sendEmail: async message => { messages.push(message); return true; } };
  await sendCatalogShareNotification(invite, owner, deps);
  await sendCatalogShareNotification(invite, ADMIN_EMAIL, deps);
  const token = messages.find(m => m.to === owner).text.match(/#seller=([a-f0-9.\d]+\.[A-Za-z0-9_-]{43})/)?.[1];
  assert.ok(token);
  assert.doesNotMatch(messages.find(m => m.to === ADMIN_EMAIL).text, /#seller=/);
  assert.ok([...state.stores.admin.data.values()].every(value => !value.includes(token)));
  const cross = makeEvent('POST', { sellerToken: token });
  cross.headers.origin = 'https://evil.example';
  assert.equal((await verifySellerCode(cross, deps)).statusCode, 403);
  const submitted = makeEvent('POST', { sellerToken: token, email: 'other@primelinedist.com' });
  const responses = await Promise.all([verifySellerCode(submitted, deps), verifySellerCode(submitted, deps)]);
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 401]);
  const cookie = responses.find(response => response.statusCode === 200).multiValueHeaders['Set-Cookie'][0].split(';')[0];
  const session = await getSellerAdminSession(makeEvent('GET', undefined, cookie), deps);
  assert.equal(session.session.email, owner);
  assert.equal(session.session.resource, SELLER_RESOURCE);
  assert.equal(await getAdminSession(makeEvent('GET', undefined, cookie)), null);
  assert.equal((await verifySellerCode(submitted, deps)).statusCode, 401);
  const expired = await issueSellerMagicToken(owner, deps);
  state.setNow(state.now + SELLER_MAGIC_LIFETIME_MS + 1);
  assert.equal((await verifySellerCode(makeEvent('POST', { sellerToken: expired }), deps)).statusCode, 401);
  await issueSellerMagicToken(owner, deps);
  assert.equal([...state.stores.admin.data.keys()].filter(key => key.startsWith('seller:magic:')).length, 1);
});

test('staff PDF bridge reuses verified staff identity, caps expiry and stops when original session is gone', async () => {
  const state = fixture();
  const staffId = randomUUID();
  let employee = { sessionId: staffId, email: 'sales@primelinedist.com', resource: 'catalog-pdf',
    expiresAt: state.now + 600000 };
  const deps = { getStore: async () => state.stores.admin, now: state.dependencies.now,
    getEmployeeSession: async () => employee };
  const event = makeEvent('POST', { staffSession: true, email: ADMIN_EMAIL });
  const response = await verifySellerCode(event, deps);
  assert.equal(response.statusCode, 200);
  const cookie = response.multiValueHeaders['Set-Cookie'][0].split(';')[0];
  assert.match(response.multiValueHeaders['Set-Cookie'][0], /Max-Age=600/);
  const session = await getSellerAdminSession(makeEvent('GET', undefined, cookie), deps);
  assert.equal(session.session.email, employee.email);
  assert.equal(session.session.expiresAt, employee.expiresAt);
  assert.equal(session.session.staffSessionId, staffId);
  assert.equal(await getAdminSession(makeEvent('GET', undefined, cookie)), null);
  employee = { ...employee, resource: 'other' };
  assert.equal((await verifySellerCode(event, deps)).statusCode, 401);
  employee = null;
  assert.equal(await getSellerAdminSession(makeEvent('GET', undefined, cookie), deps), null);
  assert.equal((await verifySellerCode(event, deps)).statusCode, 401);
});

test('staff catalog endpoints reuse the selected seller session and reject missing seller authorization', async () => {
  const state = fixture();
  const seller = 'sales@primelinedist.com';
  const other = 'other@primelinedist.com';
  const deps = {
    ...state.dependencies,
    getEmployeeSession: async () => ({ email: other }),
    getSellerSession: async () => ({ session: { email: seller, resource: 'catalog-seller' } }),
    getEmployeeProfile: async email => ({ email, fullName: 'Seller' })
  };
  const event = makeEvent('GET');
  event.queryStringParameters = { scope: 'mine' };
  const share = await createCatalogStaffShareHandler(deps)(event);
  assert.equal(share.statusCode, 200);
  assert.equal(JSON.parse(share.body).email, seller);
  assert.equal((await createCatalogStaffDownloadHandler(deps)(event)).statusCode, 302);
  const missing = { ...deps, getSellerSession: async () => null };
  assert.equal((await createCatalogStaffShareHandler(missing)(event)).statusCode, 401);
  assert.equal((await createCatalogStaffDownloadHandler(missing)(event)).statusCode, 401);
  event.queryStringParameters = null;
  assert.equal(JSON.parse((await createCatalogStaffShareHandler(deps)(event)).body).email, other);
});

test('permanent invitation works after the old 30-day deadline, including legacy pending records', async () => {
  for (const legacy of [false, true]) {
    const state = fixture();
    const token = await inviteCustomer(state, 'permanent');
    const pointer = await state.stores.invitations.get(`token:${hashToken(token)}`, { type: 'json' });
    const key = `invitation:${pointer.invitationId}`;
    const invitation = await state.stores.invitations.get(key, { type: 'json' });
    assert.equal(invitation.expiresAt, null);
    if (legacy) await state.stores.invitations.setJSON(key, {
      ...invitation, expiresAt: state.now + GUEST_INVITATION_LIFETIME_MS
    });
    state.setNow(state.now + 365 * 86400000);
    const redeem = createCatalogGuestRedeemHandler(state.dependencies);
    for (let i = 0; i < 2; i++) {
      const result = await redeem(makeEvent('POST', { token, purpose: 'invite' }));
      assert.equal(result.statusCode, 200);
      assert.equal(responseBody(result).expiresAt, null);
    }
  }
});

test('conversion to permanent restores original and historical verification links, including used and expired links', async () => {
  const state = fixture();
  const original = await inviteCustomer(state, '7-days');
  const redeem = createCatalogGuestRedeemHandler(state.dependencies);
  const event = (token, purpose = 'verify') => makeEvent('POST', { token, purpose });
  assert.equal((await redeem(event(original, 'invite'))).statusCode, 200);
  const pointer = await state.stores.invitations.get(`token:${hashToken(original)}`, { type: 'json' });
  const invitation = await state.stores.invitations.get(`invitation:${pointer.invitationId}`, { type: 'json' });
  const grant = await state.stores.grants.get(`grant:${invitation.grantId}`, { type: 'json' });
  const used = await createGuestVerification(grant, state.dependencies);
  const expired = await createGuestVerification(grant, state.dependencies);
  const legacyUsed = await createGuestVerification(grant, state.dependencies);
  for (const link of [used,expired,legacyUsed]) {
    const key = `verification:${grant.id}:${hashToken(link.token)}`;
    await state.stores.verifications.setJSON(key,{...(await state.stores.verifications.get(key,{type:'json'})),expiresAt:state.now+900000});
  }
  await state.stores.claims.setJSON(`claim:${hashToken(legacyUsed.token)}`, { usedAt: state.now });
  assert.equal((await redeem(event(used.token))).statusCode, 200);
  assert.equal((await redeem(event(used.token))).statusCode, 409);
  assert.equal((await redeem(event(legacyUsed.token))).statusCode, 409);
  state.setNow(state.now + 8 * 86400000);
  assert.equal((await redeem(event(expired.token))).statusCode, 401);
  assert.equal((await redeem(event(original, 'invite'))).statusCode, 401);
  const messages = [];
  const admin = createCatalogGuestAdminHandler({
    ...state.dependencies, authorizeAdmin: async () => ({ ok: true, session: { email: ADMIN_EMAIL } }),
    sendAdminAccessEmail: async message => { messages.push(message); return { status: 'accepted' }; }
  });
  assert.equal((await admin(makeEvent('POST', { action: 'extend', grantId: grant.id, duration: 'permanent', notifyCustomer: true }))).statusCode, 200);
  assert.match(messages[0].text, /private link has no expiration/);
  const extended = emailToken(messages[0], 'verify');
  assert.equal((await admin(makeEvent('POST', { action: 'resend-access', grantId: grant.id }))).statusCode, 200);
  const resent = emailToken(messages.filter(message => message.to === grant.email).at(-1), 'verify');
  await createCatalogGuestRequestLinkHandler(state.dependencies)(makeEvent('POST', { email: grant.email }));
  const recoveredEmail = state.emails.at(-1);
  assert.match(recoveredEmail.text, /reusable, no expiration/);
  const recovered = emailToken(recoveredEmail, 'verify');
  state.setNow(state.now + 365 * 86400000);
  const tokens = [[original, 'invite'], ...[used.token, expired.token, legacyUsed.token, extended, resent, recovered].map(token => [token, 'verify'])];
  for (const [token, purpose] of tokens) {
    for (let i = 0; i < 2; i++) {
      const response = await redeem(event(token, purpose));
      assert.equal(response.statusCode, 200);
      assert.equal(responseBody(response).expiresAt, null);
    }
  }
  assert.equal((await admin(makeEvent('POST', { action: 'revoke', grantId: grant.id }))).statusCode, 200);
  for (const [token, purpose] of tokens) assert.equal((await redeem(event(token, purpose))).statusCode, 401);
});

const entryFixture = state => {
  const entryStore = createStore();
  const messages = [];
  const handler = createGuestEntryHandler({ ...state.dependencies,
    getEntryStore: async () => entryStore, createCode: () => 123456,
    sendCodeEmail: async message => { messages.push(message); return true; },
    sendRenewalEmail: async message => { messages.push(message); return {status:'accepted'}; },
    sellerMagicToken: 'test-seller-token'
  });
  const call = (action, email, payload={}, cookies='') => handler(makeEvent('POST',{action,email,...payload},cookies));
  const request = async email => {
    const response = await call('request',email);
    const cookie = response.multiValueHeaders?.['Set-Cookie']?.[0]?.split(';')[0];
    return {response,cookie:cookie ? cookie + '; ' + GUEST_DEVICE_COOKIE + '=11111111-1111-4111-8111-111111111119' : ''};
  };
  return { entryStore, messages, call, request };
};

test('customer entry sends a scoped six-digit code, opens a pending invitation, and never creates a staff session', async () => {
  const state=fixture();
  const token=await inviteCustomer(state,'7-days');
  const app=entryFixture(state);
  const unknown=await app.request('nobody@example.com');
  assert.equal(responseBody(unknown.response).state,'unavailable');
  assert.equal(app.messages.length,0);
  assert.equal((await app.request('someone@primelinedist.com')).response.statusCode,400);
  const {response,cookie}=await app.request('buyer@example.com');
  assert.equal(responseBody(response).state,'code');
  assert.equal(responseBody(response).sellerEmail,undefined);
  assert.match(app.messages[0].text,/123456/);
  assert.equal((await app.call('verify','other@example.com',{code:'123456'},cookie)).statusCode,401);
  assert.equal((await app.call('verify','buyer@example.com',{code:'000000'},cookie)).statusCode,401);
  const verified=await app.call('verify','buyer@example.com',{code:'123456'},cookie);
  assert.equal(verified.statusCode,200);
  assert.equal(responseBody(verified).resource,'catalog-guest');
  assert.ok(verified.multiValueHeaders['Set-Cookie'].every(value=>!value.startsWith('access_session=')));
  assert.equal((await app.call('verify','buyer@example.com',{code:'123456'},cookie)).statusCode,401);
  const again=await app.request('buyer@example.com');
  assert.equal((await app.call('verify','buyer@example.com',{code:'123456'},again.cookie)).statusCode,200);
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST',{purpose:'invite',token}))).statusCode,200);
});

test('expired guest renewal requires verified email, saves profile and sends seller, private admin copy and customer confirmation without renewing', async () => {
  const state=fixture();
  const token=await inviteCustomer(state,'7-days');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST',{purpose:'invite',token}));
  const pointer=await state.stores.invitations.get('token:'+hashToken(token),{type:'json'});
  const invitation=await state.stores.invitations.get('invitation:'+pointer.invitationId,{type:'json'});
  const grantKey='grant:'+invitation.grantId;
  const before=await state.stores.grants.get(grantKey,{type:'json'});
  state.setNow(before.expiresAt+1);
  const app=entryFixture(state);
  const {response,cookie}=await app.request('buyer@example.com');
  assert.equal(responseBody(response).sellerEmail,undefined);
  assert.equal((await app.call('renew','buyer@example.com',{name:'Unauthenticated'},cookie)).statusCode,401);
  const verified=await app.call('verify','buyer@example.com',{code:'123456'},cookie);
  assert.equal(responseBody(verified).state,'expired');
  assert.equal(responseBody(verified).sellerEmail,'sales@primelinedist.com');
  assert.equal(responseBody(verified).email,'buyer@example.com');
  const result=await app.call('renew','buyer@example.com',{name:'Test Customer',company:'Test Company',message:'Please renew',owner:'attacker@example.com'},cookie);
  assert.equal(responseBody(result).state,'submitted');
  assert.deepEqual(app.messages.slice(1).map(m=>m.to),['sales@primelinedist.com',ADMIN_EMAIL,'buyer@example.com']);
  assert.match(app.messages[1].html,/REVIEW CUSTOMER ACCESS/);
  assert.match(app.messages[1].html,/Your customer’s catalog access has expired/);
  assert.match(app.messages[1].html,/Your customer has requested a renewal/);
  assert.ok(app.messages[1].html.indexOf('REVIEW CUSTOMER ACCESS') < app.messages[1].html.indexOf('CUSTOMER DETAILS'));
  assert.doesNotMatch(app.messages[1].html,/No access has been extended automatically/);
  assert.match(app.messages[1].html,/#seller=test-seller-token/);
  assert.match(app.messages[3].html,/YOUR SALES REPRESENTATIVE/);
  assert.match(app.messages[3].html,/Taylor Morgan/);
  assert.match(app.messages[3].html,/mailto:sales@primelinedist.com/);
  assert.match(app.messages[3].text,/Taylor Morgan/);
  assert.match(app.messages[2].html,/SUPER ADMIN COPY/);
  assert.match(app.messages[2].text,/This is a Super Admin copy of the catalog renewal request/);
  assert.match(app.messages[2].subject,/^Copy:/);
  assert.doesNotMatch(app.messages[1].html,/SUPER ADMIN COPY/);
  assert.doesNotMatch(app.messages[3].html,/SUPER ADMIN COPY/);
  assert.doesNotMatch(app.messages[2].html,/#seller=/);
  assert.doesNotMatch(app.messages[3].html,/#seller=/);
  assert.ok(app.messages.slice(1).every(m=>m.html.includes('Logo1500.png')));
  const updated=await state.stores.grants.get(grantKey,{type:'json'});
  assert.equal(updated.expiresAt,before.expiresAt);
  assert.equal(updated.customerName,'Test Customer');
  assert.equal(updated.customerCompany,'Test Company');
  const saved=await app.entryStore.get('profile:'+hashEmail('buyer@example.com'),{type:'json'});
  assert.equal(saved.company,'Test Company');
  assert.equal((await app.entryStore.list({prefix:'renewal:'})).blobs.length,1);
  assert.equal((await app.call('renew','buyer@example.com',{name:'duplicate'},cookie)).statusCode,401);
  const second=await app.request('buyer@example.com');
  const verifiedAgain=await app.call('verify','buyer@example.com',{code:'123456'},second.cookie);
  assert.equal(responseBody(verifiedAgain).name,'Test Customer');
  assert.equal(responseBody(verifiedAgain).company,'Test Company');
  assert.equal((await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST',{purpose:'invite',token}))).statusCode,401);
});

test('renewal confirmation falls back to the assigned employee profile when the grant has no name', async () => {
  const state=fixture();
  const token=await inviteCustomer(state,'7-days');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST',{purpose:'invite',token}));
  const pointer=await state.stores.invitations.get('token:'+hashToken(token),{type:'json'});
  const invitation=await state.stores.invitations.get('invitation:'+pointer.invitationId,{type:'json'});
  const key='grant:'+invitation.grantId;
  const grant=await state.stores.grants.get(key,{type:'json'});
  await state.stores.grants.setJSON(key,{...grant,sharedByName:null});
  await saveEmployeeProfile(grant.sharedBy,'Verified Sales Representative',{getProfileStore:state.dependencies.getEmployeeProfileStore,now:state.dependencies.now});
  state.setNow(grant.expiresAt+1);
  const app=entryFixture(state);
  const {cookie}=await app.request(grant.email);
  assert.equal(responseBody(await app.call('verify',grant.email,{code:'123456'},cookie)).state,'expired');
  assert.equal(responseBody(await app.call('renew',grant.email,{name:'<Demo>',ownerName:'Untrusted Name'},cookie)).state,'submitted');
  assert.match(app.messages[1].html,/&lt;Demo&gt;/);
  assert.match(app.messages[3].html,/Verified Sales Representative/);
  assert.doesNotMatch(app.messages[3].html,/Untrusted Name|#seller=/);
  assert.match(app.messages[3].text,/sales@primelinedist.com/);
  assert.equal((await state.stores.grants.get(key,{type:'json'})).expiresAt,grant.expiresAt);
});

test('supervisory-copy labeling distinguishes admin copies from seller and customer emails', () => {
  const original={to:ADMIN_EMAIL,subject:'Prime Line | Catalog invitation sent',text:'Notice',html:'<p>Notice</p>'};
  const copy=labelCatalogAdminCopy(original,'the catalog invitation for buyer@example.com');
  assert.match(copy.subject,/^Copy:/);
  assert.match(copy.text,/This is a Super Admin copy/);
  assert.match(copy.html,/SUPER ADMIN COPY/);
  assert.match(copy.html,/buyer@example.com/);
  for (const to of ['seller@primelinedist.com','buyer@example.com']) {
    const message={...original,to};
    assert.deepEqual(labelCatalogAdminCopy(message,'the invitation'),message);
  }
  assert.equal(original.subject,'Prime Line | Catalog invitation sent');
});

test('a guest access code cannot authorize a revoked grant or be used twice concurrently', async () => {
  const state=fixture();
  const token=await inviteCustomer(state,'permanent');
  await createCatalogGuestRedeemHandler(state.dependencies)(makeEvent('POST',{purpose:'invite',token}));
  const app=entryFixture(state);
  const {cookie}=await app.request('buyer@example.com');
  const results=await Promise.all([app.call('verify','buyer@example.com',{code:'123456'},cookie),app.call('verify','buyer@example.com',{code:'123456'},cookie)]);
  assert.equal(results.filter(r=>r.statusCode===200).length,1);
  const next=await app.request('buyer@example.com');
  const pointer=await state.stores.invitations.get('token:'+hashToken(token),{type:'json'});
  const invitation=await state.stores.invitations.get('invitation:'+pointer.invitationId,{type:'json'});
  const grant=await state.stores.grants.get('grant:'+invitation.grantId,{type:'json'});
  await state.stores.grants.setJSON('grant:'+grant.id,{...grant,revokedAt:state.now,status:'revoked'});
  const result=await app.call('verify','buyer@example.com',{code:'123456'},next.cookie);
  assert.equal(responseBody(result).state,'unavailable');
  assert.equal(result.multiValueHeaders,undefined);
});
