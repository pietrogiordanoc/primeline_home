import { issueSellerMagicToken } from '../shared/catalog-seller-link.js';
import { getSellerAdminSession } from '../shared/catalog-seller-auth.js';
import { createHash } from 'node:crypto';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import {
  ADMIN_EMAIL,
  isSameOrigin,
  requireAdminRequest
} from '../shared/admin-auth.js';
import {
  GUEST_DURATIONS,
  acquireGuestCustomerLock,
  completeGuestArtifactCleanup,
  createId,
  createGuestInvitationRecord,
  escapeHtml,
  getGrantStore,
  getEmployeeProfile,
  getGrantExpiresAt,
  getInvitationStore,
  getStore,
  getActiveGrant,
  getPublicBaseUrl,
  isGuestDuration,
  guestInvitationExpiresAt,
  isGuestInvitationCurrent,
  hashEmail,
  jsonResponse,
  listStoreRecords,
  normalizeEmail,
  parseBody,
  recoverGuestCustomerLock,
  removeDeletedGuestArtifacts,
  removeDeletedGuestInvitationToken,
  sendCatalogInvitationEmail,
  sendCatalogShareNotification,
  labelCatalogAdminCopy,
  renderCatalogEmail,
  catalogSellerEmailLink,
  sendCatalogManagementCopies,
  sendGuestEmailWithResult,
  sendGuestEmail,
  updateGuestGrant
} from '../shared/catalog-guest-access.js';
import { createGuestVerification, removeGuestVerification, sendVerificationEmail, sendCatalogRecoveryCopies } from '../shared/catalog-guest-verification.js';
import { INDEX_VERSION, getGuestAdminIndexStore, invalidateGuestAdminIndex, loadGuestAdminIndex, tryInvalidateGuestAdminIndex } from '../shared/catalog-guest-admin-index.js';

// A transfer changes ownership, never access credentials or expiry.
const transferCustomer = async (email, owner, actor, dependencies, invitationStore, grantStore, now, bulk = null) => {
  const profile = await getEmployeeProfile(owner, dependencies.getEmployeeProfileStore);
  const groups = await Promise.all([
    listStoreRecords(invitationStore, 'invitation:', 10),
    listStoreRecords(grantStore, 'grant:', 10)
  ]);
  const records = groups.flatMap((group, index) => group
    .filter(record => record.status !== 'deleted' && normalizeEmail(index ? record.email : record.customerEmail) === email)
    .map(record => ({ record, type: index ? 'grant' : 'invitation', store: index ? grantStore : invitationStore })));
  if (!records.length) return { error: 'Customer was not found.', status: 404 };
  const formerOwners = new Set();
  let changed = 0;
  // A bulk move must never take records belonging to an unrelated salesperson.
  const eligible = data => normalizeEmail(data.sharedBy) === bulk.source ||
    (normalizeEmail(data.sharedBy) === owner && data.lastBulkTransferId === bulk.id);
  if (bulk && records.some(({ record }) => !eligible(record))) {
    return { error: 'Customer has records assigned to another salesperson. Review individually.', status: 409, changed };
  }
  try {
    for (const { record, type, store } of records) {
      const key = `${type}:${record.id}`;
      let done = false;
      for (let attempt = 0; attempt < 10; attempt++) {
        const current = await store.getWithMetadata(key, { type: 'json' });
        const data = current?.data;
        if (!data || !current.etag || data.id !== record.id ||
            normalizeEmail(type === 'grant' ? data.email : data.customerEmail) !== email || data.status === 'deleted') {
          throw new Error('Customer record changed.');
        }
        if (bulk && !eligible(data)) throw new Error('Customer ownership changed.');
        const previous = normalizeEmail(data.sharedBy);
        if (previous === owner) {
          // Include owners from a previously interrupted transfer to the same seller.
          if (data.lastTransferredTo === owner && data.previousSharedBy) formerOwners.add(data.previousSharedBy);
          done = true;
          break;
        }
        const updated = { ...data, sharedBy: owner, sharedByName: profile.fullName || null,
          originalSharedBy: data.originalSharedBy ?? data.sharedBy ?? null,
          originalSharedByName: data.originalSharedByName ?? data.sharedByName ?? null,
          previousSharedBy: previous || null, lastTransferredAt: now(),
          lastTransferredTo: owner, lastTransferredBy: actor, ...(bulk ? { lastBulkTransferId: bulk.id } : {}) };
        const result = await store.setJSON(key, updated, { onlyIfMatch: current.etag });
        if (result?.modified) {
          if (previous) formerOwners.add(previous);
          changed++;
          done = true;
          break;
        }
      }
      if (!done) throw new Error('Customer ownership update conflicted.');
    }
  } catch (error) {
    console.error('Catalog ownership transfer incomplete.', error);
    return { error: 'Transfer could not be completed. Refresh and retry with the same salesperson. Customer access was not changed.', status: 503, changed };
  }
  if (bulk) return { transferred: true, changed, copyStatus: 'not_requested' };
  if (!changed) return { transferred: true, changed: 0, copyStatus: 'not_requested' };
  const heading = 'Catalog customer transferred';
  const message = `Customer: ${email}\nPrevious salesperson: ${[...formerOwners].join(', ') || 'Not recorded'}\nNew salesperson: ${owner}\nTransferred by: ${actor}\nExisting catalog access, links and expiration remain unchanged.`;
  const recipients = [...new Set([ADMIN_EMAIL, owner, ...formerOwners])]
    .map(normalizeEmail).filter(to => to && /^[^\s@]+@primelinedist\.com$/i.test(to) && to !== email);
  const results = await Promise.all([...new Set(recipients)].map(async to => {
    try {
      const link = await catalogSellerEmailLink(to, owner, dependencies);
      return await (dependencies.sendAccessCopyEmail || sendGuestEmail)(labelCatalogAdminCopy({
        to, subject: `Prime Line | ${heading} for ${email}`, text: message + link.text,
        html: renderCatalogEmail({ heading, eyebrow: 'Catalog Sharing',
          baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(),
          body: `<p style="line-height:1.7;">${escapeHtml(message).replaceAll('\n', '<br>')}</p>${link.html}` })
      }, `the customer transfer notification for ${email}`));
    } catch { return false; }
  }));
  return { transferred: true, changed, copyStatus: results.every(Boolean) ? 'accepted' : 'failed' };
};

// The existing index store holds one resumable operation per salesperson pair.
const bulkTransferKey = (source, target) => `bulk-transfer:${hashEmail(source + '|' + target)}`;
const validSeller = email => /^[^\s@]+@primelinedist\.com$/i.test(email);
const bulkTransferView = job => ({
  id: job.id, source: job.source, target: job.target, total: job.customers.length,
  processed: job.results.length, transferred: job.results.filter(r => r.transferred).length,
  issues: [...job.skipped.map(customerEmail => ({ customerEmail, reason: 'Multiple owners or customer email matches the destination.' })), ...job.results.filter(r => !r.transferred)], copyStatus: job.copyStatus || 'pending',
  done: job.results.length === job.customers.length && job.copyStatus === 'accepted'
});
const collectBulkTransfer = async (source, target, invitationStore, grantStore) => {
  const [invitations, grants] = await Promise.all([
    listStoreRecords(invitationStore, 'invitation:', 10), listStoreRecords(grantStore, 'grant:', 10)
  ]);
  const owners = new Map();
  for (const [records, emailKey] of [[invitations, 'customerEmail'], [grants, 'email']]) {
    for (const record of records) {
      if (record.status === 'deleted') continue;
      const email = normalizeEmail(record[emailKey]);
      if (!email) continue;
      if (!owners.has(email)) owners.set(email, new Set());
      owners.get(email).add(normalizeEmail(record.sharedBy));
    }
  }
  const customers = [], skipped = [];
  for (const [email, assigned] of owners) {
    if (!assigned.has(source)) continue;
    if (assigned.size !== 1 || email === target) skipped.push(email);
    else customers.push(email);
  }
  customers.sort(); skipped.sort();
  const fingerprint = createHash('sha256').update(JSON.stringify([source, target, customers, skipped])).digest('hex');
  return { customers, skipped, fingerprint };
};
const sendBulkTransferSummary = async (job, dependencies) => {
  const received = job.results.filter(r => r.transferred).length;
  const failed = job.results.length - received;
  const recipients = [...new Set([ADMIN_EMAIL, job.source, job.target])];
  const outcomes = await Promise.all(recipients.map(async to => {
    if (job.copyOutcomes?.[to] === 'accepted') return [to, 'accepted'];
    const receiving = to === job.target;
    const heading = receiving && received ? 'Your catalog customers have been transferred' : 'Catalog customer transfer summary';
    const intro = receiving && received ? 'Your newly assigned customers are available in My Customers. You can manage their catalog access directly.' : 'Super Admin has processed a bulk reassignment of catalog customers.';
    const text = `${intro}\nTransferred from: ${job.source}\nTransferred to: ${job.target}\nCustomers transferred: ${received}\nRequires review: ${failed + job.skipped.length}\nExisting links, access and expiration dates remain unchanged.`;
    const link = await catalogSellerEmailLink(to, job.target, { ...dependencies, sellerMagicToken: job.sellerSignInToken });
    const body = `<p style="color:#555;line-height:1.6;">${escapeHtml(intro)}</p>
      <div style="background:#f7f6f2;border:1px solid #e7e3dc;padding:20px;margin:24px 0;text-align:left;">
        <div style="font-size:11px;color:#a77b32;letter-spacing:2px;font-weight:bold;">TRANSFER SUMMARY</div>
        <p style="margin:12px 0 4px;font-size:13px;">From: ${escapeHtml(job.source)}</p>
        <p style="margin:4px 0;font-size:13px;">To: ${escapeHtml(job.target)}</p>
        <p style="margin:20px 0 4px;font-family:Georgia,serif;font-size:32px;color:#17284d;">${received}</p>
        <p style="margin:0;font-size:13px;">Customers transferred · ${failed + job.skipped.length} require review</p>
      </div><p style="font-size:13px;color:#555;line-height:1.6;">Existing links, access and expiration dates remain unchanged.</p>${link.html}`;
    try {
      const message = { to, subject: `Prime Line | ${heading}`, text: text + link.text,
        html: renderCatalogEmail({ heading, eyebrow: 'Catalog Management', body,
          baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(), footer: 'Prime Line Distributors · Catalog Access' }) };
      const result = await (dependencies.sendBulkTransferEmail || sendGuestEmailWithResult)(labelCatalogAdminCopy(message, "the bulk customer transfer summary"), `catalog-bulk-transfer/${job.id}/${hashEmail(to)}`);
      return [to, result?.status === 'accepted' ? 'accepted' : 'failed'];
    } catch { return [to, 'failed']; }
  }));
  const copyOutcomes = Object.fromEntries(outcomes);
  return { copyOutcomes, copyStatus: outcomes.every(([, status]) => status === 'accepted') ? 'accepted' : 'failed' };
};

