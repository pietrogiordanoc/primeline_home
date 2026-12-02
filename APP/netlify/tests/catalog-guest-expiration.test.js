import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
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
    async getWithMetadata(key) {
      return data.has(key) ? { data: JSON.parse(data.get(key)), etag: etag(key) } : null;
    },
    async setJSON(key, value, options = {}) {
      if (options.onlyIfNew && data.has(key)) return { modified: false };
      if (options.onlyIfMatch && (!data.has(key) || etag(key) !== options.onlyIfMatch)) {
        return { modified: false };
      }
      data.set(key, JSON.stringify(value));
      return { modified: true, etag: etag(key), data: value };
    },
    async list({ prefix = '' } = {}) {
      return { blobs: [...data.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) };
    }
  };
};

const makeDependencies = ({ invitations = [], grants = [], now, sendExpirationEmail }) => {
  const invitationStore = createStore();
  const grantStore = createStore();
  const notificationStore = createStore();
  invitations.forEach(invitation => invitationStore.data.set(
    `invitation:${invitation.id}`, JSON.stringify(invitation)
  ));
  grants.forEach(grant => grantStore.data.set(`grant:${grant.id}`, JSON.stringify(grant)));
  return {
    invitationStore,
    grantStore,
    notificationStore,
    dependencies: {
      getInvitationStore: async () => invitationStore,
      getGrantStore: async () => grantStore,
      getExpirationNotificationStore: async () => notificationStore,
      now: () => now,
      sendExpirationEmail,
      listRecords: async (store, prefix) => Promise.all((await store.list({ prefix })).blobs.map(({ key }) =>
        store.get(key, { type: 'json' })
      ))
    }
  };
};

test('sends one Super Admin email for an expired pending invitation and records the event', async () => {
  const now = Date.UTC(2026, 11, 1);
  const expiresAt = now - 60_000;
  const invitation = {
    id: 'pending-invitation',
    customerEmail: 'buyer@example.com',
    customerName: 'Jordan <Lee>',
    sharedBy: 'sales@primelinedist.com',
    sharedByName: 'Taylor Morgan',
    status: 'pending',
    expiresAt,
    usedAt: null
  };
  const emails = [];
  const state = makeDependencies({
    invitations: [invitation],
    now,
    sendExpirationEmail: async (email, key) => {
      emails.push({ email, key });
      return { status: 'accepted' };
    }
  });

  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 1, failed: 0, unknown: 0 });
  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 0, failed: 0, unknown: 0 });
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].email.to, ADMIN_EMAIL);
  assert.match(emails[0].email.text, /Jordan <Lee>/);
  assert.match(emails[0].email.text, /buyer@example\.com/);
  assert.match(emails[0].email.text, /Taylor Morgan \(sales@primelinedist\.com\)/);
  assert.ok(emails[0].email.text.includes(new Date(expiresAt).toISOString()));
  assert.match(emails[0].email.html, /Jordan &lt;Lee&gt;/);
  assert.equal(emails[0].key, `catalog-expiration/${createHash('sha256').update(`pending-invitation:${expiresAt}`).digest('hex')}`);
  assert.deepEqual(await state.invitationStore.get('invitation:pending-invitation', { type: 'json' }), invitation);
  assert.equal((await state.notificationStore.list({ prefix: 'expiration:' })).blobs.length, 1);
});

test('notifies once for expired redeemed access, but ignores live, permanent and revoked records', async () => {
  const now = Date.UTC(2026, 11, 1);
  const expiredAt = now - 1;
  const invitations = [
    { id: 'redeemed', grantId: 'grant-redeemed', customerEmail: 'buyer@example.com', sharedBy: 'sales@primelinedist.com', sharedByName: 'Original Sales', status: 'redeemed', usedAt: expiredAt },
    { id: 'live', grantId: 'grant-live', customerEmail: 'live@example.com', status: 'redeemed', usedAt: expiredAt },
    { id: 'permanent', grantId: 'grant-permanent', customerEmail: 'permanent@example.com', status: 'redeemed', usedAt: expiredAt },
    { id: 'revoked', grantId: 'grant-revoked', customerEmail: 'revoked@example.com', status: 'redeemed', usedAt: expiredAt }
  ];
  const grants = [
    { id: 'grant-redeemed', invitationId: 'redeemed', email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com', sharedByName: 'Original Sales', status: 'active', expiresAt: expiredAt },
    { id: 'grant-live', invitationId: 'live', email: 'live@example.com', status: 'active', expiresAt: now + 60_000 },
    { id: 'grant-permanent', invitationId: 'permanent', email: 'permanent@example.com', status: 'active', expiresAt: null },
    { id: 'grant-revoked', invitationId: 'revoked', email: 'revoked@example.com', status: 'active', expiresAt: expiredAt, revokedAt: now - 100 }
  ];
  const emails = [];
  const state = makeDependencies({
    invitations,
    grants,
    now,
    sendExpirationEmail: async (email) => {
      emails.push(email);
      return { status: 'accepted' };
    }
  });

  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 1, failed: 0, unknown: 0 });
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /Original Sales \(sales@primelinedist\.com\)/);
  assert.deepEqual(await state.grantStore.get('grant:grant-redeemed', { type: 'json' }), grants[0]);
});

test('retries definite Resend failures with the same idempotency key and does not retry unknown outcomes', async () => {
  const now = Date.UTC(2026, 11, 1);
  const invitations = [
    { id: 'retry', customerEmail: 'retry@example.com', status: 'pending', expiresAt: now - 1, sharedBy: 'sales@primelinedist.com' },
    { id: 'unknown', customerEmail: 'unknown@example.com', status: 'pending', expiresAt: now - 2, sharedBy: 'sales@primelinedist.com' }
  ];
  const keys = [];
  let calls = 0;
  const state = makeDependencies({
    invitations,
    now,
    sendExpirationEmail: async (_email, key) => {
      keys.push(key);
      calls++;
      if (key.includes(createHash('sha256').update(`retry:${now - 1}`).digest('hex'))) {
        return { status: calls === 1 ? 'failed' : 'accepted' };
      }
      return { status: 'unknown' };
    }
  });

  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 0, failed: 1, unknown: 1 });
  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 1, failed: 0, unknown: 0 });
  assert.equal(keys.filter(key => key.includes(createHash('sha256').update(`retry:${now - 1}`).digest('hex'))).length, 2);
  assert.equal(keys.filter(key => key.includes(createHash('sha256').update(`unknown:${now - 2}`).digest('hex'))).length, 1);
});
