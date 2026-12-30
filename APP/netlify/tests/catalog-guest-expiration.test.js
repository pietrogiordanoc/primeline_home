import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
import { consumeSellerMagicToken } from '../shared/catalog-seller-link.js';
import { hashEmail } from '../shared/catalog-guest-access.js';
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
    async delete(key) {
      data.delete(key);
    },
    async list({ prefix = '' } = {}) {
      return { blobs: [...data.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) };
    }
  };
};

const makeDependencies = ({ invitations = [], grants = [], now, sendExpirationEmail, sendSellerExpirationEmail = async () => ({ status: 'accepted' }) }) => {
  const invitationStore = createStore();
  const grantStore = createStore();
  const notificationStore = createStore();
  const sellerAuthStore = createStore();
  invitations.forEach(invitation => invitationStore.data.set(
    `invitation:${invitation.id}`, JSON.stringify(invitation)
  ));
  grants.forEach(grant => grantStore.data.set(`grant:${grant.id}`, JSON.stringify(grant)));
  return {
    invitationStore,
    grantStore,
    notificationStore,
    sellerAuthStore,
    dependencies: {
      getInvitationStore: async () => invitationStore,
      getGrantStore: async () => grantStore,
      getExpirationNotificationStore: async () => notificationStore,
      now: () => now,
      sendExpirationEmail,
      sendSellerExpirationEmail,
      getSellerAuthStore: async () => sellerAuthStore,
      listRecords: async (store, prefix) => Promise.all((await store.list({ prefix })).blobs.map(({ key }) =>
        store.get(key, { type: 'json' })
      ))
    }
  };
};

test('notifies admin and seller once for an unused expired invitation, with distinct wording', async () => {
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
  const emails = [], seller = [];
  const state = makeDependencies({
    sendSellerExpirationEmail: async email => { seller.push(email); return { status: 'accepted' }; },
    invitations: [invitation],
    now,
    sendExpirationEmail: async (email, key) => {
      emails.push({ email, key });
      return { status: 'accepted' };
    }
  });

  const first = await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(first.sent, 1);
  assert.equal(first.seller.sent, 1);
  const second = await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(second.sent, 0);
  assert.equal(second.seller.sent, 0);
  assert.equal(emails.length, 1);
  assert.equal(seller.length, 1);
  assert.match(seller[0].html, /Catalog invitation expired/);
  assert.match(seller[0].html, /<p>Hello,<\/p>/);
  assert.doesNotMatch(seller[0].html, /Hello Taylor Morgan/);
  assert.match(seller[0].html, /Customer name/);
  assert.equal(seller[0].to, invitation.sharedBy);
  assert.match(seller[0].html, /MANAGE MY CUSTOMERS/);
  assert.match(seller[0].html, /request renewal through a short form/);
  assert.match(seller[0].html, /You do not need to renew access unless you wish to/);
  assert.doesNotMatch(seller[0].html, /Unused PDF catalog/);
  assert.match(emails[0].email.html, /Catalog invitation expired/);
  assert.deepEqual(await state.invitationStore.get('invitation:pending-invitation', { type: 'json' }), invitation);
  assert.equal((await state.notificationStore.list({ prefix: 'expiration:' })).blobs.length, 1);
});

test('notifies once for expired redeemed access, but ignores live, permanent and revoked records', async () => {
  const now = Date.UTC(2026, 11, 1);
  const expiredAt = now - 1;
  const invitations = [
    { id: 'redeemed', grantId: 'grant-redeemed', customerEmail: 'buyer@example.com', customerName: 'Jordan <Lee>', sharedBy: 'sales@primelinedist.com', sharedByName: 'Original Sales', status: 'redeemed', usedAt: expiredAt },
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

  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 1, failed: 0, unknown: 0, seller: { sent: 1, failed: 0, unknown: 0 }, deferred: 0, errors: 0 });
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, ADMIN_EMAIL);
  assert.match(emails[0].text, /Jordan <Lee>/);
  assert.match(emails[0].html, /Jordan &lt;Lee&gt;/);
  assert.match(emails[0].text, /Original Sales \(sales@primelinedist\.com\)/);
  assert.ok(emails[0].text.includes(new Date(expiredAt).toISOString()));
  assert.match(emails[0].text, /Access history:/);
  assert.match(emails[0].text, /grant-redeemed/);
  assert.deepEqual(await state.grantStore.get('grant:grant-redeemed', { type: 'json' }), grants[0]);
});