export const sendAdminAccessEmails = async (selected, kind, grantStore, dependencies, now, administrator) => {
  const operationId = createId();
  const send = dependencies.sendAdminAccessEmail || sendGuestEmailWithResult;
  const sameGrant = grant => getActiveGrant(grant, now()) && grant.id === selected.id &&
    grant.email === selected.email && grant.invitationId === selected.invitationId &&
    grant.sharedBy === selected.sharedBy && grant.expiresAt === selected.expiresAt;
  let emailStatus = 'failed';
  let link;
  try {
    if (!normalizeEmail(selected.email) || !sameGrant(await grantStore.get(`grant:${selected.id}`, { type: 'json' }))) {
      throw new Error('The selected catalog access is no longer available.');
    }
    link = await createGuestVerification(selected, { ...dependencies, now, lifetimeMs: 72 * 60 * 60 * 1000 });
    if (!sameGrant(await grantStore.get(`grant:${selected.id}`, { type: 'json' }))) {
      await removeGuestVerification(link, dependencies);
      link = null;
      throw new Error('The selected catalog access changed before email sending.');
    }
    const url = `${(dependencies.getPublicBaseUrl || getPublicBaseUrl)()}/catalog-pdf/guest/#verify=${encodeURIComponent(link.token)}`;
    const expiration = selected.expiresAt === null ? 'Permanent access (no expiration)' :
      `Access expires ${new Date(selected.expiresAt).toUTCString()}`;
    const heading = kind === 'reactivated' ? 'Your catalog access has been reactivated' :
      kind === 'extended' ? 'Your catalog access has been extended' : 'Your catalog access link';
    const linkExpiration = new Date(link.expiresAt).toUTCString();
    const salesperson = [selected.sharedByName, selected.sharedBy].filter(Boolean).join(' — ') || 'Prime Line Customer Service';
    const explanation = kind === 'resent' ? 'Here is a new link to your existing catalog access. Your access expiration has not changed.' : 'You can continue exploring the Prime Line Specialty Foods Catalog with the updated access period.';
    const footer = link.expiresAt === null
      ? 'This private link has no expiration and can be reused while your catalog access remains active. Keep it private.'
      : `This private link can be used once and expires ${linkExpiration}. Your catalog access has a separate expiration shown above. If you need another link, contact your sales representative.`;
    const message = {
      to: selected.email,
      subject: `Prime Line | ${heading}`,
      text: `${heading}.\n\n${explanation}\n\n${expiration}.\nSales representative: ${salesperson}\n\nOpen your catalog: ${url}\n\n${footer}`,
      html: renderCatalogEmail({ heading, baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(), body: `
        <p style="color:#737984;font-size:14px;line-height:1.6;">${escapeHtml(explanation)}</p>
        <p>For ${escapeHtml(selected.email)}<br><strong>${escapeHtml(expiration)}</strong></p>
        <div style="max-width:340px;margin:22px auto 0;padding:14px 18px;border:1px solid #eeeae3;background:#faf9f6;text-align:left;">
          <div style="color:#c4933b;font-size:10px;font-weight:bold;letter-spacing:2px;">YOUR SALES REPRESENTATIVE</div>
          <p>${escapeHtml(salesperson)}</p>
        </div>
        <a href="${escapeHtml(url)}" style="display:inline-block;margin-top:12px;padding:14px 22px;background:#17284d;color:#fff;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:1px;">VIEW CATALOG</a>`, footer })
    };
    emailStatus = 'unknown';
    const delivery = await send(message, `catalog-access/${operationId}/customer`);
    if (!['accepted', 'failed', 'unknown'].includes(delivery?.status)) throw new Error('Email status is unavailable.');
    emailStatus = delivery.status;
    if (emailStatus === 'failed') {
      await removeGuestVerification(link, dependencies);
      link = null;
    }
  } catch (error) {
    console.error('Catalog access email could not be completed.', error);
    if (link && emailStatus === 'failed') {
      try {
        await removeGuestVerification(link, dependencies);
      } catch (cleanupError) {
        console.error('Catalog access verification could not be removed.', cleanupError);
      }
    }
  }

  const salesperson = normalizeEmail(selected.sharedBy);
  const recipients = [...new Set([ADMIN_EMAIL, salesperson].filter(Boolean))]
    .filter(recipient => recipient !== normalizeEmail(selected.email));
  const outcome = emailStatus === 'accepted' ? 'accepted by Resend; delivery is not confirmed' :
    emailStatus === 'failed' ? 'not sent' : 'unknown';
  const description = kind === 'reactivated' ? 'reactivated' : kind === 'extended' ? 'extended' : 'link resent';
  const copyText = `Catalog access ${description} for ${selected.email}.\nPerformed by: ${normalizeEmail(administrator) || 'Not recorded'}.\nOriginal salesperson: ${salesperson || 'Not recorded'}.\nCustomer email status: ${outcome}.\nExpiration: ${selected.expiresAt === null ? 'Permanent' : new Date(selected.expiresAt).toUTCString()}.\nThe private access link is not included in this copy.`;
  const results = await Promise.all(recipients.map(async (recipient, index) => {
    try {
      const managementLink = await catalogSellerEmailLink(recipient, selected.sharedBy, dependencies);
      const delivery = await send(labelCatalogAdminCopy({
        to: recipient,
        subject: `Prime Line | Catalog access ${description} for ${selected.email}`,
        text: copyText + managementLink.text,
        html: renderCatalogEmail({ heading: `Catalog access ${description}`, eyebrow: 'Catalog Sharing Copy', baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(), body: `<p style="line-height:1.7;">${escapeHtml(copyText).replaceAll('\n', '<br>')}</p>${managementLink.html}` })
      }, `the catalog access ${description} notification for ${selected.email}`), `catalog-access/${operationId}/copy-${index}`);
      if (['accepted', 'failed', 'unknown'].includes(delivery?.status)) return delivery.status;
      console.error('Catalog access copy email status is unavailable.');
      return 'unknown';
    } catch (error) {
      console.error('Catalog access copy email could not be completed.', error);
      return 'unknown';
    }
  }));
  const copyStatus = !salesperson || results.includes('failed') ? 'failed' :
    results.includes('unknown') ? 'unknown' : 'accepted';
  return { emailStatus, copyStatus };
};

const resetHistory = (grant) => {
  if (!Array.isArray(grant.deviceResetAudit)) return null;
  return grant.deviceResetAudit.map(item => {
    const event = item && typeof item === 'object' ? item : {};
    const administrator = normalizeEmail(event.administrator);
    return {
      timestamp: Number.isFinite(event.timestamp) ? event.timestamp : null,
      administrator: administrator.endsWith('@primelinedist.com') ? administrator : null,
      previousDeviceCount: Number.isSafeInteger(event.previousDeviceCount) && event.previousDeviceCount >= 0
        ? event.previousDeviceCount : null,
      emailStatus: ['not_requested', 'pending', 'accepted', 'failed', 'unknown'].includes(event.emailStatus)
        ? event.emailStatus : 'unrecorded',
      emailStatusAt: Number.isFinite(event.emailStatusAt) ? event.emailStatusAt : null
    };
  });
};

const getStatusForGrant = (grant, now) => {
  if (grant.revokedAt || grant.status === 'revoked') return 'revoked';
  if (grant.expiresAt !== null && grant.expiresAt <= now) return 'expired';
  return 'active';
};

const isExpired = (record, now) =>
  Number.isFinite(guestInvitationExpiresAt(record)) && guestInvitationExpiresAt(record) <= now;

const isAwaitingResponse = record => Number.isFinite(record.awaitingResponseAt);

const isBulkDeletable = (record, now) =>
  isGuestDuration(record.duration) && record.duration !== 'permanent' &&
  isExpired(record, now);

