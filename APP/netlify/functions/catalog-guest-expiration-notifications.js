import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
import { issueSellerMagicToken } from '../shared/catalog-seller-link.js';
import {
  acquireGuestCustomerLock,
  catalogSellerEmailLink,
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
  const html = renderCatalogEmail({ heading: 'PDF Catalog access expired', eyebrow: 'Super Admin Notification', body: `<p style="font-size:15px;line-height:1.6;">This is your Super Admin notification of an expired customer catalog access.</p><dl>${details
    .map(([label, value]) => `<dt><strong>${escapeHtml(label)}</strong></dt><dd>${escapeHtml(value)}</dd>`)
    .join('')}</dl><h3>Access history</h3><ul>${history.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`, footer: 'Review the customer with the responsible salesperson before renewing access.' });
  return {
    to: ADMIN_EMAIL,
    subject: `PDF Catalog access expired | ${customerEmail}`,
    text: `This is your Super Admin notification of an expired customer catalog access.\n\n${text}`,
    html
  };
};

// Separate delivery records keep seller failures from resending the admin email.
const buildSellerExpirationEmail = async (event, dependencies) => {
  const { customerName, customerEmail, salespersonName, salespersonEmail, expiresAt } = event;
  const expirationDate = new Date(expiresAt).toUTCString();
  const token = await issueSellerMagicToken(salespersonEmail, dependencies);
  const management = await catalogSellerEmailLink(salespersonEmail, salespersonEmail, { ...dependencies, sellerMagicToken: token });
  const greeting = salespersonName ? `Hello ${salespersonName},` : 'Hello,';
  const instructions = 'Please review this customer and decide whether to extend catalog access, make it permanent or leave it expired. You can manage access directly in My Customers. No access has been renewed automatically.';
  return {
    to: salespersonEmail,
    subject: `Prime Line | Customer catalog access expired | ${customerEmail}`,
    text: `${greeting}\n\nCatalog access has expired for ${customerName || customerEmail}.\nCustomer email: ${customerEmail}\nExpiration: ${expirationDate}\n\n${instructions}${management.text}`,
    html: renderCatalogEmail({
      heading: 'Customer catalog access expired', eyebrow: 'Catalog Management',
      body: `<p>${escapeHtml(greeting)}</p><p style="line-height:1.7;">Your customer's catalog access has expired.</p>
        <dl><dt><strong>Customer</strong></dt><dd>${escapeHtml(customerName || customerEmail)}</dd>
        <dt><strong>Customer email</strong></dt><dd>${escapeHtml(customerEmail)}</dd>
        <dt><strong>Expiration (UTC)</strong></dt><dd>${escapeHtml(expirationDate)}</dd></dl>
        <p style="line-height:1.7;">${escapeHtml(instructions)}</p>${management.html}`,
      footer: 'Prime Line Distributors · Catalog Administration'
    })
  };
};

const getEventKey = (invitationId, expiresAt, seller = false) => {
  const digest = createHash('sha256').update(`${invitationId}:${expiresAt}`).digest('hex');
  return {
    storeKey: `${seller ? 'seller-expiration' : 'expiration'}:${digest}`,
    idempotencyKey: `${seller ? 'catalog-seller-expiration' : 'catalog-expiration'}/${digest}`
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

const sendExpirationNotification = async (store, event, dependencies, now, seller = false) => {
  const { storeKey, idempotencyKey } = getEventKey(event.invitationId, event.expiresAt, seller);
  const claim = await claimExpirationEvent(store, storeKey, event.invitationId, event.expiresAt, now);
  if (!claim) return 'skipped';

  let delivery;
  // A definite failure creating a personal link is safe to retry. Once a send
  // has been attempted, unknown delivery outcomes must never be resent.
  let message;
  try {
    message = seller ? await buildSellerExpirationEmail(event, dependencies) : buildExpirationEmail(event);
  } catch {
    console.error('Catalog expiration email could not be prepared.');
    delivery = { status: 'failed' };
  }
  try {
    if (message) {
      const sendEmail = (seller ? dependencies.sendSellerExpirationEmail : dependencies.sendExpirationEmail) || sendGuestEmailWithResult;
      // Seller retries generate a new short-lived link after a definite rejection.
      // Give each such attempt its own key; unknown outcomes are not retried.
      delivery = await sendEmail(message, seller ? `${idempotencyKey}/${claim.data.attempts}` : idempotencyKey);
    }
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

const finishWatermark = async (store, key, expiresAt, status, etag) => {
  const recorded = await store.setJSON(key, {
    expiresAt, status: status === 'skipped' ? 'unknown' : status
  }, { onlyIfMatch: etag });
  if (!recorded?.modified) {
    const current = await store.get(key, { type: 'json' });
    if (!Number.isFinite(current?.expiresAt) || current.expiresAt < expiresAt ||
        (current.expiresAt === expiresAt && current.status !== 'unknown')) {
      throw new Error('Expiration notification watermark could not be updated.');
    }
  }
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
      if (watermarkEtag) {
        const status = await sendExpirationNotification(notificationStore, event, dependencies, now);
        await finishWatermark(notificationStore, customerKey, event.expiresAt, status, watermarkEtag);
        if (Object.hasOwn(summary, status)) summary[status]++;
      }

      // The current grant owner is authoritative after a seller reassignment.
      const owner = normalizeEmail(grant.sharedBy);
      if (!owner || !/^[^\s@]+@primelinedist\.com$/.test(owner) ||
          owner === normalizeEmail(ADMIN_EMAIL) || owner === email) continue;
      const sellerKey = `customer-expiration-seller:${hashEmail(email)}`;
      const previousSeller = await notificationStore.get(sellerKey, { type: 'json' });
      // Never notify an older duplicate after a newer customer expiration.
      const adminWatermark = await notificationStore.get(customerKey, { type: 'json' });
      if (adminWatermark?.expiresAt > event.expiresAt) continue;
      // Recover recent missing seller notices, including the first production
      // expiration, without mailing the entire historical expired population.
      if (!watermarkEtag && previousSeller?.expiresAt !== event.expiresAt &&
          event.expiresAt < currentTime - 72 * 60 * 60 * 1000) continue;
      const sellerEtag = await reserveCustomerExpiration(notificationStore, sellerKey, event.expiresAt);
      if (!sellerEtag) continue;
      const sellerStatus = await sendExpirationNotification(notificationStore, {
        ...event, salespersonEmail: owner,
        salespersonName: cleanLabel(grant.sharedByName || (owner === event.salespersonEmail ? event.salespersonName : ''))
      }, dependencies, now, true);
      await finishWatermark(notificationStore, sellerKey, event.expiresAt, sellerStatus, sellerEtag);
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