test('retries definite Resend failures with the same idempotency key and does not retry unknown outcomes', async () => {
  const now = Date.UTC(2026, 11, 1);
  const grants = [
    { id: 'retry', invitationId: 'retry', email: 'retry@example.com', status: 'active', expiresAt: now - 1, sharedBy: 'sales@primelinedist.com' },
    { id: 'unknown', invitationId: 'unknown', email: 'unknown@example.com', status: 'active', expiresAt: now - 2, sharedBy: 'sales@primelinedist.com' }
  ];
  const keys = [];
  let calls = 0;
  const state = makeDependencies({
    grants,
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

  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 0, failed: 1, unknown: 1, seller: { sent: 2, failed: 0, unknown: 0 }, deferred: 0, errors: 0 });
  assert.deepEqual(await notifyExpiredGuestInvitations(state.dependencies), { sent: 1, failed: 0, unknown: 0, seller: { sent: 0, failed: 0, unknown: 0 }, deferred: 0, errors: 0 });
  assert.equal(keys.filter(key => key.includes(createHash('sha256').update(`retry:${now - 1}`).digest('hex'))).length, 2);
  assert.equal(keys.filter(key => key.includes(createHash('sha256').update(`unknown:${now - 2}`).digest('hex'))).length, 1);
});

test('suppresses duplicate expirations while any normalized customer grant remains active', async () => {
  const now = Date.UTC(2026, 11, 1);
  const grants = [
    { id: 'old', invitationId: 'old-invitation', email: ' Buyer@Example.com ', status: 'active', expiresAt: now - 100 },
    { id: 'later', invitationId: 'later-invitation', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 },
    { id: 'permanent', email: 'BUYER@example.com', status: 'active', expiresAt: null },
    { id: 'temporary', email: 'buyer@example.com', status: 'active', expiresAt: now + 100 }
  ];
  const emails = [];
  const state = makeDependencies({
    grants, now,
    sendExpirationEmail: async (email, key) => {
      emails.push({ email, key });
      return { status: 'accepted' };
    }
  });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  await state.grantStore.setJSON('grant:permanent', { ...grants[2], status: 'revoked', revokedAt: now - 20 });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  await state.grantStore.setJSON('grant:temporary', { ...grants[3], expiresAt: now - 10 });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 1);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(emails.length, 1);
  assert.match(emails[0].email.text, /buyer@example\.com/);
  assert.ok(emails[0].key.endsWith(createHash('sha256').update(`later-invitation:${now - 1}`).digest('hex')));
});

test('awaiting response suppresses customer expiration reminders until the flag is cleared', async () => {
  const now = Date.UTC(2026, 11, 1);
  const grants = [
    { id: 'older', invitationId: 'old-invitation', email: 'buyer@example.com', status: 'active', expiresAt: now - 100, awaitingResponseAt: now - 50 },
    { id: 'later', invitationId: 'later-invitation', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 }
  ];
  const emails = [];
  const state = makeDependencies({
    grants, now, sendExpirationEmail: async email => { emails.push(email); return { status: 'accepted' }; }
  });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(emails.length, 0);
  const { awaitingResponseAt, ...cleared } = grants[0];
  await state.grantStore.setJSON('grant:older', cleared);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 1);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(emails.length, 1);
});

