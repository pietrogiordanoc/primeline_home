import { createHash } from 'node:crypto';
import { ADMIN_EMAIL } from '../shared/admin-auth.js';
import { issueSellerMagicToken } from '../shared/catalog-seller-link.js';
import {
  acquireGuestCustomerLock,
  recoverGuestCustomerLock,
  catalogSellerEmailLink,
  escapeHtml,
  renderCatalogEmail,
  getActiveGrant,
  guestInvitationExpiresAt,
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

const buildExpirationEmail = ({ customerName, customerEmail, salespersonName, salespersonEmail, expiresAt, history, unusedInvitation }) => {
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
  const heading = unusedInvitation ? 'Unused PDF catalog invitation expired' : 'PDF Catalog access expired';
  const notice = unusedInvitation
    ? 'This is your Super Admin notification of a customer invitation that expired before it was opened.'
    : 'This is your Super Admin notification of an expired customer catalog access.';
  const historyText = history.join('\n');
  const text = `${details.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nAccess history:\n${historyText}`;
  const html = renderCatalogEmail({ heading, eyebrow: 'Super Admin Notification', body: `<p style="font-size:15px;line-height:1.6;">${escapeHtml(notice)}</p><dl>${details
    .map(([label, value]) => `<dt><strong>${escapeHtml(label)}</strong></dt><dd>${escapeHtml(value)}</dd>`)
    .join('')}</dl><h3>Access history</h3><ul>${history.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`, footer: 'Review the customer with the responsible salesperson before renewing access.' });
  return {
    to: ADMIN_EMAIL,
    subject: `${heading} | ${customerEmail}`,
    text: `${notice}\n\n${text}`,
    html
  };
};

// Separate delivery records keep seller failures from resending the admin email.
const buildSellerExpirationEmail = async (event, dependencies) => {
  const { customerName, customerEmail, salespersonEmail, expiresAt, unusedInvitation } = event;
  const expirationDate = new Date(expiresAt).toUTCString();
  const token = await issueSellerMagicToken(salespersonEmail, dependencies);
  const management = await catalogSellerEmailLink(salespersonEmail, salespersonEmail, { ...dependencies, sellerMagicToken: token });
  // Historic invitation names are free-text and may refer to a customer.
  const greeting = 'Hello,';
  const heading = unusedInvitation ? 'Customer catalog invitation expired' : 'Customer catalog access expired';
  const explanation = unusedInvitation
    ? 'Your customer did not open the invitation before it expired.'
    : "Your customer's catalog access has expired.";
  const instructions = unusedInvitation
    ? 'Please review this customer and send a new invitation if appropriate.'
    : 'Please review this customer and decide whether to extend catalog access, make it permanent or leave it expired. You can manage access directly in My Customers. No access has been renewed automatically.';
  return {
    to: salespersonEmail,
    subject: `Prime Line | ${heading} | ${customerEmail}`,
    text: `${greeting}\n\n${explanation}\n${customerName ? `Customer name: ${customerName}\n` : ''}Customer email: ${customerEmail}\nExpiration: ${expirationDate}\n\n${instructions}${management.text}`,
    html: renderCatalogEmail({
      heading, eyebrow: 'Catalog Management',
      body: `<p>${escapeHtml(greeting)}</p><p style="font-size:17px;line-height:1.7;"><strong>${escapeHtml(explanation)}</strong></p><p style="line-height:1.7;">${escapeHtml(instructions)}</p>${management.html}
        <dl>${customerName ? `<dt><strong>Customer name</strong></dt><dd>${escapeHtml(customerName)}</dd>` : ''}
        <dt><strong>Customer email</strong></dt><dd>${escapeHtml(customerEmail)}</dd>
        <dt><strong>Expiration (UTC)</strong></dt><dd>${escapeHtml(expirationDate)}</dd></dl>`,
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

const validMessageId = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

const claimExpirationEvent = async (store, storeKey, invitationId, expiresAt, now, recipient) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await store.getWithMetadata(storeKey, { type: 'json' });
    if (!existing) {
      const data = {
        invitationId,
        expiresAt,
        recipient,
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
      recipient,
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
  const claim = await claimExpirationEvent(store, storeKey, event.invitationId, event.expiresAt, now, seller ? event.salespersonEmail : ADMIN_EMAIL);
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
    ...(status === 'sent' ? { sentAt: now(), ...(validMessageId(delivery.messageId) ? { messageId: delivery.messageId } : {}) } : {})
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

// The admin list also shows unused, finite-duration invitations as expired.
// Keep invitation expiry distinct from loss of already activated access.
const findCustomerExpiration = (grants, invitations, now) => {
  if (grants.some(grant => isActivePermission(grant, now))) return null;
  const grant = findExpiration(grants, now);
  if (grant) return { grant, invitation: invitations.find(item => item.id === grant.invitationId), expiresAt: grant.expiresAt };
  const linkedIds = new Set(grants.map(item => item.invitationId));
  const grantIds = new Set(grants.map(item => item.id));
  const pending = invitations.filter(item => item.status === 'pending' && !item.usedAt &&
    !item.revokedAt && !linkedIds.has(item.id) && !grantIds.has(item.grantId));
  // Do not chase an old invitation if a newer usable one already exists.
  if (pending.some(item => !isExpiredTimestamp(guestInvitationExpiresAt(item), now))) return null;
  const invitation = pending.filter(item => isExpiredTimestamp(guestInvitationExpiresAt(item), now))
    .sort((a, b) => guestInvitationExpiresAt(b) - guestInvitationExpiresAt(a) || String(a.id).localeCompare(String(b.id)))[0];
  if (!invitation) return null;
  const expiresAt = guestInvitationExpiresAt(invitation);
  if (grants.some(item => item.status !== 'deleted' && (item.status === 'revoked' || item.revokedAt) &&
      (!Number.isFinite(item.revokedAt) || item.revokedAt >= expiresAt))) return null;
  return { invitation, grant: null, expiresAt };
};

const terminalFor = (record, expiresAt) => Number.isFinite(record?.expiresAt) &&
  (record.expiresAt > expiresAt || (record.expiresAt === expiresAt && ['sent', 'unknown'].includes(record.status)));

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
    history,
    unusedInvitation: !grant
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
  const summary = { sent: 0, failed: 0, unknown: 0, seller: { sent: 0, failed: 0, unknown: 0 }, deferred: 0, errors: 0 };
  const groups = new Map();
  const groupFor = email => {
    if (!groups.has(email)) groups.set(email, { grants: [], invitations: [] });
    return groups.get(email);
  };
  for (const grant of grants) {
    const email = normalizeEmail(grant.email);
    if (email) groupFor(email).grants.push(grant);
  }
  for (const invitation of invitations) {
    const email = normalizeEmail(invitation.customerEmail);
    if (email && invitation.status !== 'deleted') groupFor(email).invitations.push(invitation);
  }

  const candidates = [...groups].map(([email, group]) => ({
    email, candidate: findCustomerExpiration(group.grants, group.invitations, now())
  })).filter(item => item.candidate).sort((a, b) => b.candidate.expiresAt - a.candidate.expiresAt);

  for (const { email, candidate } of candidates) {
    if (dependencies.deadlineReached?.()) { summary.deferred++; break; }
    const customerKey = `customer-expiration:${hashEmail(email)}`;
    const sellerKey = `customer-expiration-seller:${hashEmail(email)}`;
    let releaseLock;
    try {
      // Already completed events need no expensive full rescans or customer locks.
      const [adminPrevious, sellerPrevious] = await Promise.all([
        notificationStore.get(customerKey, { type: 'json' }),
        notificationStore.get(sellerKey, { type: 'json' })
      ]);
      const candidateOwner = normalizeEmail(candidate.grant?.sharedBy || candidate.invitation?.sharedBy);
      const sellerEligible = owner => owner && /^[^\s@]+@primelinedist\.com$/.test(owner) &&
          owner !== normalizeEmail(ADMIN_EMAIL);
      if (adminPrevious?.expiresAt > candidate.expiresAt ||
          (terminalFor(adminPrevious, candidate.expiresAt) &&
           (!sellerEligible(candidateOwner) || terminalFor(sellerPrevious, candidate.expiresAt)))) continue;

      releaseLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
      if (!releaseLock && dependencies.allowBoundedLockRecovery) {
        // The existing recovery helper only releases proven bounded-runtime
        // locks older than ten minutes. Never touch a live or unverified lock.
        const recovery = await recoverGuestCustomerLock(email, dependencies);
        if (recovery.recovered) releaseLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
      }
      if (!releaseLock) {
        summary.deferred++;
        console.error('Catalog expiration notification deferred while customer access is being updated.');
        continue;
      }
      const [latestGrants, latestInvitations] = await Promise.all([
        (dependencies.listRecords || listStoreRecords)(grantStore, 'grant:', 10).then(items =>
          items.filter(item => normalizeEmail(item.email) === email)),
        (dependencies.listRecords || listStoreRecords)(invitationStore, 'invitation:', 10).then(items =>
          items.filter(item => normalizeEmail(item.customerEmail) === email && item.status !== 'deleted'))
      ]);
      const currentTime = now();
      const selected = findCustomerExpiration(latestGrants, latestInvitations, currentTime);
      if (!selected) continue;
      const { grant, expiresAt } = selected;
      if ([...latestGrants, ...latestInvitations].some(item =>
        Number.isFinite(item.awaitingResponseAt) && !item.revokedAt && item.status !== 'revoked' &&
        isExpiredTimestamp(item.expiresAt, currentTime))) continue;
      const invitation = selected.invitation || invitationsById.get(grant?.invitationId);
      const history = latestGrants.filter(item => item.status !== 'deleted').map(item => {
        const owner = normalizeEmail(item.sharedBy) || 'Not recorded';
        const expiration = item.expiresAt === null ? 'No expiration' :
          isExpiredTimestamp(item.expiresAt, Number.MAX_SAFE_INTEGER)
            ? new Date(item.expiresAt).toISOString() : 'Not recorded';
        const status = ['pending', 'activating'].includes(item.status) ? 'pending' :
          item.revokedAt || item.status === 'revoked' ? 'revoked' :
          isActivePermission(item, currentTime) ? 'active' : 'expired';
        return `Grant ${cleanLabel(item.id) || 'unknown'}: ${status}; expires ${expiration}; salesperson ${owner}`;
      });
      if (!grant) history.push('Invitation expired without being opened.');
      const event = createEvent(invitation, grant, grant?.invitationId || grant?.id || invitation?.id, expiresAt, history);
      if (!event || event.customerEmail !== email) continue;

      const owner = normalizeEmail(grant?.sharedBy || invitation?.sharedBy);
      if (owner) {
        event.salespersonEmail = owner;
        event.salespersonName = cleanLabel(grant?.sharedByName || (owner === normalizeEmail(invitation?.sharedBy) ? invitation?.sharedByName : ''));
      }
      const watermarkEtag = await reserveCustomerExpiration(notificationStore, customerKey, event.expiresAt);
      if (watermarkEtag) {
        const status = await sendExpirationNotification(notificationStore, event, dependencies, now);
        await finishWatermark(notificationStore, customerKey, event.expiresAt, status, watermarkEtag);
        if (Object.hasOwn(summary, status)) summary[status]++;
      }

      if (!sellerEligible(owner)) continue;
      if (dependencies.deadlineReached?.()) { summary.deferred++; continue; }
      const adminWatermark = await notificationStore.get(customerKey, { type: 'json' });
      if (adminWatermark?.expiresAt > event.expiresAt) continue;
      // Do not impose a time cutoff: a missing seller notice remains due until
      // sent, superseded or explicitly resolved. Existing watermarks prevent duplicates.
      const sellerEtag = await reserveCustomerExpiration(notificationStore, sellerKey, event.expiresAt);
      if (!sellerEtag) continue;
      const sellerStatus = await sendExpirationNotification(notificationStore, event, dependencies, now, true);
      await finishWatermark(notificationStore, sellerKey, event.expiresAt, sellerStatus, sellerEtag);
      if (Object.hasOwn(summary.seller, sellerStatus)) summary.seller[sellerStatus]++;
    } catch (error) {
      summary.errors++;
      console.error('Catalog expiration customer processing failed.', error?.name || 'Error');
    } finally {
      if (releaseLock) await releaseLock();
    }
  }

  return summary;
};

export default async () => {
  try {
    const started = Date.now();
    let lastSendAt = 0;
    const pacedSend = async (message, key) => {
      // Prevent this job's own backfill from bursting requests to Resend.
      const wait = Math.max(0, lastSendAt + 650 - Date.now());
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      lastSendAt = Date.now();
      return sendGuestEmailWithResult(message, key);
    };
    const summary = await notifyExpiredGuestInvitations({
      deadlineReached: () => Date.now() - started >= 20_000,
      allowBoundedLockRecovery: true,
      sendExpirationEmail: pacedSend,
      sendSellerExpirationEmail: pacedSend
    });
    console.info('Catalog expiration notification summary', JSON.stringify(summary));
    if (summary.errors || summary.failed || summary.unknown || summary.seller.failed || summary.seller.unknown) {
      throw new Error('Catalog expiration notifications require review; see summary.');
    }
  } catch (error) {
    console.error('Catalog expiration notifications failed.', error);
    throw error;
  }
};

export const config = { schedule: '*/15 * * * *' };



