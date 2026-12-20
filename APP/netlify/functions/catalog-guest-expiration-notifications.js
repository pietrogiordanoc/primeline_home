import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
import {
  acquireGuestCustomerLock,
  escapeHtml,
  renderCatalogEmail,
  getActiveGrant,
  getGrantStore,
  getInvitationStore,
  getStore,
  hashEmail,
  listStoreRecords,
  normalizeEmail,
  sendGuestEmailWithResult
} from '../shared/catalog-guest-access.js';

const NOTIFICATION_STORE = 'prime-line-guest-expiration-notifications';
const cleanLabel = (value) => typeof value === 'string'
  ? value.trim().replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').slice(0, 120)
  : '';

const buildExpirationEmail = ({ customerName, customerEmail, salespersonName, salespersonEmail, expiresAt, history }) => {
  const expirationDate = new Date(expiresAt).toISOString();
  const name = customerName || 'Not provided';
  const salesperson = [salespersonName, salespersonEmail ? `(${salespersonEmail})` : '']
    .filter(Boolean).join(' ') || 'Not recorded';
  const details = [
    ['Customer name', name],
    ['Customer email', customerEmail],
    ['Original salesperson', salesperson],
    ['Expiration date (UTC)', expirationDate]
  ];
  const historyText = history.join('\n');
  const text = `${details.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nAccess history:\n${historyText}`;
  const html = renderCatalogEmail({ heading: 'PDF Catalog access expired', eyebrow: 'Catalog Administration', body: `<dl>${details
    .map(([label, value]) => `<dt><strong>${escapeHtml(label)}</strong></dt><dd>${escapeHtml(value)}</dd>`)
    .join('')}</dl><h3>Access history</h3><ul>${history.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`, footer: 'Review the customer with the responsible salesperson before renewing access.' });
  return {
    to: ADMIN_EMAIL,
    subject: `PDF Catalog access expired | ${customerEmail}`,
    text,
    html
  };
};

const getEventKey = (invitationId, expiresAt) => {
  const digest = createHash('sha256').update(`${invitationId}:${expiresAt}`).digest('hex');
  return {
    storeKey: `expiration:${digest}`,
    idempotencyKey: `catalog-expiration/${digest}`
  };
};

const reserveCustomerExpiration = async (store, key, expiresAt) => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const previous = await store.getWithMetadata(key, { type: 'json' });
    if (Number.isFinite(previous?.data?.expiresAt) &&
        (previous.data.expiresAt > expiresAt ||
         (previous.data.expiresAt === expiresAt && ['sent', 'unknown'].includes(previous.data.status)))) return null;
    if (previous && !previous.etag) throw new Error('Expiration notification metadata is unavailable.');
    const reserved = await store.setJSON(key, { expiresAt, status: 'pending' },
      previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true });
    if (reserved?.modified) {
      if (!reserved.etag) throw new Error('Expiration notification metadata is unavailable.');
      return reserved.etag;
    }
  }
  throw new Error('Expiration notification watermark conflicted repeatedly.');
};

const claimExpirationEvent = async (store, storeKey, invitationId, expiresAt, now) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await store.getWithMetadata(storeKey, { type: 'json' });
    if (!existing) {
      const data = {
        invitationId,
        expiresAt,
        status: 'sending',
        attempts: 1,
        updatedAt: now()
      };
      const created = await store.setJSON(storeKey, data, { onlyIfNew: true });
      if (created.modified) {
        if (!created.etag) throw new Error('Expiration notification metadata is unavailable.');
        return { data, etag: created.etag };
      }
      continue;
    }

    if (existing.data?.status !== 'failed') return null;
    if (!existing.etag) throw new Error('Expiration notification metadata is unavailable.');
    const data = {
      ...existing.data,
      status: 'sending',
      attempts: (Number.isSafeInteger(existing.data.attempts) ? existing.data.attempts : 1) + 1,
      updatedAt: now()
    };
    const retried = await store.setJSON(storeKey, data, { onlyIfMatch: existing.etag });
    if (retried.modified) {
      if (!retried.etag) throw new Error('Expiration notification metadata is unavailable.');
      return { data, etag: retried.etag };
    }
  }
  throw new Error('Expiration notification claim conflicted repeatedly.');
};