test('an awaiting expired invitation suppresses reminders after the customer lock is acquired', async () => {
  const now = Date.UTC(2026, 11, 1);
  const state = makeDependencies({
    now,
    grants: [{ id: 'expired', invitationId: 'used', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 }],
    invitations: [{ id: 'pending', customerEmail: 'buyer@example.com', status: 'pending', expiresAt: now - 5 }],
    sendExpirationEmail: async () => { throw new Error('Unexpected email'); }
  });
  const initialList = state.dependencies.listRecords;
  let invitationReads = 0;
  state.dependencies.listRecords = async (store, prefix) => {
    if (store === state.invitationStore && ++invitationReads === 2) {
      await store.setJSON('invitation:pending', {
        id: 'pending', customerEmail: 'buyer@example.com', status: 'pending',
        expiresAt: now - 5, awaitingResponseAt: now
      });
    }
    return initialList(store, prefix);
  };
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
});

test('does not report an older expiration as the loss of access after a later revocation', async () => {
  const now = Date.UTC(2026, 11, 1);
  const state = makeDependencies({
    now,
    grants: [
      { id: 'expired', email: 'buyer@example.com', status: 'active', expiresAt: now - 100 },
      { id: 'revoked', email: 'buyer@example.com', status: 'revoked', revokedAt: now - 10, expiresAt: null }
    ],
    sendExpirationEmail: async () => { throw new Error('Unexpected email'); }
  });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
});

test('rechecks newly created grants before sending an expiration notification', async () => {
  const now = Date.UTC(2026, 11, 1);
  const state = makeDependencies({
    now,
    grants: [{ id: 'expired', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 }],
    sendExpirationEmail: async () => { throw new Error('Unexpected email'); }
  });
  const listRecords = state.dependencies.listRecords;
  let grantScans = 0;
  state.dependencies.listRecords = async (store, prefix) => {
    const records = await listRecords(store, prefix);
    if (store === state.grantStore && ++grantScans === 1) {
      await store.setJSON('grant:new', {
        id: 'new', email: 'buyer@example.com', status: 'active', expiresAt: null
      });
    }
    return records;
  };
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(grantScans, 2);
});

test('removing the newest expired duplicate does not notify again for an older expiration', async () => {
  const now = Date.UTC(2026, 11, 1);
  const emails = [];
  const state = makeDependencies({
    now,
    grants: [
      { id: 'old', email: 'buyer@example.com', status: 'active', expiresAt: now - 100 },
      { id: 'new', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 }
    ],
    sendExpirationEmail: async email => { emails.push(email); return { status: 'accepted' }; }
  });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 1);
  await state.grantStore.delete('grant:new');
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(emails.length, 1);
});

test('expiration notices are deferred while customer access is changing', async () => {
  const now = Date.UTC(2026, 11, 1);
  const state = makeDependencies({
    now,
    grants: [{ id: 'old', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 }],
    sendExpirationEmail: async () => ({ status: 'accepted' })
  });
  const key = `customer-share-lock:${hashEmail('buyer@example.com')}`;
  await state.invitationStore.setJSON(key, { owner: 'other' });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  await state.invitationStore.delete(key);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 1);
});

test('a pending grant does not suppress a genuine expiration', async () => {
  const now = Date.UTC(2026, 11, 1);
  const state = makeDependencies({
    now,
    grants: [
      { id: 'expired', email: 'buyer@example.com', status: 'active', expiresAt: now - 1 },
      { id: 'pending', email: 'buyer@example.com', status: 'pending', expiresAt: null }
    ],
    sendExpirationEmail: async () => ({ status: 'accepted' })
  });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 1);
});

test('a concurrent newer expiration watermark cannot be overwritten by an older notice', async () => {
  const now = Date.UTC(2026, 11, 1);
  let emails = 0;
  const state = makeDependencies({
    now,
    grants: [{ id: 'expired', email: 'buyer@example.com', status: 'active', expiresAt: now - 100 }],
    sendExpirationEmail: async () => { emails++; return { status: 'accepted' }; }
  });
  const setJSON = state.notificationStore.setJSON.bind(state.notificationStore);
  let raced = false;
  state.notificationStore.setJSON = async (key, value, options) => {
    if (!raced && key.startsWith('customer-expiration:')) {
      raced = true;
      await setJSON(key, { expiresAt: now - 1, status: 'unknown' });
    }
    return setJSON(key, value, options);
  };
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).sent, 0);
  assert.equal(emails, 0);
});