const recordExpirationWatermark = async (customerHash, expiresAt, dependencies) => {
  if (!/^[0-9a-f]{64}$/.test(customerHash || '') || !Number.isFinite(expiresAt)) return;
  const store = await (dependencies.getExpirationNotificationStore ||
    (() => getStore('prime-line-guest-expiration-notifications')))();
  const key = `customer-expiration:${customerHash}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const previous = await store.getWithMetadata(key, { type: 'json' });
    if (Number.isFinite(previous?.data?.expiresAt) && previous.data.expiresAt > expiresAt) return;
    if (previous && !previous.etag) throw new Error('Expiration cleanup metadata is unavailable.');
    const recorded = await store.setJSON(key, { expiresAt, status: 'unknown' },
      previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true });
    if (recorded?.modified) return;
  }
  throw new Error('Expiration cleanup safeguard conflicted repeatedly.');
};

const duplicateCleanupPlan = async (invitationStore, grantStore, now) => {
  const [invitations, grants] = await Promise.all([
    listStoreRecords(invitationStore, 'invitation:'),
    listStoreRecords(grantStore, 'grant:')
  ]);
  const grantIds = new Set(grants.map(grant => grant.id));
  const invitationsById = new Map(invitations.map(invitation => [invitation.id, invitation]));
  const groups = new Map();
  const groupFor = email => {
    if (!groups.has(email)) groups.set(email, { grants: [], pending: [] });
    return groups.get(email);
  };
  for (const grant of grants) {
    const email = normalizeEmail(grant.email);
    if (email && grant.status !== 'deleted') groupFor(email).grants.push(grant);
  }
  for (const invitation of invitations) {
    const email = normalizeEmail(invitation.customerEmail);
    if (email && invitation.status === 'pending' && !invitation.usedAt && !grantIds.has(invitation.grantId)) {
      groupFor(email).pending.push(invitation);
    }
  }
  const candidates = [];
  for (const [email, group] of groups) {
    if (group.grants.length + group.pending.length < 2) continue;
    const active = group.grants.some(grant =>
      !['pending', 'activating'].includes(grant.status) && getActiveGrant(grant, now));
    const expired = group.grants.filter(grant =>
      !['deleted', 'revoked', 'pending', 'activating'].includes(grant.status) &&
      !grant.revokedAt && !isAwaitingResponse(grant) && isBulkDeletable(grant, now))
      .sort((a, b) => b.expiresAt - a.expiresAt || String(a.id).localeCompare(String(b.id)));
    for (const grant of active ? expired : expired.slice(1)) {
      if (!/^[0-9a-f-]{36}$/i.test(grant.id || '')) continue;
      const invitation = invitationsById.get(grant.invitationId);
      if (invitation && (invitation.grantId !== grant.id || normalizeEmail(invitation.customerEmail) !== email ||
          !invitation.usedAt || invitation.duration === 'permanent')) continue;
      if (group.grants.some(other => other.id !== grant.id && other.invitationId === grant.invitationId)) continue;
      candidates.push({ email, recordType: 'grant', id: grant.id, expiresAt: grant.expiresAt, active });
    }
    const pending = group.pending.filter(invitation =>
      !isAwaitingResponse(invitation) && isExpired(invitation, now))
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0) || String(a.id).localeCompare(String(b.id)));
    const keepNewest = !group.grants.length && !group.pending.some(invitation => isGuestInvitationCurrent(invitation, now));
    for (const invitation of keepNewest ? pending.slice(1) : pending) {
      if (!/^[0-9a-f-]{36}$/i.test(invitation.id || '') || !/^[0-9a-f-]{36}$/i.test(invitation.grantId || '')) continue;
      candidates.push({ email, recordType: 'invitation', id: invitation.id, expiresAt: invitation.expiresAt, active });
    }
  }
  candidates.sort((a, b) => a.email.localeCompare(b.email) || a.recordType.localeCompare(b.recordType) || a.id.localeCompare(b.id));
  const pendingCleanup = [...grants.map(record => ({ record, recordType: 'grant' })),
    ...invitations.map(record => ({ record, recordType: 'invitation' }))]
    .filter(({ record }) => record.status === 'deleted' && record.cleanupPending &&
      /^[0-9a-f-]{36}$/i.test(record.id || ''))
    .map(({ record, recordType }) => ({ recordType, id: record.id }));
  return {
    candidates,
    pendingCleanup,
    previewId: createHash('sha256').update(JSON.stringify(candidates)).digest('hex'),
    customerCount: new Set(candidates.map(candidate => candidate.email)).size,
    recordCount: candidates.length,
    anonymizedRevocations: [...grants, ...invitations].filter(record =>
      record.status === 'deleted' && (record.revokedAt || record.wasRevoked) &&
      !normalizeEmail(record.email || record.customerEmail) && !record.customerHash).length
  };
};

const buildAdminRows = async (invitationStore, grantStore, now, isSuperAdmin) => {
  const [invitations, grants] = await Promise.all([
    listStoreRecords(invitationStore, 'invitation:', 10),
    listStoreRecords(grantStore, 'grant:', 10)
  ]);
  const invitationsById = new Map(invitations.map(invitation => [invitation.id, invitation]));
  const grantIds = new Set(grants.map(grant => grant.id));
  const grantCounts = new Map();
  grants.filter(grant => grant.status !== 'deleted').forEach((grant) => {
    grantCounts.set(grant.invitationId, (grantCounts.get(grant.invitationId) || 0) + 1);
  });
  const linkedInvitationIds = new Set();
  const rows = grants.flatMap((grant) => {
    linkedInvitationIds.add(grant.invitationId);
    if (grant.status === 'deleted') return [];
    const invitation = invitationsById.get(grant.invitationId);
    const safeLink = !grant.invitationId ||
      ((/^[0-9a-f-]{36}$/i.test(grant.invitationId)) &&
       (!invitation || (invitation.grantId === grant.id && invitation.usedAt)) &&
       grantCounts.get(grant.invitationId) === 1);
    const bulkBlockReason = isAwaitingResponse(grant) ? 'Marked as Awaiting Response.' :
      !/^[0-9a-f-]{36}$/i.test(grant.id || '') ? 'The grant identifier is invalid.' :
      ['pending', 'activating'].includes(grant.status) ? 'The grant is pending or being activated.' :
      !isGuestDuration(grant.duration) ? 'The grant duration is invalid.' :
      grant.duration === 'permanent' ? 'The grant is marked permanent and requires manual review.' :
      !safeLink ? 'The invitation linkage is inconsistent or shared with another grant.' : null;
    const history = isSuperAdmin ? resetHistory(grant) : null;
    return [{
      id: grant.id,
      invitationId: grant.invitationId,
      customerEmail: grant.email,
      customerName: grant.customerName || invitation?.customerName || null,
      customerCompany: grant.customerCompany || invitation?.customerCompany || null,
      sharedBy: grant.sharedBy,
      createdAt: Number.isFinite(invitationsById.get(grant.invitationId)?.createdAt)
        ? invitationsById.get(grant.invitationId).createdAt : null,
      duration: grant.lastExtendedAt && grant.expiresAt !== null
        ? 'Extended' : GUEST_DURATIONS[grant.duration] || grant.duration,
      expiresAt: grant.expiresAt,
      awaitingResponseAt: grant.awaitingResponseAt,
      awaitingEligible: !['pending', 'activating'].includes(grant.status),
      bulkBlockReason,
      status: getStatusForGrant(grant, now),
      canRevoke: getStatusForGrant(grant, now) === 'active',
      canReset: Boolean(isSuperAdmin && getStatusForGrant(grant, now) === 'active'),
      canExtend: Boolean(isSuperAdmin && !grant.revokedAt && grant.status !== 'revoked' &&
        Number.isFinite(grant.expiresAt)),
      ...(isSuperAdmin ? { resetCount: history?.length ?? null, resetHistory: history } : {}),
      canReissue: false,
      canDelete: isSuperAdmin,
      canBulkDelete: Boolean(isSuperAdmin && !bulkBlockReason && isBulkDeletable(grant, now)),
      bulkSafe: !bulkBlockReason,
      recordType: 'grant'
    }];
  });

  invitations
    .filter((invitation) => invitation.status !== 'deleted' && !linkedInvitationIds.has(invitation.id))
    .forEach((invitation) => {
      const bulkBlockReason = isAwaitingResponse(invitation) ? 'Marked as Awaiting Response.' :
        !/^[0-9a-f-]{36}$/i.test(invitation.id || '') ? 'The invitation identifier is invalid.' :
        invitation.usedAt || !['pending', 'revoked', 'reissued'].includes(invitation.status)
          ? 'The invitation was used or is being activated.' :
        invitation.grantId && !/^[0-9a-f-]{36}$/i.test(invitation.grantId)
          ? 'The linked grant identifier is invalid.' :
        invitation.grantId && grantIds.has(invitation.grantId) ? 'A linked grant exists and requires review.' : null;
      const safeInvitation = !bulkBlockReason;
      if (invitation.status === 'reissued') {
        rows.push({
          id: invitation.id,
          invitationId: invitation.id,
          customerEmail: invitation.customerEmail,
          customerName: invitation.customerName || null,
          customerCompany: invitation.customerCompany || null,
          sharedBy: invitation.sharedBy,
          createdAt: Number.isFinite(invitation.createdAt) ? invitation.createdAt : null,
          duration: GUEST_DURATIONS[invitation.duration] || invitation.duration,
          expiresAt: invitation.expiresAt,
          awaitingResponseAt: invitation.awaitingResponseAt,
          awaitingEligible: false,
          bulkBlockReason,
          status: 'revoked',
          canRevoke: false,
          ...(isSuperAdmin ? { resetCount: null, resetHistory: null } : {}),
          canReissue: false,
          canDelete: isSuperAdmin,
          canBulkDelete: Boolean(isSuperAdmin && safeInvitation && isExpired(invitation, now)),
          bulkSafe: Boolean(safeInvitation),
          recordType: 'invitation'
        });
        return;
      }
      const expired = invitation.status === 'revoked' ||
        invitation.usedAt ||
        isExpired(invitation, now);
      rows.push({
        id: invitation.id,
        invitationId: invitation.id,
        customerEmail: invitation.customerEmail,
        customerName: invitation.customerName || null,
        customerCompany: invitation.customerCompany || null,
        sharedBy: invitation.sharedBy,
        createdAt: Number.isFinite(invitation.createdAt) ? invitation.createdAt : null,
        duration: GUEST_DURATIONS[invitation.duration] || invitation.duration,
        expiresAt: guestInvitationExpiresAt(invitation),
        awaitingResponseAt: invitation.awaitingResponseAt,
        awaitingEligible: invitation.status === 'pending' && !invitation.usedAt,
        bulkBlockReason,
        status: invitation.status === 'revoked' ? 'revoked' : expired ? 'expired' : 'pending',
        canRevoke: false,
        ...(isSuperAdmin ? { resetCount: null, resetHistory: null } : {}),
        canReissue: Boolean(!invitation.usedAt && invitation.status !== 'revoked'),
        canDelete: isSuperAdmin,
        canBulkDelete: Boolean(isSuperAdmin && safeInvitation && isExpired(invitation, now)),
        bulkSafe: Boolean(safeInvitation),
        recordType: 'invitation'
      });
    });

  return rows.sort((a, b) => {
    if (a.createdAt === null && b.createdAt !== null) return 1;
    if (b.createdAt === null && a.createdAt !== null) return -1;
    return (b.createdAt - a.createdAt) || String(a.id).localeCompare(String(b.id));
  });
};

const indexRowsAt = (rows, now, isSuperAdmin, sellerMode = false) => rows.map((row) => {
  const { bulkSafe, awaitingEligible, resetCount, ...entry } = row;
  if ((entry.status === 'active' || entry.status === 'pending') &&
      Number.isFinite(entry.expiresAt) && entry.expiresAt <= now) entry.status = 'expired';
  if (isSuperAdmin && entry.status === 'expired' && Number.isFinite(entry.awaitingResponseAt)) {
    entry.status = 'awaiting-response';
  }
  if (entry.recordType === 'grant') {
    entry.canRevoke = entry.status === 'active';
    entry.canReset = Boolean((isSuperAdmin || sellerMode) && entry.status === 'active');
    entry.canExtend = Boolean((isSuperAdmin || sellerMode) && entry.status !== 'revoked' && Number.isFinite(entry.expiresAt));
  }
  entry.canDelete = isSuperAdmin;
  entry.canBulkDelete = Boolean(isSuperAdmin && bulkSafe && Number.isFinite(entry.expiresAt) && entry.expiresAt <= now);
  if (isSuperAdmin) {
    entry.canMarkAwaiting = Boolean(awaitingEligible && entry.status === 'expired' &&
      (entry.recordType === 'grant' ? entry.canExtend : entry.canReissue));
    entry.canClearAwaiting = Number.isFinite(entry.awaitingResponseAt);
    entry.resetCount = resetCount ?? null;
    entry.canViewResetHistory = true;
  } else {
    delete entry.awaitingResponseAt;
    delete entry.bulkBlockReason;
  }
  return entry;
});

// Read the actual seller event for this precise expiration, not the admin
// notification or a different customer's/expiration's watermark.
export const attachSellerExpirationNotices = async (entries, dependencies) => {
  const relevant = entries.filter(row => ['expired', 'awaiting-response'].includes(row.status) &&
    Number.isFinite(row.expiresAt));
  if (!relevant.length) return;
  let store;
  try {
    store = await (dependencies.getExpirationNotificationStore ||
      (() => getStore('prime-line-guest-expiration-notifications')))();
  } catch { /* Do not break the admin list if audit storage is unavailable. */ }
  await Promise.all(relevant.map(async row => {
    const owner = normalizeEmail(row.sharedBy);
    if (!validSeller(owner)) { row.sellerExpirationNotice = { status: 'no-seller' }; return; }
    if (owner === normalizeEmail(ADMIN_EMAIL)) { row.sellerExpirationNotice = { status: 'admin-owner' }; return; }
    if (!store) { row.sellerExpirationNotice = { status: 'unavailable' }; return; }
    try {
      const digest = createHash('sha256').update(`${row.invitationId || row.id}:${row.expiresAt}`).digest('hex');
      const event = await store.get(`seller-expiration:${digest}`, { type: 'json' });
      const recipient = normalizeEmail(event?.recipient);
      const status = !event ? 'unrecorded' : event.status === 'sent'
        ? (!recipient ? 'legacy-sent' : recipient === owner ? 'sent' : 'previous-seller')
        : ['failed', 'unknown', 'sending'].includes(event.status) ? event.status : 'unavailable';
      row.sellerExpirationNotice = {
        status, ...(recipient ? { recipient } : {}),
        ...(Number.isFinite(event?.sentAt) ? { sentAt: event.sentAt } : {}),
        ...(Number.isFinite(event?.updatedAt) ? { updatedAt: event.updatedAt } : {}),
        ...(typeof event?.messageId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(event.messageId)
          ? { messageId: event.messageId } : {})
      };
    } catch { row.sellerExpirationNotice = { status: 'unavailable' }; }
  }));
};

const queryAdminRows = (rows, query, now, isSuperAdmin) => {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const order = new Map([['24 Hours', 1], ['7 Days', 2], ['1 Month', 3], ['3 Months', 4], ['6 Months', 5], ['Extended', 6], ['Permanent', 7]]);
  const search = (query.search || '').trim().toLowerCase();
  const status = query.status || '';
  const sharedBy = (query.sharedBy || '').trim().toLowerCase();
  const sort = query.sort || 'createdAt';
  const direction = query.direction || 'descending';
  const page = query.page === undefined ? 1 : Number(query.page);
  if (search.length > 254 || !['', 'active', 'expired', 'awaiting-response', 'pending', 'revoked'].includes(status) ||
      (sharedBy && !normalizeEmail(sharedBy)) ||
      !['createdAt', 'customerEmail', 'sharedBy', 'duration', 'expiresAt', 'status', 'resetCount'].includes(sort) ||
      !['ascending', 'descending'].includes(direction) || !Number.isSafeInteger(page) || page < 1) return null;
  const salespeople = [...new Set(rows.map(row => normalizeEmail(row.sharedBy)).filter(Boolean))]
    .sort((a, b) => collator.compare(a, b));
  const value = (entry) => {
    if (sort === 'duration') return order.get(entry.duration);
    if (sort === 'expiresAt' && entry.expiresAt === null) return Infinity;
    if (['createdAt', 'expiresAt', 'resetCount'].includes(sort)) {
      return Number.isFinite(entry[sort]) ? entry[sort] : undefined;
    }
    return typeof entry[sort] === 'string' && entry[sort].trim() ? entry[sort] : undefined;
  };
  const matching = rows.filter(entry =>
    (!search || String(entry.customerEmail || '').toLowerCase().includes(search) ||
      String(entry.sharedBy || '').toLowerCase().includes(search)) &&
    (!status || entry.status === status) && (!sharedBy || normalizeEmail(entry.sharedBy) === sharedBy)
  ).sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === undefined && right !== undefined) return 1;
    if (right === undefined && left !== undefined) return -1;
    const comparison = left === undefined || right === undefined ? 0 :
      typeof left === 'number' ? (left < right ? -1 : left > right ? 1 : 0) : collator.compare(left, right);
    return comparison * (direction === 'ascending' ? 1 : -1) || collator.compare(String(a.id), String(b.id));
  });
  return {
    entries: matching.slice((page - 1) * 25, page * 25),
    page,
    total: matching.length,
    pages: Math.ceil(matching.length / 25),
    salespeople,
    bulkEligibleCount: rows.filter(row => row.canBulkDelete).length,
    bulkReviewCount: isSuperAdmin ? rows.filter(row => isExpired(row, now)).length : 0
  };
};

// Tombstones prevent an in-flight redemption from recreating a deleted grant.
const deletionMarker = (record, administrator, now, markWatermark = true) => ({
  id: record.id,
  ...(record.invitationId ? { invitationId: record.invitationId } : {}),
  ...(record.grantId ? { grantId: record.grantId } : {}),
  status: 'deleted',
  expiresAt: 0,
  deletedAt: now,
  deletedBy: administrator,
  originalExpiresAt: record.expiresAt,
  ...(record.duration ? { duration: record.duration } : {}),
  ...(Number.isFinite(record.createdAt) ? { createdAt: record.createdAt } : {}),
  ...(record.revokedAt ? { revokedAt: record.revokedAt, revokedBy: record.revokedBy || null } : {}),
  ...((record.revokedAt || record.status === 'revoked' || record.wasRevoked) ? {
    wasRevoked: true,
    ...(normalizeEmail(record.email || record.customerEmail)
      ? { customerHash: hashEmail(normalizeEmail(record.email || record.customerEmail)) }
      : record.customerHash ? { customerHash: record.customerHash } : {})
  } : {}),
  ...(record.reissuedAt ? { reissuedAt: record.reissuedAt } : {}),
  ...(Array.isArray(record.deviceResetAudit) ? { deviceResetAudit: record.deviceResetAudit } : {}),
  ...(record.tokenHash ? { tokenHash: record.tokenHash } : {}),
  cleanupPending: true,
  ...(markWatermark && normalizeEmail(record.email) ? {
    cleanupWatermark: {
      customerHash: hashEmail(normalizeEmail(record.email)),
      expiresAt: record.revokedAt || (getActiveGrant(record, now) ? now : record.expiresAt)
    }
  } : {})
});

const verifyConditionalWrites = async (store) => {
  const key = `deletion-probe:${createId()}`;
  try {
    const created = await store.setJSON(key, { probe: 1 }, { onlyIfNew: true });
    if (!created?.modified || !created.etag) throw new Error('Conditional guest storage is unavailable.');
    const duplicate = await store.setJSON(key, { probe: 2 }, { onlyIfNew: true });
    const conflict = await store.setJSON(key, { probe: 3 }, { onlyIfMatch: '"deletion-probe-conflict"' });
    if (duplicate?.modified !== false || conflict?.modified !== false) {
      throw new Error('Conditional guest storage did not reject a conflict.');
    }
  } finally {
    await store.delete(key);
  }
};

const deleteIndividualInvitation = async (invitationStore, grantStore, grants, id, administrator, now, expectedEtag) => {
  const key = `invitation:${id}`;
  const initial = await invitationStore.getWithMetadata(key, { type: 'json' });
  const invitation = initial?.data;
  if (!invitation || invitation.status === 'deleted') return false;
  if (expectedEtag && initial.etag !== expectedEtag) return false;
  if (invitation.id !== id || typeof invitation.grantId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(invitation.grantId)) {
    throw new Error('Guest invitation linkage is invalid.');
  }
  if (grants.some(grant => grant.status !== 'deleted' &&
      grant.invitationId === id && grant.id !== invitation.grantId)) {
    throw new Error('Guest invitation has conflicting grants.');
  }

  const grantKey = `grant:${invitation.grantId}`;
  let secured = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await grantStore.getWithMetadata(grantKey, { type: 'json' });
    if (current && (current.data?.id !== invitation.grantId || current.data?.invitationId !== id)) {
      throw new Error('Guest grant linkage is invalid.');
    }
    if (current?.data.status === 'deleted') {
      if (expectedEtag) return false;
      secured = true;
      break;
    }
    if (current && !current.etag) throw new Error('Guest grant metadata is unavailable.');
    const marker = deletionMarker(current?.data || { id: invitation.grantId, invitationId: id }, administrator, now());
    const changed = await grantStore.setJSON(grantKey, marker, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (changed.modified) {
      secured = true;
      break;
    }
  }
  if (!secured) throw new Error('Guest grant deletion conflicted repeatedly.');

  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      const current = await invitationStore.getWithMetadata(key, { type: 'json' });
      if (!current || current.data?.status === 'deleted') return false;
      if (expectedEtag && current.etag !== expectedEtag) return false;
      if (!current.etag || current.data?.id !== id || current.data?.grantId !== invitation.grantId) {
        throw new Error('Guest invitation linkage changed during deletion.');
      }
      const changed = await invitationStore.setJSON(key, deletionMarker(current.data, administrator, now()), { onlyIfMatch: current.etag });
      if (changed.modified) return true;
    }
    throw new Error('Guest invitation deletion conflicted repeatedly.');
  } catch (error) {
    throw Object.assign(new Error('Guest access was invalidated but its invitation could not be erased.', { cause: error }), { recordDeleted: true });
  }
};

const deleteGuestRecord = async (invitationStore, grantStore, grants, type, id, bulk, administrator, now, cutoff, avoidRevoked = false, markWatermark = true, expectedEtag, skipInfo) => {
  const skip = reason => {
    if (skipInfo) skipInfo.reason = reason;
    return false;
  };
  if (!bulk && type === 'invitation') {
    if (avoidRevoked) {
      const current = await invitationStore.get(`invitation:${id}`, { type: 'json' });
      if (current && isAwaitingResponse(current)) return skip('Marked as Awaiting Response.');
    }
    return deleteIndividualInvitation(invitationStore, grantStore, grants, id, administrator, now, expectedEtag);
  }
  const store = type === 'grant' ? grantStore : invitationStore;
  const key = `${type}:${id}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await store.getWithMetadata(key, { type: 'json' });
    const record = current?.data;
    if (!record || record.status === 'deleted') return skip('The record was already deleted or no longer exists.');
    if (record.id !== id) {
      if (bulk) return skip('The record identifier is invalid.');
      throw new Error('Guest record identifier is invalid.');
    }
    if (!current.etag) throw new Error('Guest record metadata is unavailable.');
    if ((bulk || avoidRevoked) && isAwaitingResponse(record)) return skip('Marked as Awaiting Response.');
    if (avoidRevoked && (record.status === 'revoked' || record.revokedAt)) return skip('The record is revoked.');
    if (bulk && !(type === 'invitation' ? isExpired(record, Math.min(now(), cutoff)) :
      isBulkDeletable(record, Math.min(now(), cutoff)))) {
      return skip('Access was renewed, is not expired, or has an invalid or permanent duration.');
    }

    if (type === 'invitation') {
      if (record.usedAt || !['pending', 'revoked', 'reissued'].includes(record.status)) {
        return skip('The invitation was used or is being activated.');
      }
      if (record.grantId && !/^[0-9a-f-]{36}$/i.test(record.grantId)) return skip('The linked grant identifier is invalid.');
      if (grants.some(grant => grant.invitationId === id)) return skip('A linked grant exists and requires review.');
      if (record.grantId && await grantStore.get(`grant:${record.grantId}`, { type: 'json' })) {
        return skip('A linked grant exists and requires review.');
      }
    } else if (bulk && ['pending', 'activating'].includes(record.status)) {
      return skip('The grant is pending or being activated.');
    } else if (record.invitationId) {
      const invitation = await invitationStore.get(`invitation:${record.invitationId}`, { type: 'json' });
      if (invitation && (invitation.id !== record.invitationId || invitation.grantId !== record.id ||
          (bulk && !invitation.usedAt))) {
        if (bulk) return skip('The invitation linkage is inconsistent or the invitation was not used.');
        throw new Error('Guest invitation linkage is invalid.');
      }
      if (grants.some(grant => grant.status !== 'deleted' &&
          grant.invitationId === record.invitationId && grant.id !== record.id)) {
        if (bulk) return skip('Multiple grants share this invitation and require review.');
        throw new Error('Guest invitation has conflicting grants.');
      }
    }

    const changed = await store.setJSON(key, deletionMarker(record, administrator, now(), markWatermark), { onlyIfMatch: current.etag });
    if (!changed.modified) continue;

    try {
      if (type === 'grant' && record.invitationId) {
        const invitationKey = `invitation:${record.invitationId}`;
        for (let retry = 0; retry < 10; retry++) {
          const linked = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
          if (!linked) break;
          if (linked.data.status === 'deleted') break;
          if (!linked.etag) throw new Error('Guest invitation metadata is unavailable.');
          if (linked.data.id !== record.invitationId || linked.data.grantId !== record.id) {
            throw new Error('Guest invitation linkage changed during deletion.');
          }
          const updated = await invitationStore.setJSON(
            invitationKey, deletionMarker(linked.data, administrator, now()), { onlyIfMatch: linked.etag }
          );
          if (updated.modified) break;
          if (retry === 9) throw new Error('Guest invitation deletion conflicted repeatedly.');
        }
      }
    } catch (error) {
      throw Object.assign(new Error('Guest access was invalidated but its invitation could not be erased.', { cause: error }), { recordDeleted: true });
    }
    // Tokens and sessions are invalid once their invitation or grant is tombstoned.
    return true;
  }
  throw new Error('Guest record deletion conflicted repeatedly.');
};