const sendExpirationNotification = async (store, event, dependencies, now) => {
  const { storeKey, idempotencyKey } = getEventKey(event.invitationId, event.expiresAt);
  const claim = await claimExpirationEvent(store, storeKey, event.invitationId, event.expiresAt, now);
  if (!claim) return 'skipped';

  let delivery;
  try {
    const sendEmail = dependencies.sendExpirationEmail || sendGuestEmailWithResult;
    delivery = await sendEmail(buildExpirationEmail(event), idempotencyKey);
  } catch {
    console.error('Catalog expiration notification outcome is unknown.');
    delivery = { status: 'unknown' };
  }
  if (!delivery || !['accepted', 'failed', 'unknown'].includes(delivery.status)) {
    console.error('Catalog expiration notification outcome is unknown.');
    delivery = { status: 'unknown' };
  }

  const status = delivery.status === 'accepted' ? 'sent' : delivery.status;
  const updated = await store.setJSON(storeKey, {
    ...claim.data,
    status,
    updatedAt: now(),
    ...(status === 'sent' ? { sentAt: now() } : {})
  }, { onlyIfMatch: claim.etag });
  if (!updated.modified) throw new Error('Expiration notification status could not be recorded.');
  if (status === 'failed') console.error('Catalog expiration notification was rejected by Resend.');
  return status;
};

const isExpiredTimestamp = (value, now) =>
  Number.isSafeInteger(value) && value >= 0 && value <= now &&
  Number.isFinite(new Date(value).getTime());

const isActivePermission = (grant, now) =>
  !['pending', 'activating'].includes(grant.status) && getActiveGrant(grant, now);

const findExpiration = (grants, now) => {
  if (grants.some(grant => isActivePermission(grant, now))) return null;
  const expired = grants.filter(grant =>
    !['deleted', 'revoked', 'pending', 'activating'].includes(grant.status) && !grant.revokedAt &&
    isExpiredTimestamp(grant.expiresAt, now)
  ).sort((left, right) => right.expiresAt - left.expiresAt || String(left.id).localeCompare(String(right.id)));
  if (!expired.length) return null;
  const grant = expired[0];
  if (grants.some(item => {
    if (item.status === 'deleted' || (item.status !== 'revoked' && !item.revokedAt)) return false;
    if (!Number.isFinite(item.revokedAt)) return true;
    const revokedBeforeExpiration = item.expiresAt === null ||
      (Number.isFinite(item.expiresAt) && item.revokedAt < item.expiresAt);
    return revokedBeforeExpiration && item.revokedAt >= grant.expiresAt;
  })) return null;
  return grant;
};

const createEvent = (invitation, grant, invitationId, expiresAt, history) => {
  if (typeof invitationId !== 'string' || !invitationId) return null;
  const customerEmail = normalizeEmail(invitation?.customerEmail || grant?.email);
  if (!customerEmail) return null;
  return {
    invitationId,
    expiresAt,
    customerName: cleanLabel(invitation?.customerName || grant?.customerName),
    customerEmail,
    salespersonName: cleanLabel(invitation?.sharedByName || grant?.sharedByName),
    salespersonEmail: normalizeEmail(invitation?.sharedBy || grant?.sharedBy),
    history
  };
};

