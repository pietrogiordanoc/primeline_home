import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
import {
  escapeHtml,
  getGrantStore,
  getInvitationStore,
  getStore,
  listStoreRecords,
  normalizeEmail,
  sendGuestEmailWithResult
} from '../shared/catalog-guest-access.js';

const NOTIFICATION_STORE = 'prime-line-guest-expiration-notifications';
const cleanLabel = (value) => typeof value === 'string'
  ? value.trim().replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').slice(0, 120)
  : '';

const buildExpirationEmail = ({ customerName, customerEmail, salespersonName, salespersonEmail, expiresAt }) => {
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
  const text = details.map(([label, value]) => `${label}: ${value}`).join('\n');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#17284d;"><h2>PDF Catalog invitation expired</h2><dl>${details
    .map(([label, value]) => `<dt><strong>${escapeHtml(label)}</strong></dt><dd>${escapeHtml(value)}</dd>`)
    .join('')}</dl></div>`;
  return {
    to: ADMIN_EMAIL,
    subject: `PDF Catalog invitation expired | ${customerEmail}`,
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

const createEvent = (invitation, grant, invitationId, expiresAt) => {
  if (typeof invitationId !== 'string' || !invitationId) return null;
  const customerEmail = normalizeEmail(invitation?.customerEmail || grant?.email);
  if (!customerEmail) return null;
  return {
    invitationId,
    expiresAt,
    customerName: cleanLabel(invitation?.customerName || grant?.customerName),
    customerEmail,
    salespersonName: cleanLabel(invitation?.sharedByName || grant?.sharedByName),
    salespersonEmail: normalizeEmail(invitation?.sharedBy || grant?.sharedBy)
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
    (dependencies.listRecords || listStoreRecords)(invitationStore, 'invitation:'),
    (dependencies.listRecords || listStoreRecords)(grantStore, 'grant:')
  ]);
  const grantsById = new Map(grants.map(grant => [grant.id, grant]));
  const invitationsById = new Map(invitations.map(invitation => [invitation.id, invitation]));
  const summary = { sent: 0, failed: 0, unknown: 0 };

  const process = async (event) => {
    if (!event) return;
    const status = await sendExpirationNotification(notificationStore, event, dependencies, now);
    if (Object.hasOwn(summary, status)) summary[status]++;
  };

  for (const invitation of invitations) {
    if (['deleted', 'reissued', 'revoked'].includes(invitation.status)) continue;
    let grant = null;
    let expiresAt = invitation.expiresAt;
    if (invitation.usedAt) {
      grant = grantsById.get(invitation.grantId);
      if (!grant || grant.id !== invitation.grantId || grant.invitationId !== invitation.id ||
          grant.status === 'deleted' || grant.status === 'revoked' || grant.revokedAt) continue;
      expiresAt = grant.expiresAt;
    } else if (invitation.status !== 'pending') {
      continue;
    }
    if (!isExpiredTimestamp(expiresAt, now())) continue;
    await process(createEvent(invitation, grant, invitation.id, expiresAt));
  }

  for (const grant of grants) {
    if ((grant.invitationId && invitationsById.has(grant.invitationId)) ||
        grant.status === 'deleted' || grant.status === 'revoked' || grant.revokedAt ||
        !isExpiredTimestamp(grant.expiresAt, now())) continue;
    await process(createEvent(null, grant, grant.invitationId || grant.id, grant.expiresAt));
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
