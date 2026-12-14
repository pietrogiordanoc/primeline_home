import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import {
  ADMIN_EMAIL,
  isSameOrigin,
  requireAdminRequest
} from '../shared/admin-auth.js';
import {
  GUEST_DURATIONS,
  createId,
  createGuestInvitationRecord,
  escapeHtml,
  getEmployeeProfile,
  getEmployeeProfileStore,
  getGrantStore,
  getGrantExpiresAt,
  getInvitationStore,
  getActiveGrant,
  getPublicBaseUrl,
  isGuestDuration,
  jsonResponse,
  listStoreRecords,
  normalizeEmail,
  parseBody,
  sendCatalogInvitationEmail,
  sendGuestEmailWithResult,
  updateGuestGrant
} from '../shared/catalog-guest-access.js';
import { createGuestVerification, removeGuestVerification, sendVerificationEmail } from '../shared/catalog-guest-verification.js';
import { getGuestAdminIndexStore, invalidateGuestAdminIndex, loadGuestAdminIndex, tryInvalidateGuestAdminIndex } from '../shared/catalog-guest-admin-index.js';

const sendAdminAccessEmails = async (selected, kind, grantStore, dependencies, now) => {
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
    const message = {
      to: selected.email,
      subject: `Prime Line | ${heading}`,
      text: `${heading}.\n\n${expiration}.\n\nOpen your catalog: ${url}\n\nThis link can be used once and expires ${linkExpiration}.`,
      html: `<div style="background:#f7f6f2;padding:32px 18px;font-family:Arial,Helvetica,sans-serif;color:#17284d;"><div style="max-width:520px;margin:auto;background:#fff;padding:32px;text-align:center;"><div style="color:#c4933b;font-size:11px;letter-spacing:3px;">PRIME LINE CATALOG</div><h2 style="font-family:Georgia,serif;">${escapeHtml(heading)}</h2><p>${escapeHtml(expiration)}.</p><p><a href="${url}" style="display:inline-block;padding:14px 22px;background:#17284d;color:#fff;text-decoration:none;">Open your catalog</a></p><p style="color:#737984;font-size:13px;">This link can be used once and expires ${escapeHtml(linkExpiration)}.</p></div></div>`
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
  const description = kind === 'reactivated' ? 'reactivated' : kind === 'extended' ? 'extended' : 'link requested';
  const copyText = `Catalog access ${description} for ${selected.email}.\nCustomer email status: ${outcome}.\nExpiration: ${selected.expiresAt === null ? 'Permanent' : new Date(selected.expiresAt).toUTCString()}.\nThe private access link is not included in this copy.`;
  const results = await Promise.all(recipients.map(async (recipient, index) => {
    try {
      const delivery = await send({
        to: recipient,
        subject: `Prime Line | Catalog access ${description} for ${selected.email}`,
        text: copyText,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#17284d;"><p>${escapeHtml(copyText).replaceAll('\n', '<br>')}</p></div>`
      }, `catalog-access/${operationId}/copy-${index}`);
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
  Number.isFinite(record.expiresAt) && record.expiresAt <= now;

const isBulkDeletable = (record, now) =>
  isGuestDuration(record.duration) && record.duration !== 'permanent' &&
  isExpired(record, now);

const buildAdminRows = async (invitationStore, grantStore, now, isSuperAdmin) => {
  const invitations = await listStoreRecords(invitationStore, 'invitation:');
  const grants = await listStoreRecords(grantStore, 'grant:');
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
    const safeLink = (!invitation || (invitation.grantId === grant.id && invitation.usedAt &&
      invitation.duration !== 'permanent')) && grantCounts.get(grant.invitationId) === 1;
    const history = isSuperAdmin ? resetHistory(grant) : null;
    return [{
      id: grant.id,
      invitationId: grant.invitationId,
      customerEmail: grant.email,
      sharedBy: grant.sharedBy,
      createdAt: Number.isFinite(invitationsById.get(grant.invitationId)?.createdAt)
        ? invitationsById.get(grant.invitationId).createdAt : null,
      duration: grant.lastExtendedAt && grant.expiresAt !== null
        ? 'Extended' : GUEST_DURATIONS[grant.duration] || grant.duration,
      expiresAt: grant.expiresAt,
      status: getStatusForGrant(grant, now),
      canRevoke: getStatusForGrant(grant, now) === 'active',
      canReset: Boolean(isSuperAdmin && getStatusForGrant(grant, now) === 'active'),
      canExtend: Boolean(isSuperAdmin && !grant.revokedAt && grant.status !== 'revoked' &&
        Number.isFinite(grant.expiresAt)),
      ...(isSuperAdmin ? { resetCount: history?.length ?? null, resetHistory: history } : {}),
      canReissue: false,
      canDelete: isSuperAdmin,
      canBulkDelete: Boolean(isSuperAdmin && safeLink && isBulkDeletable(grant, now)),
      bulkSafe: Boolean(safeLink && isGuestDuration(grant.duration) && grant.duration !== 'permanent'),
      recordType: 'grant'
    }];
  });

  invitations
    .filter((invitation) => invitation.status !== 'deleted' && !linkedInvitationIds.has(invitation.id))
    .forEach((invitation) => {
      const safeInvitation = !invitation.usedAt &&
        ['pending', 'revoked', 'reissued'].includes(invitation.status) &&
        (!invitation.grantId || !grantIds.has(invitation.grantId));
      if (invitation.status === 'reissued') {
        rows.push({
          id: invitation.id,
          invitationId: invitation.id,
          customerEmail: invitation.customerEmail,
          sharedBy: invitation.sharedBy,
          createdAt: Number.isFinite(invitation.createdAt) ? invitation.createdAt : null,
          duration: GUEST_DURATIONS[invitation.duration] || invitation.duration,
          expiresAt: invitation.expiresAt,
          status: 'revoked',
          canRevoke: false,
          ...(isSuperAdmin ? { resetCount: null, resetHistory: null } : {}),
          canReissue: false,
          canDelete: isSuperAdmin,
          canBulkDelete: Boolean(isSuperAdmin && safeInvitation && isBulkDeletable(invitation, now)),
          bulkSafe: Boolean(safeInvitation && isGuestDuration(invitation.duration) && invitation.duration !== 'permanent'),
          recordType: 'invitation'
        });
        return;
      }
      const expired = invitation.status === 'revoked' ||
        invitation.usedAt ||
        invitation.expiresAt <= now;
      rows.push({
        id: invitation.id,
        invitationId: invitation.id,
        customerEmail: invitation.customerEmail,
        sharedBy: invitation.sharedBy,
        createdAt: Number.isFinite(invitation.createdAt) ? invitation.createdAt : null,
        duration: GUEST_DURATIONS[invitation.duration] || invitation.duration,
        expiresAt: invitation.expiresAt,
        status: invitation.status === 'revoked' ? 'revoked' : expired ? 'expired' : 'pending',
        canRevoke: false,
        ...(isSuperAdmin ? { resetCount: null, resetHistory: null } : {}),
        canReissue: Boolean(!invitation.usedAt && invitation.status !== 'revoked'),
        canDelete: isSuperAdmin,
        canBulkDelete: Boolean(isSuperAdmin && safeInvitation && isBulkDeletable(invitation, now)),
        bulkSafe: Boolean(safeInvitation && isGuestDuration(invitation.duration) && invitation.duration !== 'permanent'),
        recordType: 'invitation'
      });
    });

  return rows.sort((a, b) => {
    if (a.createdAt === null && b.createdAt !== null) return 1;
    if (b.createdAt === null && a.createdAt !== null) return -1;
    return (b.createdAt - a.createdAt) || String(a.id).localeCompare(String(b.id));
  });
};

const indexRowsAt = (rows, now, isSuperAdmin) => rows.map((row) => {
  const { bulkSafe, resetCount, ...entry } = row;
  if ((entry.status === 'active' || entry.status === 'pending') &&
      Number.isFinite(entry.expiresAt) && entry.expiresAt <= now) entry.status = 'expired';
  if (entry.recordType === 'grant') {
    entry.canRevoke = entry.status === 'active';
    entry.canReset = Boolean(isSuperAdmin && entry.status === 'active');
    entry.canExtend = Boolean(isSuperAdmin && entry.status !== 'revoked' && Number.isFinite(entry.expiresAt));
  }
  entry.canDelete = isSuperAdmin;
  entry.canBulkDelete = Boolean(isSuperAdmin && bulkSafe && Number.isFinite(entry.expiresAt) && entry.expiresAt <= now);
  if (isSuperAdmin) {
    entry.resetCount = resetCount ?? null;
    entry.canViewResetHistory = true;
  }
  return entry;
});

const queryAdminRows = (rows, query) => {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const order = new Map([['24 Hours', 1], ['7 Days', 2], ['1 Month', 3], ['3 Months', 4], ['Extended', 5], ['Permanent', 6]]);
  const search = (query.search || '').trim().toLowerCase();
  const status = query.status || '';
  const sharedBy = (query.sharedBy || '').trim().toLowerCase();
  const sort = query.sort || 'createdAt';
  const direction = query.direction || 'descending';
  const page = query.page === undefined ? 1 : Number(query.page);
  if (search.length > 254 || !['', 'active', 'expired', 'pending', 'revoked'].includes(status) ||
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
    bulkEligibleCount: rows.filter(row => row.canBulkDelete).length
  };
};

// Tombstones prevent an in-flight redemption from recreating a deleted grant.
const deletionMarker = (record, administrator, now) => ({
  id: record.id,
  ...(record.invitationId ? { invitationId: record.invitationId } : {}),
  status: 'deleted',
  expiresAt: 0,
  deletedAt: now,
  deletedBy: administrator,
  originalExpiresAt: record.expiresAt,
  ...(record.duration ? { duration: record.duration } : {}),
  ...(Number.isFinite(record.createdAt) ? { createdAt: record.createdAt } : {}),
  ...(record.revokedAt ? { revokedAt: record.revokedAt, revokedBy: record.revokedBy || null } : {}),
  ...(record.reissuedAt ? { reissuedAt: record.reissuedAt } : {}),
  ...(Array.isArray(record.deviceResetAudit) ? { deviceResetAudit: record.deviceResetAudit } : {})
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

const deleteIndividualInvitation = async (invitationStore, grantStore, grants, id, administrator, now) => {
  const key = `invitation:${id}`;
  const initial = await invitationStore.getWithMetadata(key, { type: 'json' });
  const invitation = initial?.data;
  if (!invitation || invitation.status === 'deleted') return false;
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

const deleteGuestRecord = async (invitationStore, grantStore, grants, type, id, bulk, administrator, now, cutoff) => {
  if (!bulk && type === 'invitation') {
    return deleteIndividualInvitation(invitationStore, grantStore, grants, id, administrator, now);
  }
  const store = type === 'grant' ? grantStore : invitationStore;
  const key = `${type}:${id}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await store.getWithMetadata(key, { type: 'json' });
    const record = current?.data;
    if (!record || record.status === 'deleted') return false;
    if (record.id !== id) {
      if (bulk) return false;
      throw new Error('Guest record identifier is invalid.');
    }
    if (!current.etag) throw new Error('Guest record metadata is unavailable.');
    if (bulk && !isBulkDeletable(record, Math.min(now(), cutoff))) return false;

    if (type === 'invitation') {
      if (record.usedAt || !['pending', 'revoked', 'reissued'].includes(record.status)) return false;
      if (record.grantId && await grantStore.get(`grant:${record.grantId}`, { type: 'json' })) return false;
    } else if (record.invitationId) {
      const invitation = await invitationStore.get(`invitation:${record.invitationId}`, { type: 'json' });
      if (invitation && (invitation.id !== record.invitationId || invitation.grantId !== record.id ||
          (bulk && (!invitation.usedAt || invitation.duration === 'permanent')))) {
        if (bulk) return false;
        throw new Error('Guest invitation linkage is invalid.');
      }
      if (grants.some(grant => grant.status !== 'deleted' &&
          grant.invitationId === record.invitationId && grant.id !== record.id)) {
        if (bulk) return false;
        throw new Error('Guest invitation has conflicting grants.');
      }
    }

    const changed = await store.setJSON(key, deletionMarker(record, administrator, now()), { onlyIfMatch: current.etag });
    if (!changed.modified) continue;

    try {
      if (type === 'grant' && record.invitationId) {
        const invitationKey = `invitation:${record.invitationId}`;
        for (let retry = 0; retry < 10; retry++) {
          const linked = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
          if (!linked) break;
          if (linked.data.status === 'deleted') return false;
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

export const createCatalogGuestAdminHandler = (dependencies = {}) => async (event) => {
  const method = event.httpMethod;
  if (method !== 'GET' && method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  let authorization;
  try {
    authorization = await (dependencies.authorizeAdmin || requireAdminRequest)(
      event,
      { stateChanging: method === 'POST' }
    );
  } catch {
    return jsonResponse({ error: 'Authorization is temporarily unavailable.' }, 503);
  }
  if (!authorization.ok) {
    return jsonResponse(
      { error: authorization.reason === 'csrf' ? 'Request could not be completed.' : 'Unauthorized.' },
      authorization.reason === 'csrf' ? 403 : 401
    );
  }

  const getInvitations = dependencies.getInvitationStore || getInvitationStore;
  const getGrants = dependencies.getGrantStore || getGrantStore;
  const now = dependencies.now || Date.now;
  try {
    if (method === 'GET') {
      const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
      const query = event.queryStringParameters || {};
      if (query.history !== undefined) {
        if (authorization.session?.email !== ADMIN_EMAIL) {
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
      const snapshot = await loadGuestAdminIndex(
        async time => (await buildAdminRows(invitationStore, grantStore, time, true))
          .map(({ resetHistory: _history, ...row }) => row),
        dependencies,
        query.refresh === '1'
      );
      const asOf = now();
      const rows = indexRowsAt(snapshot.rows, asOf, authorization.session?.email === ADMIN_EMAIL);
      const result = queryAdminRows(rows, query);
      if (!result) return jsonResponse({ error: 'Invalid catalog access query.' }, 400);
      const nextExpiration = rows.reduce((next, row) =>
        ['active', 'pending'].includes(row.status) && Number.isFinite(row.expiresAt) && row.expiresAt > asOf
          ? Math.min(next, row.expiresAt) : next, Infinity);
      const cacheForMs = Math.max(0, Math.min(60_000, snapshot.builtAt + 60_000 - asOf, nextExpiration - asOf));
      return jsonResponse({ ...result, asOf, cacheForMs, snapshotId: snapshot.id });
    }

    if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
    const payload = (dependencies.parseBody || parseBody)(event, 5 * 1024 * 1024);
    if (!payload || !['revoke', 'reissue', 'reset-devices', 'extend', 'resend-access', 'delete', 'delete-expired'].includes(payload.action)) {
      return jsonResponse({ error: 'Invalid request.' }, 400);
    }

    if (payload.action === 'resend-access') {
      if (authorization.session?.email !== ADMIN_EMAIL) return jsonResponse({ error: 'Super Admin access is required.' }, 403);
      if (typeof payload.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.grantId)) {
        return jsonResponse({ error: 'Invalid grant.' }, 400);
      }
      const grantStore = await getGrants();
      const grant = await grantStore.get(`grant:${payload.grantId}`, { type: 'json' });
      if (!grant || grant.id !== payload.grantId || !getActiveGrant(grant, now())) {
        return jsonResponse({ error: 'Only active catalog access can be sent.' }, 409);
      }
      return jsonResponse(await sendAdminAccessEmails(grant, 'resent', grantStore, dependencies, now));
    }

    await invalidateGuestAdminIndex(dependencies);
    try {
      if (payload.action === 'extend') {
        if (authorization.session?.email !== ADMIN_EMAIL) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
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
          if (grant.status === 'deleted' || grant.status === 'revoked' || grant.revokedAt) return { inactive: true };
          if (grant.expiresAt === null) return { permanent: true };
          if (!Number.isFinite(grant.expiresAt)) return { invalid: true };
          const currentTime = now();
          const base = Math.max(grant.expiresAt, currentTime);
          const expiresAt = payload.duration === 'custom' ? customExpiration : getGrantExpiresAt(payload.duration, base);
          if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= base ||
              !Number.isFinite(new Date(expiresAt).getTime()))) return { invalid: true };
          return { reactivated: grant.expiresAt <= currentTime, grant: {
            ...grant,
            expiresAt,
            lastExtendedAt: now(),
            lastExtendedBy: authorization.session.email,
            ...(expiresAt === null ? { duration: 'permanent' } : {})
          } };
        });
        if (result.missing) return jsonResponse({ error: 'Access grant was not found.' }, 404);
        if (result.inactive) return jsonResponse({ error: 'Revoked or deleted access cannot be extended.' }, 409);
        if (result.permanent) return jsonResponse({ error: 'This access is already permanent.' }, 409);
        if (result.invalid) return jsonResponse({ error: 'The expiration must be later than the current access.' }, 400);
        let notification = { emailStatus: 'not_requested', copyStatus: 'not_requested' };
        if (payload.notifyCustomer) {
          try {
            notification = await sendAdminAccessEmails(result.grant, result.reactivated ? 'reactivated' : 'extended', grantStore, dependencies, now);
          } catch (error) {
            console.error('Catalog access was extended, but its email outcome is unknown.', error);
            notification = { emailStatus: 'unknown', copyStatus: 'unknown' };
          }
        }
        return jsonResponse({ extended: true, expiresAt: result.grant.expiresAt, ...notification });
      }

      if (payload.action === 'delete' || payload.action === 'delete-expired') {
        if (authorization.session?.email !== ADMIN_EMAIL) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        if (payload.action === 'delete' &&
            (!['grant', 'invitation'].includes(payload.recordType) ||
             typeof payload.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.id))) {
          return jsonResponse({ error: 'Invalid record.' }, 400);
        }
        const [invitationStore, grantStore] = await Promise.all([getInvitations(), getGrants()]);
        const bulk = payload.action === 'delete-expired';
        const invalidRecords = payload.all !== true && (!Array.isArray(payload.records) ||
          payload.records.some(record => !record || !['grant', 'invitation'].includes(record.recordType) ||
            typeof record.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(record.id)));
        if (bulk && (!Number.isFinite(payload.asOf) || payload.asOf > now() ||
            invalidRecords || (payload.all === true && (typeof payload.snapshotId !== 'string' ||
              !/^[0-9a-f-]{36}$/i.test(payload.snapshotId))))) {
          return jsonResponse({ error: 'Refresh the records before deleting expired access.' }, 400);
        }
        let candidates;
        if (bulk && payload.all === true) {
          const indexStore = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
          const snapshot = await indexStore.get('snapshot', { type: 'json' });
          if (snapshot?.id !== payload.snapshotId || !Array.isArray(snapshot.rows)) {
            return jsonResponse({ error: 'The records changed. Refresh before deleting expired access.' }, 409);
          }
          candidates = indexRowsAt(snapshot.rows, payload.asOf, true)
            .filter(row => row.canBulkDelete).map(({ recordType, id }) => ({ recordType, id }));
        } else {
          candidates = bulk
            ? [...new Map(payload.records.map(record => [`${record.recordType}:${record.id}`, record])).values()]
            : [{ recordType: payload.recordType, id: payload.id }];
        }
        await verifyConditionalWrites(invitationStore);
        await verifyConditionalWrites(grantStore);
        const grants = await listStoreRecords(grantStore, 'grant:');
        let deleted = 0;
        for (const candidate of candidates) {
          try {
            if (await deleteGuestRecord(invitationStore, grantStore, grants, candidate.recordType, candidate.id, bulk, authorization.session.email, now, payload.asOf)) deleted++;
          } catch (error) {
            if (error.recordDeleted) deleted++;
            console.error('Catalog guest deletion failed:', error);
            const message = error.recordDeleted
              ? 'Access was invalidated, but invitation cleanup failed. Contact support.'
              : 'Some records could not be deleted. Refresh and try again.';
            return jsonResponse({ deleted, error: message }, 503);
          }
        }
        return jsonResponse({ deleted });
      }

      if (payload.action === 'revoke' || payload.action === 'reset-devices') {
        if (typeof payload.grantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.grantId)) {
          return jsonResponse({ error: 'Invalid grant.' }, 400);
        }
        const grantStore = await getGrants();
        if (payload.action === 'reset-devices' && authorization.session?.email !== ADMIN_EMAIL) {
          return jsonResponse({ error: 'Super Admin access is required.' }, 403);
        }
        if (payload.action === 'reset-devices' && (payload.confirmed !== true ||
            typeof payload.operationId !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.operationId) ||
            typeof payload.sendLink !== 'boolean')) {
          return jsonResponse({ error: 'Explicit confirmation is required.' }, 400);
        }
        const result = await updateGuestGrant(grantStore, payload.grantId, async (grant) => {
          if (payload.action === 'revoke') {
            if (grant.revokedAt) return { alreadyRevoked: true };
            return { grant: { ...grant, revokedAt: now(), revokedBy: authorization.session?.email || ADMIN_EMAIL } };
          }
          const audit = Array.isArray(grant.deviceResetAudit) ? grant.deviceResetAudit : [];
          const previous = audit.find(event => event.operationId === payload.operationId);
          if (previous) {
            if (previous.emailRequested !== payload.sendLink) return { conflict: true };
            return { duplicate: true, emailStatus: previous.emailStatus };
          }
          if (!getActiveGrant(grant, now())) return { inactive: true };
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
        if (result.missing) return jsonResponse({ error: 'Access grant was not found.' }, 404);
        if (result.inactive) return jsonResponse({ error: 'Only active catalog access can be reset.' }, 409);
        if (result.conflict) return jsonResponse({ error: 'This reset operation does not match the previous request.' }, 409);
        if (payload.action === 'revoke') return jsonResponse({ revoked: true });
        if (result.duplicate) return jsonResponse({ devicesReset: true, emailStatus: result.emailStatus });
        if (!payload.sendLink) return jsonResponse({ devicesReset: true, emailStatus: 'not_requested' });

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
          const delivery = await sendVerificationEmail(selected.email, [link], { ...dependencies, sendEmail });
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
        return jsonResponse({ devicesReset: true, emailStatus });
      }

      const invitationStore = await getInvitations();
      if (payload.action === 'reissue') {
        if (typeof payload.invitationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.invitationId)) {
          return jsonResponse({ error: 'Invalid invitation.' }, 400);
        }
        const key = `invitation:${payload.invitationId}`;
        const previousRecord = await invitationStore.getWithMetadata(key, { type: 'json' });
        const previous = previousRecord?.data;
        if (!previous || ['reissued', 'deleted'].includes(previous.status) || previous.usedAt) {
          return jsonResponse({ error: 'This invitation cannot be reissued.' }, 409);
        }
        if (!previousRecord.etag) throw new Error('Guest invitation metadata is unavailable.');
        const reissuerEmail = authorization.session?.email || ADMIN_EMAIL;
        const reissuerProfile = await getEmployeeProfile(
          reissuerEmail,
          dependencies.getEmployeeProfileStore || getEmployeeProfileStore
        );
        previous.status = 'reissued';
        previous.reissuedAt = now();
        const changed = await invitationStore.setJSON(key, previous, { onlyIfMatch: previousRecord.etag });
        if (!changed.modified) return jsonResponse({ error: 'This invitation was changed. Please refresh and try again.' }, 409);
        if (previous.tokenHash) await invitationStore.delete(`token:${previous.tokenHash}`);

        const created = createGuestInvitationRecord({
          customerEmail: previous.customerEmail,
          duration: previous.duration,
          sharedBy: reissuerProfile.email || reissuerEmail,
          sharedByName: reissuerProfile.fullName,
          now: now()
        });
        created.invitation.tokenHash = created.tokenHash;
        await invitationStore.setJSON(`invitation:${created.invitation.id}`, created.invitation);
        await invitationStore.setJSON(`token:${created.tokenHash}`, { invitationId: created.invitation.id });
        if (!(await (dependencies.sendInvitation || sendCatalogInvitationEmail)(
          created.invitation,
          created.token,
          dependencies
        ))) {
          await invitationStore.delete(`token:${created.tokenHash}`);
          await invitationStore.delete(`invitation:${created.invitation.id}`);
          previous.status = 'pending';
          previous.tokenHash = null;
          previous.expiresAt = now();
          if (!changed.etag) {
            console.error('Catalog invitation metadata was unavailable after failed reissue.');
          } else {
            const restored = await invitationStore.setJSON(key, previous, { onlyIfMatch: changed.etag });
            if (!restored.modified) console.error('Catalog invitation changed before failed reissue could be restored.');
          }
          return jsonResponse({ error: 'The invitation email could not be sent.' }, 502);
        }
        return jsonResponse({ invited: true });
      }

      return jsonResponse({ error: 'Invalid request.' }, 400);
    } finally {
      await tryInvalidateGuestAdminIndex(dependencies);
    }
  } catch {
    console.error('Catalog guest administration could not be completed.');
    return jsonResponse({ error: 'Catalog guest access could not be processed.' }, 503);
  }
};

export default adaptNetlifyHandler(createCatalogGuestAdminHandler());