test('seller gets the branded one-use personal link and admin receives no private token', async () => {
  const now = Date.UTC(2026, 11, 23);
  const admin = [], seller = [];
  const grant = { id: 'expired', invitationId: 'inv', email: 'buyer@example.com', sharedBy: 'new@primelinedist.com', sharedByName: 'New Seller', status: 'active', expiresAt: now - 1 };
  const state = makeDependencies({
    now, grants: [grant],
    invitations: [{ id: 'inv', customerEmail: grant.email, sharedBy: 'old@primelinedist.com', customerName: 'Buyer <Co>' }],
    sendExpirationEmail: async (message) => { admin.push(message); return { status: 'accepted' }; },
    sendSellerExpirationEmail: async (message, key) => { seller.push({ message, key }); return { status: 'accepted' }; }
  });
  await notifyExpiredGuestInvitations(state.dependencies);
  await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(admin.length, 1);
  assert.equal(admin[0].to, ADMIN_EMAIL);
  assert.doesNotMatch(admin[0].html, /#seller=/);
  assert.equal(seller.length, 1);
  assert.equal(seller[0].message.to, grant.sharedBy);
  assert.match(seller[0].message.html, /MANAGE MY CUSTOMERS/);
  assert.match(seller[0].message.html, /Buyer &lt;Co&gt;/);
  assert.match(seller[0].message.text, /You do not need to renew access unless you wish to/);
  const token = decodeURIComponent(seller[0].message.text.match(/#seller=([^\s]+)/)[1]);
  assert.equal(await consumeSellerMagicToken(token, state.sellerAuthStore, now), grant.sharedBy);
  assert.equal(await consumeSellerMagicToken(token, state.sellerAuthStore, now), null);
  assert.deepEqual(await state.grantStore.get('grant:expired', { type: 'json' }), grant);
});

test('both recent and older outstanding seller notifications are recovered without duplicating admin notices', async () => {
  const now = Date.UTC(2026, 11, 24, 14);
  const recent = { id: 'recent', email: 'recent@example.com', sharedBy: 'sales@primelinedist.com', status: 'active', expiresAt: now - 47 * 3600000 };
  const old = { ...recent, id: 'old', email: 'old@example.com', expiresAt: now - 80 * 3600000 };
  const seller = [], admin = [];
  const state = makeDependencies({ now, grants: [recent, old],
    sendExpirationEmail: async message => { admin.push(message); return { status: 'accepted' }; },
    sendSellerExpirationEmail: async message => { seller.push(message); return { status: 'accepted' }; }
  });
  for (const grant of [recent, old]) await state.notificationStore.setJSON(
    `customer-expiration:${hashEmail(grant.email)}`, { expiresAt: grant.expiresAt, status: 'sent' });
  await notifyExpiredGuestInvitations(state.dependencies);
  await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(admin.length, 0);
  assert.equal(seller.length, 2);
  assert.match(seller[0].text, /recent@example.com/);
  assert.match(seller[1].text, /old@example.com/);
});

test('seller definite failures retry independently; unknown results never retry', async () => {
  const now = Date.UTC(2026, 11, 23);
  const grants = ['retry','unknown'].map((id, i) => ({ id, email: id + '@example.com', sharedBy: 'sales@primelinedist.com', status: 'active', expiresAt: now - i - 1 }));
  const admin = [], seller = [];
  const state = makeDependencies({ now, grants,
    sendExpirationEmail: async message => { admin.push(message); return { status: 'accepted' }; },
    sendSellerExpirationEmail: async (message, key) => {
      seller.push({ message, key });
      if (message.subject.includes('unknown@')) return { status: 'unknown' };
      return { status: seller.filter(entry => entry.message.subject.includes('retry@')).length === 1 ? 'failed' : 'accepted' };
    }
  });
  for (let i=0; i<3; i++) await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(admin.length, 2);
  assert.equal(seller.length, 3);
  assert.equal(new Set(seller.map(entry => entry.key)).size, 3);
});

test('seller is not emailed for a live duplicate, revoked access, awaiting response or admin-owned access', async () => {
  const now = Date.UTC(2026, 11, 23);
  const grant = { id: 'expired', email: 'buyer@example.com', sharedBy: 'sales@primelinedist.com', status: 'active', expiresAt: now - 1 };
  for (const grants of [
    [grant, { ...grant, id: 'permanent', expiresAt: null }],
    [{ ...grant, revokedAt: now - 2 }],
    [{ ...grant, awaitingResponseAt: now }],
    [{ ...grant, sharedBy: ADMIN_EMAIL }],
    [{ ...grant, sharedBy: 'external@example.com' }]
  ]) {
    const seller = [];
    const state = makeDependencies({ now, grants, sendExpirationEmail: async () => ({ status: 'accepted' }),
      sendSellerExpirationEmail: async message => { seller.push(message); return { status: 'accepted' }; }
    });
    await notifyExpiredGuestInvitations(state.dependencies);
    assert.equal(seller.length, 0);
  }
});


test('unused permanent, revoked, reissued, linked, superseded or awaiting invitations do not trigger notices', async () => {
  const now = Date.UTC(2026, 11, 30);
  const invitation = { id: 'expired', customerEmail: 'buyer@example.com', sharedBy: 'sales@primelinedist.com', status: 'pending', duration: '7-days', expiresAt: now - 1 };
  for (const [invitations, grants] of [
    [[{ ...invitation, duration: 'permanent' }], []],
    [[{ ...invitation, status: 'revoked' }], []],
    [[{ ...invitation, status: 'reissued' }], []],
    [[{ ...invitation, awaitingResponseAt: now }], []],
    [[invitation, { ...invitation, id: 'new', expiresAt: now + 1000 }], []],
    [[invitation], [{ id: 'live', invitationId: invitation.id, email: invitation.customerEmail, status: 'active', expiresAt: null }]],
    [[invitation], [{ id: 'pending', invitationId: invitation.id, email: invitation.customerEmail, status: 'pending', expiresAt: now - 1 }]]
  ]) {
    let calls = 0;
    const send = async () => { calls++; return { status: 'accepted' }; };
    const state = makeDependencies({ now, invitations, grants, sendExpirationEmail: send, sendSellerExpirationEmail: send });
    const result = await notifyExpiredGuestInvitations(state.dependencies);
    assert.equal(result.errors, 0);
    assert.equal(calls, 0);
  }
});

test('one customer processing failure does not block the rest and is counted', async () => {
  const now = Date.UTC(2026, 11, 30);
  const grants = ['broken', 'good'].map((id, i) => ({ id, email: id + '@example.com', status: 'active', sharedBy: 'sales@primelinedist.com', expiresAt: now - 1 - i }));
  const state = makeDependencies({ now, grants, sendExpirationEmail: async () => ({ status: 'accepted' }) });
  const get = state.notificationStore.get.bind(state.notificationStore);
  state.notificationStore.get = async (key, options) => {
    if (key === 'customer-expiration:' + hashEmail(grants[0].email)) throw new Error('test failure');
    return get(key, options);
  };
  const result = await notifyExpiredGuestInvitations(state.dependencies);
  assert.equal(result.errors, 1);
  assert.equal(result.sent, 1);
  assert.equal(result.seller.sent, 1);
});

test('time budget defers remaining records without booking notifications', async () => {
  const now = Date.UTC(2026, 11, 30);
  const grant = { id: 'expired', email: 'buyer@example.com', status: 'active', sharedBy: 'sales@primelinedist.com', expiresAt: now - 1 };
  const state = makeDependencies({ now, grants: [grant], sendExpirationEmail: async () => ({ status: 'accepted' }) });
  const result = await notifyExpiredGuestInvitations({ ...state.dependencies, deadlineReached: () => true });
  assert.equal(result.deferred, 1);
  assert.equal(state.notificationStore.data.size, 0);
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).seller.sent, 1);
});

test('recovers only an old proven bounded lock; leaves unverified locks intact', async () => {
  const now = Date.UTC(2026, 11, 30);
  const grant = { id: 'expired', email: 'buyer@example.com', status: 'active', sharedBy: 'sales@primelinedist.com', expiresAt: now - 1 };
  const state = makeDependencies({ now, grants: [grant], sendExpirationEmail: async () => ({ status: 'accepted' }) });
  const key = 'customer-share-lock:' + hashEmail(grant.email);
  const dependencies = { ...state.dependencies, allowBoundedLockRecovery: true, hasBoundedFunctionRuntime: () => true };
  for (const lock of [{ owner: 'other', createdAt: now - 1000000, bounded: false }, { owner: 'other', createdAt: now - 1000, bounded: true }]) {
    await state.invitationStore.setJSON(key, lock);
    assert.equal((await notifyExpiredGuestInvitations(dependencies)).sent, 0);
    assert.deepEqual(await state.invitationStore.get(key, { type: 'json' }), lock);
  }
  await state.invitationStore.setJSON(key, { owner: 'other', createdAt: now - 1000000, bounded: true });
  assert.equal((await notifyExpiredGuestInvitations(dependencies)).seller.sent, 1);
});


test('seller notification audit identifies exact expiry, recipient and Resend reference without inventing legacy evidence', async () => {
  const { attachSellerExpirationNotices } = await import('../functions/catalog-guest-admin.js');
  const now = Date.UTC(2026, 11, 30), expiresAt = now - 1000;
  const messageId = '12345678-1234-1234-1234-123456789abc';
  const owner = 'sales@primelinedist.com';
  const invitation = { id:'audit-invite', customerEmail:'buyer@example.com', sharedBy:owner, status:'pending', expiresAt };
  const state = makeDependencies({ invitations:[invitation], now,
    sendExpirationEmail:async()=>({status:'accepted'}),
    sendSellerExpirationEmail:async()=>({status:'accepted',messageId}) });
  assert.equal((await notifyExpiredGuestInvitations(state.dependencies)).seller.sent,1);
  const row = { id:'grant', invitationId:invitation.id, expiresAt, sharedBy:owner,status:'expired' };
  const rows = [row,{...row,sharedBy:'new@primelinedist.com'}, {...row,expiresAt:expiresAt-1}, {...row,status:'active'}];
  await attachSellerExpirationNotices(rows,state.dependencies);
  assert.deepEqual(row.sellerExpirationNotice,{status:'sent',recipient:owner,sentAt:now,updatedAt:now,messageId});
  assert.equal(rows[1].sellerExpirationNotice.status,'previous-seller');
  assert.equal(rows[2].sellerExpirationNotice.status,'unrecorded');
  assert.equal(rows[3].sellerExpirationNotice,undefined);
  const digest = createHash('sha256').update(invitation.id+':'+expiresAt).digest('hex');
  const key = 'seller-expiration:'+digest;
  for (const [status,expected] of [['sent','legacy-sent'],['failed','failed'],['unknown','unknown'],['sending','sending']]) {
    await state.notificationStore.setJSON(key,{status,expiresAt,invitationId:invitation.id});
    await attachSellerExpirationNotices([row],state.dependencies);
    assert.equal(row.sellerExpirationNotice.status,expected);
    assert.equal(row.sellerExpirationNotice.recipient,undefined);
  }
  await attachSellerExpirationNotices([row],{getExpirationNotificationStore:async()=>{throw Error('offline')}});
  assert.equal(row.sellerExpirationNotice.status,'unavailable');
});

test('returning expired customer can submit again from entry; seller failure cannot suppress admin notice or honest receipt', async () => {
  const { createGuestEntryHandler } = await import('../functions/catalog-guest-entry.js');
  const { createCatalogGuestRedeemHandler } = await import('../functions/catalog-guest-redeem.js');
  const { createGuestInvitationRecord, GUEST_DEVICE_COOKIE } = await import('../shared/catalog-guest-access.js');
  const now = Date.UTC(2026,11,30), owner = 'sales@primelinedist.com', email = 'buyer@example.com';
  const { invitation, token } = createGuestInvitationRecord({customerEmail:email,duration:'7-days',sharedBy:owner,sharedByName:'Taylor Morgan',now:now-86400000*40});
  invitation.expiresAt = now-1000;
  const state = makeDependencies({now,invitations:[invitation]});
  await state.invitationStore.setJSON('token:'+invitation.tokenHash,{invitationId:invitation.id});
  const entryStore=createStore(), claimStore=createStore(), indexStore=createStore();
  const messages=[];
  let failSeller=true;
  const deps={...state.dependencies,getEntryStore:async()=>entryStore,getClaimStore:async()=>claimStore,
    getGuestAdminIndexStore:async()=>indexStore,createCode:()=>123456,sellerMagicToken:'test-seller-token',
    getPublicBaseUrl:()=> 'https://primelinedist.com',
    sendCodeEmail:async m=>{messages.push(m);return true},
    sendRenewalEmail:async m=>{messages.push(m);if(failSeller&&m.to===owner)throw Error('test failure');return {status:'accepted'}}};
  const device=GUEST_DEVICE_COOKIE+'=11111111-1111-4111-8111-111111111119';
  const event=(body,cookie=device)=>({httpMethod:'POST',headers:{host:'primelinedist.com',origin:'https://primelinedist.com','x-forwarded-proto':'https',cookie},body:JSON.stringify(body)});
  const redeem=createCatalogGuestRedeemHandler(deps);
  assert.equal((await redeem(event({purpose:'invite',token}))).statusCode,401);
  const entry=createGuestEntryHandler(deps);
  const run=async()=>{
    const requested=await entry(event({action:'request',email}));
    assert.equal(JSON.parse(requested.body).state,'code');
    const cookie=requested.multiValueHeaders['Set-Cookie'][0].split(';')[0]+'; '+device;
    const verified=await entry(event({action:'verify',email,code:'123456'},cookie));
    assert.equal(JSON.parse(verified.body).state,'expired');
    assert.equal(JSON.parse(verified.body).sellerEmail,owner);
    return JSON.parse((await entry(event({action:'renew',email,name:'Buyer',company:'Demo'},cookie))).body);
  };
  assert.equal((await run()).state,'recorded');
  assert.deepEqual(messages.map(x=>x.to),[email,owner,ADMIN_EMAIL,email]);
  assert.match(messages[3].text,/Customer Service/);
  assert.doesNotMatch(messages[3].text,/sent to your Prime Line sales representative/);
  failSeller=false;
  assert.equal((await run()).state,'submitted');
  assert.deepEqual(messages.slice(4).map(x=>x.to),[email,owner,ADMIN_EMAIL,email]);
  assert.match(messages[5].html,/REVIEW CUSTOMER ACCESS/);
  assert.match(messages[6].html,/SUPER ADMIN COPY/);
  assert.match(messages[7].html,/Taylor Morgan/);
  assert.equal((await entryStore.list({prefix:'renewal:'})).blobs.length,2);
  assert.equal((await state.invitationStore.get('invitation:'+invitation.id,{type:'json'})).expiresAt,invitation.expiresAt);
  assert.equal((await state.grantStore.list({prefix:'grant:'})).blobs.length,0);
});