export const notifyExpiredGuestInvitations = async (dependencies = {}) => {
  const now = dependencies.now || Date.now;
  const [invitationStore, grantStore, notificationStore] = await Promise.all([
    (dependencies.getInvitationStore || getInvitationStore)(),
    (dependencies.getGrantStore || getGrantStore)(),
    (dependencies.getExpirationNotificationStore || (() => getStore(NOTIFICATION_STORE)))()
  ]);
  const [invitations, grants] = await Promise.all([
    (dependencies.listRecords || listStoreRecords)(invitationStore, 'invitation:', 10),
    (dependencies.listRecords || listStoreRecords)(grantStore, 'grant:', 10)
  ]);
  const invitationsById = new Map(invitations.map(invitation => [invitation.id, invitation]));
  const summary = { sent: 0, failed: 0, unknown: 0 };
  const grantsByEmail = new Map();
  for (const grant of grants) {
    const email = normalizeEmail(grant.email);
    if (!email || grant.status === 'deleted') continue;
    if (!grantsByEmail.has(email)) grantsByEmail.set(email, []);
    grantsByEmail.get(email).push(grant);
  }

  for (const [email, customerGrants] of grantsByEmail) {
    if (!findExpiration(customerGrants, now())) continue;

    const releaseLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
    if (!releaseLock) {
      console.error('Catalog expiration notification deferred while customer access is being updated.');
      continue;
    }
    try {
      const latestGrants = (await (dependencies.listRecords || listStoreRecords)(grantStore, 'grant:', 10))
        .filter(item => normalizeEmail(item.email) === email && item.status !== 'deleted');
      const currentTime = now();
      const grant = findExpiration(latestGrants, currentTime);
      if (!grant) continue;
      const latestInvitations = (await (dependencies.listRecords || listStoreRecords)(invitationStore, 'invitation:', 10))
        .filter(item => normalizeEmail(item.customerEmail) === email && item.status !== 'deleted');
      if ([...latestGrants, ...latestInvitations].some(item =>
        Number.isFinite(item.awaitingResponseAt) && !item.revokedAt && item.status !== 'revoked' &&
        isExpiredTimestamp(item.expiresAt, currentTime))) continue;
      const invitation = latestInvitations.find(item => item.id === grant.invitationId) ||
        invitationsById.get(grant.invitationId);
      const history = latestGrants.map(item => {
        const owner = normalizeEmail(item.sharedBy) || 'Not recorded';
        const expiration = item.expiresAt === null ? 'No expiration' :
          isExpiredTimestamp(item.expiresAt, Number.MAX_SAFE_INTEGER)
            ? new Date(item.expiresAt).toISOString() : 'Not recorded';
        const status = ['pending', 'activating'].includes(item.status) ? 'pending' :
          item.revokedAt || item.status === 'revoked' ? 'revoked' :
          isActivePermission(item, currentTime) ? 'active' : 'expired';
        return `Grant ${cleanLabel(item.id) || 'unknown'}: ${status}; expires ${expiration}; salesperson ${owner}`;
      });
      const event = createEvent(invitation, grant, grant.invitationId || grant.id, grant.expiresAt, history);
      if (!event || event.customerEmail !== email) continue;

      const customerKey = `customer-expiration:${hashEmail(email)}`;
      const watermarkEtag = await reserveCustomerExpiration(notificationStore, customerKey, event.expiresAt);
      if (!watermarkEtag) continue;
      const status = await sendExpirationNotification(notificationStore, event, dependencies, now);
      const recorded = await notificationStore.setJSON(customerKey, {
        expiresAt: event.expiresAt, status: status === 'skipped' ? 'unknown' : status
      }, { onlyIfMatch: watermarkEtag });
      if (!recorded?.modified) {
        const current = await notificationStore.get(customerKey, { type: 'json' });
        if (!Number.isFinite(current?.expiresAt) || current.expiresAt < event.expiresAt ||
            (current.expiresAt === event.expiresAt && current.status !== 'unknown')) {
          throw new Error('Expiration notification watermark could not be updated.');
        }
      }
      if (Object.hasOwn(summary, status)) summary[status]++;
    } finally {
      await releaseLock();
    }
  }

  return summary;
};

export default async () => {
  try {
    await notifyExpiredGuestInvitations();
  } catch (error) {
    console.error('Catalog expiration notifications failed.', error);
    throw error;
  }
};

export const config = { schedule: '0 14 * * *' };