const retryGuestArtifactCleanup = async (invitationStore, grantStore, type, id, administrator, now, dependencies) => {
  const selected = await (type === 'grant' ? grantStore : invitationStore).get(`${type}:${id}`, { type: 'json' });
  if (!selected || selected.status !== 'deleted') throw new Error('Deleted record was not found.');
  const grantId = type === 'grant' ? id : selected.grantId;
  const invitationId = type === 'invitation' ? id : selected.invitationId;
  if ((!grantId && type !== 'invitation') || (grantId && !/^[0-9a-f-]{36}$/i.test(grantId)) ||
      (invitationId && !/^[0-9a-f-]{36}$/i.test(invitationId))) {
    throw new Error('Deleted record linkage is unavailable.');
  }
  if (!grantId && (await listStoreRecords(grantStore, 'grant:')).some(grant => grant.invitationId === invitationId)) {
    throw new Error('Guest invitation has a linked grant. Cleanup requires review.');
  }
  const grant = grantId ? await grantStore.get(`grant:${grantId}`, { type: 'json' }) : null;
  if (grant && (grant.status !== 'deleted' || grant.id !== grantId ||
      (invitationId && grant.invitationId !== invitationId))) {
    throw new Error('Guest grant changed. Cleanup requires review.');
  }
  let invitation = invitationId ? await invitationStore.getWithMetadata(`invitation:${invitationId}`, { type: 'json' }) : null;
  if (invitation && (invitation.data.id !== invitationId ||
      (invitation.data.grantId && invitation.data.grantId !== grantId))) {
    throw new Error('Guest invitation changed. Cleanup requires review.');
  }
  if (!selected.cleanupPending && !grant?.cleanupPending && !invitation?.data?.cleanupPending) return false;
  if (invitation && invitation.data.status !== 'deleted') {
    if (!grant || grant.status !== 'deleted' || invitation.data.grantId !== grantId || !invitation.etag) {
      throw new Error('Guest invitation is still active. Cleanup requires review.');
    }
    const changed = await invitationStore.setJSON(`invitation:${invitationId}`,
      deletionMarker(invitation.data, administrator, now()), { onlyIfMatch: invitation.etag });
    if (!changed?.modified) throw new Error('Guest invitation changed. Cleanup requires review.');
    invitation = await invitationStore.getWithMetadata(`invitation:${invitationId}`, { type: 'json' });
  }
  if (grant?.cleanupWatermark) {
    await recordExpirationWatermark(grant.cleanupWatermark.customerHash, grant.cleanupWatermark.expiresAt, dependencies);
  }
  if (grantId) await removeDeletedGuestArtifacts(invitation?.data, grantId, dependencies);
  else await removeDeletedGuestInvitationToken(invitation?.data, dependencies);
  await completeGuestArtifactCleanup(invitationId, grantId, dependencies);
  return true;
};

export const createCatalogGuestAdminHandler = (dependencies = {}) => async (event) => {
  const method = event.httpMethod;
  if (method !== 'GET' && method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  const sellerAuthMode = event.queryStringParameters?.scope === 'mine';
  const supervisorMode = event.queryStringParameters?.scope === 'supervise';
  const sellerMode = sellerAuthMode || supervisorMode;
  let authorization;
  try {
    if (sellerAuthMode) {
      if (method === 'POST' && !isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
      const authenticated = await (dependencies.getSellerSession || getSellerAdminSession)(event, {
        getStore: dependencies.getSellerAuthStore, now: dependencies.now,
        getEmployeeSession: dependencies.getEmployeeSession, getEmployeeStore: dependencies.getEmployeeStore
      });
      authorization = authenticated ? { ok: true, session: authenticated.session } : { ok: false, reason: 'unauthorized' };
    } else {
      authorization = await (dependencies.authorizeAdmin || requireAdminRequest)(event, { stateChanging: method === 'POST' });
    }
  } catch {
    return jsonResponse({ error: 'Authorization is temporarily unavailable.' }, 503);
  }
  if (!authorization.ok) {
    return jsonResponse(
      { error: authorization.reason === 'csrf' ? 'Request could not be completed.' : 'Unauthorized.' },
      authorization.reason === 'csrf' ? 403 : 401
    );
  }

  const actor = normalizeEmail(authorization.session?.email);
  const adminAuthenticated = !sellerAuthMode && actor === ADMIN_EMAIL;
  const isSuperAdmin = adminAuthenticated && !supervisorMode;
  if (!adminAuthenticated && (!sellerAuthMode || !validSeller(actor))) {
    return jsonResponse({ error: 'Super Admin access is required.' }, 403);
  }
  const viewedSeller = supervisorMode ? normalizeEmail(event.queryStringParameters?.seller) : actor;
  if (supervisorMode && !validSeller(viewedSeller)) {
    return jsonResponse({ error: 'Select a valid Prime Line salesperson.' }, 400);
  }
  // Supervision uses only the real Super Admin session. The selected seller scopes
  // the records, not the audit actor or the authenticated identity.
  const ownsRecord = record => isSuperAdmin || Boolean(record && normalizeEmail(record.sharedBy) === viewedSeller);
  const getInvitations = dependencies.getInvitationStore || getInvitationStore;
  const getGrants = dependencies.getGrantStore || getGrantStore;
  const now = dependencies.now || Date.now;
  let releaseCustomerLock;
  let consultationEmail;
  try {
    if (method === 'GET') {
      const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
      const query = event.queryStringParameters || {};
      if (query.bulkTransferPreview === '1') {
        if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        const source = normalizeEmail(query.source), target = normalizeEmail(query.target);
        if (!validSeller(source) || !validSeller(target) || source === target) return jsonResponse({ error: 'Choose two different Prime Line salespeople.' }, 400);
        const storage = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
        const previous = await storage.get(bulkTransferKey(source, target), { type: 'json' });
        if (previous && !bulkTransferView(previous).done) return jsonResponse({ resume: bulkTransferView(previous) });
        const plan = await collectBulkTransfer(source, target, invitationStore, grantStore);
        return jsonResponse({ fingerprint: plan.fingerprint, total: plan.customers.length, skipped: plan.skipped });
      }
      if (query.cleanupPreview === '1') {
        if (!isSuperAdmin) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        return jsonResponse(await duplicateCleanupPlan(invitationStore, grantStore, now()));
      }
      if (query.history !== undefined) {
        if (!isSuperAdmin) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        if (typeof query.history !== 'string' || !/^[0-9a-f-]{36}$/i.test(query.history)) {
          return jsonResponse({ error: 'Invalid grant.' }, 400);
        }
        const grant = await grantStore.get(`grant:${query.history}`, { type: 'json' });
        if (!grant || grant.id !== query.history || grant.status === 'deleted') {
          return jsonResponse({ error: 'Access grant was not found.' }, 404);
        }
        return jsonResponse({ resetHistory: resetHistory(grant) });
      }
      if (query.expiredPreview === '1') {
        if (!isSuperAdmin) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        const asOf = Number(query.asOf);
        if (!query.asOf || !Number.isFinite(asOf) || asOf > now() ||
            typeof query.snapshotId !== 'string' || !/^[0-9a-f-]{36}$/i.test(query.snapshotId)) {
          return jsonResponse({ error: 'Refresh the records before deleting expired access.' }, 400);
        }
        const indexStore = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
        const [snapshot, revision] = await Promise.all([
          indexStore.get('snapshot', { type: 'json' }),
          indexStore.get('revision', { type: 'json' })
        ]);
        if (snapshot?.id !== query.snapshotId || snapshot.version !== INDEX_VERSION ||
            snapshot.revision !== revision?.revision || !Array.isArray(snapshot.rows)) {
          return jsonResponse({ error: 'The records changed. Refresh before deleting expired access.' }, 409);
        }
        const expired = indexRowsAt(snapshot.rows, asOf, true).filter(row => isExpired(row, asOf));
        return jsonResponse({
          candidates: expired.filter(row => row.canBulkDelete).map(({ id, recordType, customerEmail }) =>
            ({ id, recordType, customerEmail })),
          skipped: expired.filter(row => !row.canBulkDelete).map(({ id, recordType, customerEmail, bulkBlockReason }) =>
            ({ id: typeof id === 'string' ? id : 'unavailable', recordType, customerEmail,
              reason: bulkBlockReason || 'The record is protected by access safety rules.' }))
        });
      }
      const snapshot = await loadGuestAdminIndex(
        async time => (await buildAdminRows(invitationStore, grantStore, time, true))
          .map(({ resetHistory: _history, ...row }) => row),
        dependencies,
        query.refresh === '1'
      );
      const asOf = now();
      let ownedRows = snapshot.rows.filter(ownsRecord);
      if (sellerMode) {
        // An index invalidation failure must never expose another seller's customer.
        const verified = [];
        for (let index = 0; index < ownedRows.length; index += 10) {
          const batch = await Promise.all(ownedRows.slice(index, index + 10).map(async row => {
            const store = row.recordType === 'grant' ? grantStore : invitationStore;
            const record = await store.get(`${row.recordType}:${row.id}`, { type: 'json' });
            return record && record.status !== 'deleted' && ownsRecord(record) ? row : null;
          }));
          verified.push(...batch.filter(Boolean));
        }
        ownedRows = verified;
      }
      const rows = indexRowsAt(ownedRows, asOf, isSuperAdmin, sellerMode);
      const result = queryAdminRows(rows, query, asOf, isSuperAdmin);
      if (!result) return jsonResponse({ error: 'Invalid catalog access query.' }, 400);
      if (isSuperAdmin) await attachSellerExpirationNotices(result.entries, dependencies);
      const nextExpiration = rows.reduce((next, row) =>
        ['active', 'pending'].includes(row.status) && Number.isFinite(row.expiresAt) && row.expiresAt > asOf
          ? Math.min(next, row.expiresAt) : next, Infinity);
      const cacheForMs = Math.max(0, Math.min(60_000, snapshot.builtAt + 60_000 - asOf, nextExpiration - asOf));
      return jsonResponse({ ...result, asOf, cacheForMs, snapshotId: isSuperAdmin ? snapshot.id : null,
        isSuperAdmin, sellerMode, ...(supervisorMode ? { supervisorMode: true, viewedSeller } : {}) });
    }

    if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
    const payload = (dependencies.parseBody || parseBody)(event, 5 * 1024 * 1024);
    if (!payload || !['revoke', 'reissue', 'reset-devices', 'extend', 'resend-access', 'delete', 'delete-expired', 'cleanup-duplicates', 'retry-cleanup', 'recover-customer-lock', 'mark-awaiting-response', 'clear-awaiting-response', 'transfer-customer', 'bulk-transfer-start', 'bulk-transfer-step'].includes(payload.action)) {
      return jsonResponse({ error: 'Invalid request.' }, 400);
    }

    if (sellerMode && !['extend', 'resend-access', 'reset-devices', 'reissue', 'revoke'].includes(payload.action)) {
      return jsonResponse({ error: 'Super Admin access is required.' }, 403);
    }

    if (payload.action === 'recover-customer-lock') {
      if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
      if (payload.confirmed !== true) return jsonResponse({ error: 'Confirm lock recovery first.' }, 400);
      const result = await recoverGuestCustomerLock(payload.customerEmail, dependencies);
      return result.error ? jsonResponse({ error: result.error }, result.status) : jsonResponse(result);
    }

    if (payload.action === 'resend-access') {
      if (typeof payload.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.grantId)) {
        return jsonResponse({ error: 'Invalid grant.' }, 400);
      }
      const grantStore = await getGrants();
      let grant = await grantStore.get(`grant:${payload.grantId}`, { type: 'json' });
      if (sellerMode && grant && ownsRecord(grant) && normalizeEmail(grant.email)) {
        releaseCustomerLock = await acquireGuestCustomerLock(grant.email, { ...dependencies, boundedCustomerLock: true });
        if (!releaseCustomerLock) return jsonResponse({ error: 'Catalog access is being updated. Please try again.' }, 409);
        grant = await grantStore.get(`grant:${payload.grantId}`, { type: 'json' });
      }
      if (!ownsRecord(grant)) return jsonResponse({ error: 'Access grant was not found.' }, 404);
      if (!grant || grant.id !== payload.grantId || (sellerMode && grant.status !== 'active') || !getActiveGrant(grant, now())) {
        return jsonResponse({ error: 'Only active catalog access can be sent.' }, 409);
      }
      return jsonResponse(await sendAdminAccessEmails(grant, 'resent', grantStore, dependencies, now, authorization.session.email));
    }

    if (['bulk-transfer-start', 'bulk-transfer-step'].includes(payload.action)) {
      if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
      const source = normalizeEmail(payload.source), target = normalizeEmail(payload.target);
      if (!validSeller(source) || !validSeller(target) || source === target) return jsonResponse({ error: 'Choose two different Prime Line salespeople.' }, 400);
      const storage = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
      const key = bulkTransferKey(source, target);
      const current = await storage.getWithMetadata(key, { type: 'json' });
      if (payload.action === 'bulk-transfer-start') {
        if (payload.confirmed !== true) return jsonResponse({ error: 'Confirm the transfer first.' }, 400);
        if (current?.data && !bulkTransferView(current.data).done) {
          if (payload.resumeId !== current.data.id) return jsonResponse({ error: 'A transfer is already in progress. Review again to resume.' }, 409);
          return jsonResponse(bulkTransferView(current.data));
        }
        const plan = await collectBulkTransfer(source, target, await getInvitations(), await getGrants());
        if (payload.fingerprint !== plan.fingerprint || !plan.customers.length) return jsonResponse({ error: 'The customer list changed or is empty. Review again.' }, 409);
        const job = { id: createId(), source, target, customers: plan.customers, skipped: plan.skipped, results: [], createdAt: now() };
        const write = await storage.setJSON(key, job, current?.etag ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
        return write.modified ? jsonResponse(bulkTransferView(job)) : jsonResponse({ error: 'Transfer changed. Review again.' }, 409);
      }
      const job = current?.data;
      if (!job || !current.etag || job.id !== payload.id) return jsonResponse({ error: 'Transfer was not found. Review again.' }, 404);
      if (bulkTransferView(job).done) return jsonResponse(bulkTransferView(job));
      if (job.results.length < job.customers.length) {
        const email = job.customers[job.results.length];
        releaseCustomerLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
        if (!releaseCustomerLock) return jsonResponse({ error: 'A customer is currently being updated. Resume the transfer shortly.' }, 409);
        const latest = await storage.getWithMetadata(key, { type: 'json' });
        if (latest?.etag !== current.etag) return jsonResponse({ error: 'Transfer changed. Review again to resume.' }, 409);
        await invalidateGuestAdminIndex(dependencies);
        let outcome;
        try {
          outcome = await transferCustomer(email, target, actor, dependencies, await getInvitations(), await getGrants(), now, { source, id: job.id });
        } finally { await tryInvalidateGuestAdminIndex(dependencies); }
        // Storage failures may have changed only some records. Leave the job pending for safe retry.
        if (outcome.status === 503) return jsonResponse({ error: outcome.error }, 503);
        const result = { customerEmail: email, transferred: outcome.transferred === true, ...(outcome.error ? { reason: outcome.error } : {}) };
        const updated = { ...job, results: [...job.results, result] };
        const write = await storage.setJSON(key, updated, { onlyIfMatch: current.etag });
        return write.modified ? jsonResponse(bulkTransferView(updated)) : jsonResponse({ error: 'Transfer progress could not be saved. Review again to resume.' }, 409);
      }
      // A stable provider idempotency key prevents duplicate summaries on retries.
      let notificationJob = job, notificationEtag = current.etag;
      if (!job.sellerSignInToken && job.copyOutcomes?.[job.target] !== 'accepted') {
        const sellerSignInToken = await issueSellerMagicToken(job.target, dependencies);
        notificationJob = { ...job, sellerSignInToken };
        const prepared = await storage.setJSON(key, notificationJob, { onlyIfMatch: current.etag });
        if (!prepared.modified || !prepared.etag) return jsonResponse({ error: 'Transfer changed. Review again to resume notification.' }, 409);
        notificationEtag = prepared.etag;
      }
      const summary = await sendBulkTransferSummary(notificationJob, dependencies);
      const updated = { ...notificationJob, ...summary };
      if (summary.copyOutcomes?.[job.target] === 'accepted') delete updated.sellerSignInToken;
      const write = await storage.setJSON(key, updated, { onlyIfMatch: notificationEtag });
      return write.modified ? jsonResponse(bulkTransferView(updated)) : jsonResponse({ error: 'Summary status could not be saved. Review again to resume.' }, 409);
    }

    if (payload.action === 'transfer-customer') {
      const email = normalizeEmail(payload.customerEmail);
      const owner = normalizeEmail(payload.newSellerEmail);
      if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
      if (!email || !owner || !/^[^\s@]+@primelinedist\.com$/i.test(owner) || owner === email || payload.confirmed !== true) {
        return jsonResponse({ error: 'Enter a valid Prime Line salesperson email and confirm the transfer.' }, 400);
      }
      releaseCustomerLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
      if (!releaseCustomerLock) return jsonResponse({ error: 'Catalog access is being updated. Please try again.' }, 409);
      await invalidateGuestAdminIndex(dependencies);
      try {
        const result = await transferCustomer(email, owner, actor, dependencies, await getInvitations(), await getGrants(), now);
        if (result.error) {
          const { status, ...body } = result;
          return jsonResponse(body, status);
        }
        return jsonResponse(result);
      } finally {
        await tryInvalidateGuestAdminIndex(dependencies);
      }
    }

    const consultation = ['mark-awaiting-response', 'clear-awaiting-response'].includes(payload.action);
    if (consultation && (!isSuperAdmin ||
        !['grant', 'invitation'].includes(payload.recordType) ||
        typeof payload.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.id))) {
      return jsonResponse({ error: !isSuperAdmin
        ? 'Super Admin access is required.' : 'Invalid record.' }, !isSuperAdmin ? 403 : 400);
    }
    if (payload.action === 'extend' || payload.action === 'reissue' || consultation ||
        (sellerMode && ['revoke', 'reset-devices'].includes(payload.action))) {
      const type = consultation ? payload.recordType : payload.action === 'reissue' ? 'invitation' : 'grant';
      const id = consultation ? payload.id : payload.action === 'reissue' ? payload.invitationId : payload.grantId;
      if (typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) {
        const store = type === 'grant' ? await getGrants() : await getInvitations();
        const record = await store.get(`${type}:${id}`, { type: 'json' });
        if (!ownsRecord(record)) return jsonResponse({ error: 'Record was not found.' }, 404);
        if (consultation && (!record || record.status === 'deleted')) return jsonResponse({ error: 'Record was not found.' }, 404);
        if (record && record.status !== 'deleted') {
          const email = normalizeEmail(type === 'grant' ? record.email : record.customerEmail);
          if (!email && (payload.action === 'reissue' || consultation)) {
            return jsonResponse({ error: 'Customer email is unavailable. Contact support.' }, 409);
          }
          if (email) {
            releaseCustomerLock = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
            if (!releaseCustomerLock) return jsonResponse({ error: 'Catalog access is being updated. Please try again.' }, 409);
            if (consultation) consultationEmail = email;
          }
        }
      }
    }
    await invalidateGuestAdminIndex(dependencies);
    try {
      if (consultation) {
        const store = payload.recordType === 'grant' ? await getGrants() : await getInvitations();
        const key = `${payload.recordType}:${payload.id}`;
        for (let attempt = 0; attempt < 10; attempt++) {
          const current = await store.getWithMetadata(key, { type: 'json' });
          const record = current?.data;
          if (!record || record.status === 'deleted') return jsonResponse({ error: 'Record was not found.' }, 404);
          if (record.id !== payload.id || !current.etag) throw new Error('Guest record metadata is invalid.');
          if (normalizeEmail(payload.recordType === 'grant' ? record.email : record.customerEmail) !== consultationEmail) {
            return jsonResponse({ error: 'The customer associated with this record changed. Refresh and retry.' }, 409);
          }
          if (payload.action === 'mark-awaiting-response' &&
              (!isExpired(record, now()) || record.revokedAt || record.status === 'revoked' ||
               (payload.recordType === 'grant' && ['pending', 'activating'].includes(record.status)) ||
               (payload.recordType === 'invitation' && (record.status !== 'pending' || record.usedAt)))) {
            return jsonResponse({ error: 'Only expired access or unused expired invitations can be marked.' }, 409);
          }
          if (payload.action === 'mark-awaiting-response' && isAwaitingResponse(record)) {
            return jsonResponse({ error: 'This record is already awaiting a response.' }, 409);
          }
          if (payload.action === 'clear-awaiting-response' && !isAwaitingResponse(record)) {
            return jsonResponse({ error: 'This record is not awaiting a response.' }, 409);
          }
          const { awaitingResponseAt: _previous, ...remaining } = record;
          const updated = payload.action === 'mark-awaiting-response'
            ? { ...remaining, awaitingResponseAt: now() } : remaining;
          const changed = await store.setJSON(key, updated, { onlyIfMatch: current.etag });
          if (changed.modified) return jsonResponse({ awaitingResponseAt: updated.awaitingResponseAt ?? null });
        }
        throw new Error('Guest consultation status conflicted repeatedly.');
      }
      if (payload.action === 'retry-cleanup') {
        if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        if (!['grant', 'invitation'].includes(payload.recordType) ||
            typeof payload.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.id)) {
          return jsonResponse({ error: 'Invalid cleanup record.' }, 400);
        }
        const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
        const retried = await retryGuestArtifactCleanup(invitationStore, grantStore, payload.recordType, payload.id,
          authorization.session.email, now, dependencies);
        return jsonResponse({ retried });
      }
      if (payload.action === 'cleanup-duplicates') {
        if (!isSuperAdmin) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        if (typeof payload.previewId !== 'string' || !/^[0-9a-f]{64}$/.test(payload.previewId)) {
          return jsonResponse({ error: 'Preview duplicate cleanup before confirming.' }, 400);
        }
        const email = normalizeEmail(payload.customerEmail);
        if (!email) return jsonResponse({ error: 'Select a customer from the cleanup preview.' }, 400);
        const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
        const plan = await duplicateCleanupPlan(invitationStore, grantStore, now());
        if (plan.previewId !== payload.previewId) return jsonResponse({ error: 'Records changed. Preview cleanup again.' }, 409);
        const candidates = plan.candidates.filter(candidate => candidate.email === email);
        if (!candidates.length) return jsonResponse({ error: 'No eligible records remain for this customer.' }, 409);
        await verifyConditionalWrites(invitationStore);
        await verifyConditionalWrites(grantStore);
        let deleted = 0;
        const release = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
        if (!release) return jsonResponse({ deleted, error: 'Customer access is being updated. Preview again.' }, 409);
        try {
          const currentPlan = await duplicateCleanupPlan(invitationStore, grantStore, now());
          if (JSON.stringify(currentPlan.candidates.filter(candidate => candidate.email === email)) !== JSON.stringify(candidates)) {
            return jsonResponse({ deleted, error: 'Records changed. Preview cleanup again.' }, 409);
          }
          const grants = await listStoreRecords(grantStore, 'grant:');
          for (const candidate of candidates) {
            const removed = await deleteGuestRecord(
              invitationStore, grantStore, grants, candidate.recordType, candidate.id,
              candidate.recordType === 'grant', authorization.session.email, now, now(), true, candidate.active
            );
            if (!removed) return jsonResponse({ deleted, error: 'Records changed. Preview cleanup again.' }, 409);
            deleted++;
            await retryGuestArtifactCleanup(invitationStore, grantStore, candidate.recordType, candidate.id,
              authorization.session.email, now, dependencies);
          }
        } catch (error) {
          if (error.recordDeleted) deleted++;
          console.error('Duplicate catalog cleanup could not be completed.', error);
          return jsonResponse({ deleted, error: 'Cleanup was incomplete. Refresh and contact support.' }, 503);
        } finally {
          await release();
        }
        return jsonResponse({ deleted });
      }
      if (payload.action === 'extend') {
        if (typeof payload.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.grantId) ||
            !['7-days', '1-month', '3-months', '6-months', 'custom', 'permanent'].includes(payload.duration) ||
            (payload.notifyCustomer !== undefined && typeof payload.notifyCustomer !== 'boolean')) {
          return jsonResponse({ error: 'Invalid access extension.' }, 400);
        }
        let customExpiration;
        if (payload.duration === 'custom') {
          if (typeof payload.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
            return jsonResponse({ error: 'Enter a valid expiration date.' }, 400);
          }
          customExpiration = Date.parse(`${payload.date}T23:59:59.999Z`);
          if (!Number.isFinite(customExpiration) || new Date(customExpiration).toISOString().slice(0, 10) !== payload.date) {
            return jsonResponse({ error: 'Enter a valid expiration date.' }, 400);
          }
        }
        const grantStore = await getGrants();
        const result = await updateGuestGrant(grantStore, payload.grantId, async (grant) => {
          if (!ownsRecord(grant)) return { forbidden: true };
          if (sellerMode && grant.status !== 'active') return { inactive: true };
          if (grant.status === 'deleted' || grant.status === 'revoked' || grant.revokedAt) return { inactive: true };
          if (grant.expiresAt === null) return { permanent: true };
          if (!Number.isFinite(grant.expiresAt)) return { invalid: true };
          const currentTime = now();
          const base = Math.max(grant.expiresAt, currentTime);
          const expiresAt = payload.duration === 'custom' ? customExpiration : getGrantExpiresAt(payload.duration, base);
          if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= base ||
              !Number.isFinite(new Date(expiresAt).getTime()))) return { invalid: true };
          const { awaitingResponseAt: _awaitingResponseAt, ...remaining } = grant;
          return { reactivated: grant.expiresAt <= currentTime, grant: {
            ...remaining,
            expiresAt,
            lastExtendedAt: now(),
            lastExtendedBy: authorization.session.email,
            ...(expiresAt === null ? { duration: 'permanent' } : {})
          } };
        });
        if (result.missing || result.forbidden) return jsonResponse({ error: 'Access grant was not found.' }, 404);
        if (result.inactive) return jsonResponse({ error: 'Revoked or deleted access cannot be extended.' }, 409);
        if (result.permanent) return jsonResponse({ error: 'This access is already permanent.' }, 409);
        if (result.invalid) return jsonResponse({ error: 'The expiration must be later than the current access.' }, 400);
        let notification = { emailStatus: 'not_requested', copyStatus: 'not_requested' };
        if (payload.notifyCustomer) {
          try {
            notification = await sendAdminAccessEmails(result.grant, result.reactivated ? 'reactivated' : 'extended', grantStore, dependencies, now, authorization.session.email);
          } catch (error) {
            console.error('Catalog access was extended, but its email outcome is unknown.', error);
            notification = { emailStatus: 'unknown', copyStatus: 'unknown' };
          }
        }
        if (sellerMode && !payload.notifyCustomer) {
          notification.copyStatus = await sendCatalogManagementCopies(result.grant,
            result.reactivated ? 'reactivated' : 'extended', actor, dependencies);
        }
        return jsonResponse({ extended: true, expiresAt: result.grant.expiresAt, ...notification });
      }

      if (payload.action === 'delete' || payload.action === 'delete-expired') {
        if (!isSuperAdmin) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        if (payload.action === 'delete' &&
            (!['grant', 'invitation'].includes(payload.recordType) ||
             typeof payload.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.id))) {
          return jsonResponse({ error: 'Invalid record.' }, 400);
        }
        const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
        const bulk = payload.action === 'delete-expired';
        const invalidRecords = payload.all !== true && (!Array.isArray(payload.records) || payload.records.length !== 1 ||
          payload.records.some(record => !record || !['grant', 'invitation'].includes(record.recordType) ||
            typeof record.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(record.id)));
        if (bulk && (!Number.isFinite(payload.asOf) || payload.asOf > now() ||
            invalidRecords || (payload.all === true && (typeof payload.snapshotId !== 'string' ||
              !/^[0-9a-f-]{36}$/i.test(payload.snapshotId))))) {
          return jsonResponse({ error: 'Refresh the records before deleting expired access.' }, 400);
        }
        let candidates;
        let protectedCount = 0;
        if (bulk && payload.all === true) {
          const indexStore = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
          const snapshot = await indexStore.get('snapshot', { type: 'json' });
          if (snapshot?.id !== payload.snapshotId || snapshot.version !== INDEX_VERSION || !Array.isArray(snapshot.rows)) {
            return jsonResponse({ error: 'The records changed. Refresh before deleting expired access.' }, 409);
          }
          const rows = indexRowsAt(snapshot.rows, payload.asOf, true);
          protectedCount = rows.filter(row => isExpired(row, payload.asOf) && !row.canBulkDelete).length;
          candidates = rows
            .filter(row => row.canBulkDelete).map(({ recordType, id }) => ({ recordType, id }));
          if (candidates.length > 1) {
            return jsonResponse({ error: 'Refresh the administration page to delete records safely one at a time.' }, 409);
          }
        } else {
          candidates = bulk
            ? [...new Map(payload.records.map(record => [`${record.recordType}:${record.id}`, record])).values()]
            : [{ recordType: payload.recordType, id: payload.id }];
        }
        let deleted = 0;
        const summary = {
          deleted: 0, skipped: protectedCount, failed: 0,
          reasons: { protected: protectedCount, changed: 0, unprocessed: 0, cleanup: 0, storage: 0 },
          details: []
        };
        let grants;
        try {
          await verifyConditionalWrites(invitationStore);
          await verifyConditionalWrites(grantStore);
          grants = bulk ? [] : await listStoreRecords(grantStore, 'grant:');
        } catch (error) {
          if (!bulk) throw error;
          console.error('Catalog guest deletion storage checks failed:', error);
          summary.skipped += candidates.length;
          summary.reasons.unprocessed = candidates.length;
          return jsonResponse({ ...summary, error: 'Storage checks failed; no records were deleted.' }, 503);
        }
        for (const [index, candidate] of candidates.entries()) {
          let release;
          try {
            const original = await (candidate.recordType === 'grant' ? grantStore : invitationStore)
              .get(`${candidate.recordType}:${candidate.id}`, { type: 'json' });
            const grantId = candidate.recordType === 'grant' ? candidate.id : original?.grantId;
            const email = normalizeEmail(candidate.recordType === 'grant' ? original?.email : original?.customerEmail);
            if (bulk && email) {
              release = await acquireGuestCustomerLock(email, { ...dependencies, boundedCustomerLock: true });
              if (!release) {
                summary.skipped++;
                summary.reasons.changed++;
                summary.details.push({ ...candidate, reason: 'Customer access is being updated or its lock requires recovery. Retry or use Recover Customer Lock.' });
                continue;
              }
              const latest = await (candidate.recordType === 'grant' ? grantStore : invitationStore)
                .get(`${candidate.recordType}:${candidate.id}`, { type: 'json' });
              if (latest && normalizeEmail(candidate.recordType === 'grant' ? latest.email : latest.customerEmail) !== email) {
                summary.skipped++;
                summary.reasons.changed++;
                summary.details.push({ ...candidate, reason: 'The customer associated with this record changed. Refresh and review it.' });
                continue;
              }
            }
            if (bulk) grants = await listStoreRecords(grantStore, 'grant:', 10);
            const skipInfo = {};
            if (await deleteGuestRecord(invitationStore, grantStore, grants, candidate.recordType, candidate.id, bulk, authorization.session.email, now, payload.asOf, false, true, undefined, skipInfo)) {
              if (!bulk) deleted++;
              try {
                if (grantId || (bulk && candidate.recordType === 'invitation')) {
                  await retryGuestArtifactCleanup(invitationStore, grantStore, candidate.recordType, candidate.id,
                    authorization.session.email, now, dependencies);
                }
              } catch (error) {
                throw Object.assign(new Error('Guest access was deleted but associated blobs could not be removed.', { cause: error }), { cleanupFailed: true });
              }
              if (bulk) summary.deleted++;
            } else if (bulk) {
              summary.skipped++;
              summary.reasons.changed++;
              summary.details.push({ ...candidate, reason: skipInfo.reason || 'The record changed and requires review.' });
            }
          } catch (error) {
            console.error('Catalog guest deletion failed:', error);
            const message = error.cleanupFailed || error.recordDeleted
              ? 'Access was invalidated, but invitation cleanup failed. Contact support.'
              : 'Deletion could not be confirmed. Refresh and review before retrying.';
            if (bulk) {
              summary.failed++;
              summary.reasons[error.cleanupFailed || error.recordDeleted ? 'cleanup' : 'storage']++;
              summary.details.push({ ...candidate, reason: error.cleanupFailed || error.recordDeleted
                ? 'Access was invalidated, but Blob cleanup is incomplete. Retry using Clean Up Duplicates.'
                : 'Deletion outcome could not be confirmed due to a storage error. Refresh and check Clean Up Duplicates.' });
              summary.reasons.unprocessed = candidates.length - index - 1;
              summary.skipped += summary.reasons.unprocessed;
              return jsonResponse({ ...summary, error: message }, 503);
            }
            if (error.recordDeleted) deleted++;
            return jsonResponse({ deleted, error: message }, 503);
          } finally {
            if (release) await release();
          }
        }
        return jsonResponse(bulk ? summary : { deleted });
      }

      if (payload.action === 'revoke' || payload.action === 'reset-devices') {
        if (typeof payload.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.grantId)) {
          return jsonResponse({ error: 'Invalid grant.' }, 400);
        }
        const grantStore = await getGrants();
        if (payload.action === 'reset-devices' && (payload.confirmed !== true ||
            typeof payload.operationId !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.operationId) ||
            typeof payload.sendLink !== 'boolean')) {
          return jsonResponse({ error: 'Explicit confirmation is required.' }, 400);
        }
        const result = await updateGuestGrant(grantStore, payload.grantId, async (grant) => {
          if (!ownsRecord(grant)) return { forbidden: true };
          if (payload.action === 'revoke') {
            if (sellerMode && (grant.status !== 'active' || !getActiveGrant(grant, now()))) return { inactive: true };
            if (grant.revokedAt) return { alreadyRevoked: true };
            return { grant: { ...grant, revokedAt: now(), revokedBy: authorization.session?.email || ADMIN_EMAIL } };
          }
          const audit = Array.isArray(grant.deviceResetAudit) ? grant.deviceResetAudit : [];
          const previous = audit.find(event => event.operationId === payload.operationId);
          if (previous) {
            if (previous.emailRequested !== payload.sendLink) return { conflict: true };
            return { duplicate: true, emailStatus: previous.emailStatus };
          }
          if ((sellerMode && grant.status !== 'active') || !getActiveGrant(grant, now())) return { inactive: true };
          const version = grant.deviceVersion || 0;
          if (!Number.isSafeInteger(version) || version < 0 || version >= Number.MAX_SAFE_INTEGER) {
            throw new Error('Invalid guest device version.');
          }
          return { grant: {
            ...grant,
            deviceVersion: version + 1,
            deviceResetAudit: [...audit, {
              action: 'invalidate-guest-sessions', administrator: authorization.session?.email || ADMIN_EMAIL,
              timestamp: now(), previousDeviceCount: null,
              operationId: payload.operationId, emailRequested: payload.sendLink,
              emailStatus: payload.sendLink ? 'pending' : 'not_requested'
            }]
          } };
        });
        if (result.missing || result.forbidden) return jsonResponse({ error: 'Access grant was not found.' }, 404);
        if (result.inactive) return jsonResponse({ error: 'Only active catalog access can be reset.' }, 409);
        if (result.conflict) return jsonResponse({ error: 'This reset operation does not match the previous request.' }, 409);
        if (payload.action === 'revoke') {
          const copyStatus = sellerMode && result.grant
            ? await sendCatalogManagementCopies(result.grant, 'revoked', actor, dependencies) : undefined;
          return jsonResponse({ revoked: true, ...(copyStatus ? { copyStatus } : {}) });
        }
        if (result.duplicate) return jsonResponse({ devicesReset: true, emailStatus: result.emailStatus });
        if (!payload.sendLink) {
          const copyStatus = sellerMode
            ? await sendCatalogManagementCopies(result.grant, 'reset', actor, dependencies) : undefined;
          return jsonResponse({ devicesReset: true, emailStatus: 'not_requested', ...(copyStatus ? { copyStatus } : {}) });
        }

        let emailStatus = 'failed';
        let link;
        try {
          const selected = result.grant;
          const current = await grantStore.get(`grant:${selected.id}`, { type: 'json' });
          const sameGrant = grant => getActiveGrant(grant, now()) && grant.id === selected.id &&
            normalizeEmail(grant.email) === selected.email && grant.invitationId === selected.invitationId &&
            grant.sharedBy === selected.sharedBy && grant.expiresAt === selected.expiresAt;
          if (!normalizeEmail(selected.email) || !sameGrant(current)) {
            throw new Error('The selected catalog access changed before email preparation.');
          }
          link = await createGuestVerification(selected, { ...dependencies, now });
          const latest = await grantStore.get(`grant:${selected.id}`, { type: 'json' });
          if (!sameGrant(latest)) {
            await removeGuestVerification(link, dependencies);
            throw new Error('The selected catalog access changed before email sending.');
          }
          emailStatus = 'unknown';
          const sendEmail = dependencies.sendRecoveryEmail || (message =>
            sendGuestEmailWithResult(message, `catalog-reset/${payload.operationId}`));
          const delivery = await sendVerificationEmail(selected.email, [link], { ...dependencies, sendEmail, recoveryAction: 'reset' });
          if (!delivery || !['accepted', 'failed', 'unknown'].includes(delivery.status)) {
            throw new Error('The catalog recovery email result is unavailable.');
          }
          emailStatus = delivery.status;
          if (emailStatus === 'failed') await removeGuestVerification(link, dependencies);
        } catch {
          console.error('Catalog reset recovery email could not be completed.');
        }
        try {
          const recorded = await updateGuestGrant(grantStore, payload.grantId, async (grant) => {
            const audit = Array.isArray(grant.deviceResetAudit) ? grant.deviceResetAudit : [];
            const index = audit.findIndex(event => event.operationId === payload.operationId);
            if (index < 0) return { missingAudit: true };
            const updated = [...audit];
            updated[index] = { ...updated[index], emailStatus, emailStatusAt: now() };
            return { grant: { ...grant, deviceResetAudit: updated } };
          });
          if (recorded.missing || recorded.missingAudit) throw new Error('Reset audit is unavailable.');
        } catch {
          console.error('Catalog reset email status could not be recorded.');
          emailStatus = 'unknown';
        }
        const copyStatus = await sendCatalogRecoveryCopies(result.grant.email, [result.grant], {
          action: 'reset', actor: authorization.session?.email, status: emailStatus
        }, dependencies);
        return jsonResponse({ devicesReset: true, emailStatus, ...(sellerMode ? { copyStatus } : {}) });
      }

      const invitationStore = await getInvitations();
      if (payload.action === 'reissue') {
        if (typeof payload.invitationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.invitationId)) {
          return jsonResponse({ error: 'Invalid invitation.' }, 400);
        }
        const key = `invitation:${payload.invitationId}`;
        const previousRecord = await invitationStore.getWithMetadata(key, { type: 'json' });
        const previous = previousRecord?.data;
        if (!ownsRecord(previous)) return jsonResponse({ error: 'Record was not found.' }, 404);
        if (!previous || previous.status !== 'pending' || previous.usedAt) {
          return jsonResponse({ error: 'This invitation cannot be reissued.' }, 409);
        }
        if (previous.id !== payload.invitationId || typeof previous.grantId !== 'string' ||
            !/^[0-9a-f-]{36}$/i.test(previous.grantId) || !normalizeEmail(previous.customerEmail)) {
          return jsonResponse({ error: 'This invitation has invalid access details. Contact support.' }, 409);
        }
        if (!previousRecord.etag) throw new Error('Guest invitation metadata is unavailable.');
        const duration = payload.duration === undefined ? previous.duration : payload.duration;
        if (!isGuestDuration(duration) || (duration === '24-hours' && previous.duration !== '24-hours')) {
          return jsonResponse({ error: 'Select a valid access duration.' }, 400);
        }
        const owner = normalizeEmail(previous.sharedBy);
        if (!owner) return jsonResponse({ error: 'The original salesperson is unavailable. Contact support.' }, 409);
        const customerEmail = normalizeEmail(previous.customerEmail);
        const grantStore = await getGrants();
        const [otherInvitations, grants] = await Promise.all([
          listStoreRecords(invitationStore, 'invitation:'),
          listStoreRecords(grantStore, 'grant:')
        ]);
        if (grants.some(grant => normalizeEmail(grant.email) === customerEmail && getActiveGrant(grant, now())) ||
            grants.some(grant => grant.id === previous.grantId) ||
            grants.some(grant => grant.status !== 'deleted' && grant.invitationId === previous.id) ||
            otherInvitations.some(invitation => invitation.id !== previous.id &&
              normalizeEmail(invitation.customerEmail) === customerEmail &&
              ['pending', 'activating'].includes(invitation.status) && isGuestInvitationCurrent(invitation, now()))) {
          return jsonResponse({ error: 'Another valid catalog invitation or permission already exists.' }, 409);
        }
        const created = createGuestInvitationRecord({
          customerEmail: previous.customerEmail,
          duration,
          sharedBy: owner,
          sharedByName: previous.sharedByName,
          now: now()
        });
        const discardReplacement = async () => {
          const replacement = await invitationStore.get(`invitation:${created.invitation.id}`, { type: 'json' });
          if (!replacement) return;
          if (replacement.grantId !== created.invitation.grantId ||
              (replacement.status !== 'deleted' && replacement.tokenHash !== created.tokenHash)) {
            throw new Error('Replacement invitation linkage changed; manual review is required.');
          }
          if (replacement.status !== 'deleted') {
            const removed = await deleteGuestRecord(invitationStore, grantStore, grants, 'invitation',
              replacement.id, false, authorization.session.email, now, now());
            if (!removed) throw new Error('Replacement invitation could not be invalidated.');
          }
          await retryGuestArtifactCleanup(invitationStore, grantStore, 'invitation', created.invitation.id,
            authorization.session.email, now, dependencies);
        };
        try {
          const saved = await invitationStore.setJSON(`invitation:${created.invitation.id}`, created.invitation, { onlyIfNew: true });
          if (!saved?.modified) throw new Error('Replacement invitation already exists.');
          const tokenSaved = await invitationStore.setJSON(`token:${created.tokenHash}`,
            { invitationId: created.invitation.id }, { onlyIfNew: true });
          if (!tokenSaved?.modified) throw new Error('Replacement invitation token already exists.');
        } catch (error) {
          await discardReplacement();
          throw error;
        }
        let sent;
        try {
          sent = await (dependencies.sendInvitation || sendCatalogInvitationEmail)(
            created.invitation, created.token, { ...dependencies, notificationAction: 'reissued' }
          );
        } catch (error) {
          console.error('Replacement invitation email outcome is unknown.', error);
          await discardReplacement();
          return jsonResponse({ error: 'The invitation email could not be confirmed. The previous invitation was not changed.' }, 502);
        }
        if (!sent) {
          await discardReplacement();
          return jsonResponse({ error: 'The invitation email could not be confirmed. The previous invitation was not changed by reissue.' }, 502);
        }
        const recipients = [...new Set([ADMIN_EMAIL, owner])].filter(to => to !== customerEmail);
        const copies = await Promise.all(recipients.map(async to => {
          try {
            return await (dependencies.sendNotification || sendCatalogShareNotification)(created.invitation, to, {
              ...dependencies, notificationAction: 'reissued', notificationActor: authorization.session?.email
            });
          } catch { return false; }
        }));
        if (!copies.every(Boolean)) console.error('One or more catalog reissue notifications could not be sent.');
        const replacement = await invitationStore.get(`invitation:${created.invitation.id}`, { type: 'json' });
        if (!replacement || replacement.status !== 'pending' || replacement.usedAt) {
          return jsonResponse({ error: 'The invitation was sent, but its access was changed. Refresh before retrying.' }, 409);
        }
        let removed;
        try {
          removed = await deleteGuestRecord(invitationStore, grantStore, grants, 'invitation', previous.id,
            false, authorization.session.email, now, now(), false, true, previousRecord.etag);
        } catch (error) {
          console.error('The replacement invitation was sent, but the previous invitation cleanup failed.', error);
          return jsonResponse({ invited: true, cleanupFailed: true });
        }
        if (!removed) {
          await discardReplacement();
          return jsonResponse({ error: 'The invitation was sent but cancelled because the previous record changed. Refresh before retrying.' }, 409);
        }
        try {
          await retryGuestArtifactCleanup(invitationStore, grantStore, 'invitation', previous.id,
            authorization.session.email, now, dependencies);
        } catch (error) {
          console.error('The replacement invitation was sent, but the previous invitation cleanup failed.', error);
          return jsonResponse({ invited: true, cleanupFailed: true });
        }
        return jsonResponse({ invited: true, ...(sellerMode ? { copyStatus: copies.every(Boolean) ? 'accepted' : 'failed' } : {}) });
      }

      return jsonResponse({ error: 'Invalid request.' }, 400);
    } finally {
      await tryInvalidateGuestAdminIndex(dependencies);
    }
  } catch {
    console.error('Catalog guest administration could not be completed.');
    return jsonResponse({ error: 'Catalog guest access could not be processed.' }, 503);
  } finally {
    if (releaseCustomerLock) await releaseCustomerLock();
  }
};

export default adaptNetlifyHandler(createCatalogGuestAdminHandler());

