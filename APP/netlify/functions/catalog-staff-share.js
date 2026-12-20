import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { ADMIN_EMAIL, isSameOrigin } from '../shared/admin-auth.js';
import { tryInvalidateGuestAdminIndex } from '../shared/catalog-guest-admin-index.js';
import { sendAdminAccessEmails } from './catalog-guest-admin.js';
import {
  GUEST_DURATIONS,
  checkGuestRateLimit,
  acquireGuestCustomerLock,
  completeGuestArtifactCleanup,
  createGuestInvitationRecord,
  getEmployeeProfile,
  getEmployeeCatalogSession,
  getEmployeeProfileStore,
  getInvitationStore,
  getGrantStore,
  getActiveGrant,
  getGrantExpiresAt,
  hashEmail,
  isGuestDuration,
  jsonResponse,
  listStoreRecords,
  normalizeEmail,
  normalizeStaffFullName,
  parseBody,
  removeDeletedGuestArtifacts,
  saveEmployeeProfile,
  sendCatalogInvitationEmail,
  sendCatalogShareNotification,
  updateGuestGrant
} from '../shared/catalog-guest-access.js';

const retirePendingInvitation = async (invitationStore, grantStore, invitation, now, dependencies) => {
  const key = `invitation:${invitation.id}`;
  const current = await invitationStore.getWithMetadata(key, { type: 'json' });
  if (!current || current.data?.status === 'deleted') return;
  if (!current.etag || current.data.status !== 'pending' || current.data.usedAt ||
      Number.isFinite(current.data.awaitingResponseAt) ||
      current.data.grantId !== invitation.grantId) {
    throw new Error('Pending invitation changed during cleanup.');
  }
  const marker = {
    id: current.data.grantId, invitationId: invitation.id,
    status: 'deleted', expiresAt: 0, deletedAt: now(), cleanupPending: true
  };
  const reserved = await grantStore.setJSON(`grant:${current.data.grantId}`, marker, { onlyIfNew: true });
  if (!reserved.modified) throw new Error('Pending invitation already has a grant.');
  const removed = await invitationStore.setJSON(key, {
    id: invitation.id, grantId: current.data.grantId, status: 'deleted', expiresAt: 0, deletedAt: now(),
    tokenHash: current.data.tokenHash, cleanupPending: true
  }, { onlyIfMatch: current.etag });
  if (!removed.modified) throw new Error('Pending invitation changed during cleanup.');
  await removeDeletedGuestArtifacts(current.data, current.data.grantId, dependencies);
  await completeGuestArtifactCleanup(invitation.id, current.data.grantId, dependencies);
};

const retirePendingInvitations = async (invitations, invitationStore, grantStore, now, dependencies) => {
  let failed = false;
  for (const invitation of invitations) {
    if (invitation.status !== 'pending' || invitation.usedAt || Number.isFinite(invitation.awaitingResponseAt)) continue;
    try {
      await retirePendingInvitation(invitationStore, grantStore, invitation, now, dependencies);
    } catch (error) {
      failed = true;
      console.error('Obsolete catalog invitation could not be removed.', error);
    }
  }
  return failed;
};

export const createCatalogStaffShareHandler = (dependencies = {}) => async (event) => {
  const method = event.httpMethod;
  if (method !== 'GET' && method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (method === 'POST' && !(dependencies.isSameOrigin || isSameOrigin)(event)) {
    return jsonResponse({ error: 'Request could not be completed.' }, 403);
  }

  const now = dependencies.now || Date.now;
  try {
    const employee = await (dependencies.getEmployeeSession || getEmployeeCatalogSession)(
      event,
      dependencies.getEmployeeStore,
      now()
    );
    if (!employee) return jsonResponse({ error: 'Authorized employee catalog access is required.' }, 401);

    if (method === 'GET') {
      const profile = await (dependencies.getEmployeeProfile || getEmployeeProfile)(
        employee.email,
        dependencies.getEmployeeProfileStore || getEmployeeProfileStore
      );
      return jsonResponse(profile);
    }

    const payload = (dependencies.parseBody || parseBody)(event);
    const customerEmail = (dependencies.normalizeEmail || normalizeEmail)(payload?.customerEmail);
    const staffFullName = normalizeStaffFullName(payload?.staffFullName);
    if (
      !payload ||
      Object.hasOwn(payload, 'email') ||
      !staffFullName ||
      !customerEmail ||
      !isGuestDuration(payload.duration)
    ) {
      return jsonResponse({ error: 'Enter your name, a valid customer email, and access duration.' }, 400);
    }
    const profile = await (dependencies.saveEmployeeProfile || saveEmployeeProfile)(
      employee.email,
      staffFullName,
      {
        getProfileStore: dependencies.getEmployeeProfileStore || getEmployeeProfileStore,
        now
      }
    );

    const allowed = await (dependencies.rateLimit || checkGuestRateLimit)(
      hashEmail(profile.email),
      20,
      60 * 60 * 1000,
      now
    );
    if (!allowed) return jsonResponse({ error: 'Invitation limit reached. Try again later.' }, 429);

    const store = await (dependencies.getInvitationStore || getInvitationStore)();
    const releaseLock = await acquireGuestCustomerLock(customerEmail, { ...dependencies, boundedCustomerLock: true });
    if (!releaseLock) {
      return jsonResponse({ error: 'This customer is being shared by another employee. Please try again.' }, 409);
    }

    let indexChanged = false;
    try {
      const grantStore = await (dependencies.getGrantStore || getGrantStore)();
      const [invitations, grants] = await Promise.all([
        listStoreRecords(store, 'invitation:'),
        listStoreRecords(grantStore, 'grant:')
      ]);
      const records = [
        ...grants.filter(item => item.status !== 'deleted' && normalizeEmail(item.email) === customerEmail),
        ...invitations.filter(item => item.status !== 'deleted' && normalizeEmail(item.customerEmail) === customerEmail)
      ];
      const other = records.find(item => {
        const owner = normalizeEmail(item.sharedBy);
        return !owner || owner !== normalizeEmail(profile.email);
      });
      if (other) {
        const owner = normalizeEmail(other.sharedBy);
        return jsonResponse({
          error: owner
            ? `This customer has already been invited by ${owner}. Please contact IT or the Webmaster at ${ADMIN_EMAIL} for assistance.`
            : `This customer has already been invited, but the salesperson is unavailable. Please contact IT or the Webmaster at ${ADMIN_EMAIL} for assistance.`
        }, 409);
      }

      await tryInvalidateGuestAdminIndex(dependencies);
      indexChanged = true;
      const customerGrants = grants.filter(item => normalizeEmail(item.email) === customerEmail);
      if (records.some(item => item.status === 'activating') ||
          customerGrants.some(item => item.status === 'pending')) {
        return jsonResponse({ error: 'This customer has an invitation being activated. Please contact the Super Admin.' }, 409);
      }
      if (records.some(item => item.status === 'revoked' || item.revokedAt) ||
          [...invitations, ...grants].some(item => item.status === 'deleted' &&
            (item.revokedAt || item.wasRevoked) && item.customerHash === hashEmail(customerEmail))) {
        return jsonResponse({ error: 'This customer has revoked access. Please contact the Super Admin.' }, 409);
      }
      const previousPending = invitations.filter(item =>
        normalizeEmail(item.customerEmail) === customerEmail && item.status === 'pending' && !item.usedAt);
      if (previousPending.some(item => !isGuestDuration(item.duration))) {
        return jsonResponse({ error: 'The existing invitation has an invalid duration. Please contact the Super Admin.' }, 409);
      }
      let duration = payload.duration;
      for (const pending of previousPending) {
        if (!Number.isFinite(pending.expiresAt) || pending.expiresAt <= now()) continue;
        const current = getGrantExpiresAt(duration, now());
        const previous = getGrantExpiresAt(pending.duration, now());
        if (previous === null || (current !== null && previous > current)) duration = pending.duration;
      }
      const active = customerGrants.filter(item =>
        !['pending', 'activating'].includes(item.status) && getActiveGrant(item, now()))
        .sort((a, b) => a.expiresAt === null ? (b.expiresAt === null ? 0 : -1) :
          b.expiresAt === null ? 1 : b.expiresAt - a.expiresAt);
      if (active.length) {
        const selected = await updateGuestGrant(grantStore, active[0].id, async grant => {
          if (['pending', 'activating'].includes(grant.status) || !getActiveGrant(grant, now()) ||
              normalizeEmail(grant.email) !== customerEmail) return { inactive: true };
          const requested = getGrantExpiresAt(duration, now());
          const expiresAt = grant.expiresAt === null || requested === null ? null : Math.max(grant.expiresAt, requested);
          if (expiresAt === grant.expiresAt) return { unchanged: true, selected: grant };
          return { grant: {
            ...grant, expiresAt, lastExtendedAt: now(), lastExtendedBy: profile.email,
            ...(expiresAt === null ? { duration: 'permanent' } : {})
          } };
        });
        const grant = selected.grant || selected.selected;
        if (!grant || selected.inactive) {
          return jsonResponse({ error: 'Catalog access changed. Please refresh and try again.' }, 409);
        }
        const notification = await sendAdminAccessEmails(grant, selected.unchanged ? 'resent' : 'extended', grantStore, dependencies, now, profile.email);
        const cleanupFailed = notification.emailStatus === 'accepted' && await retirePendingInvitations(
          invitations.filter(item => normalizeEmail(item.customerEmail) === customerEmail), store, grantStore, now, dependencies
        );
        return jsonResponse({
          invited: notification.emailStatus === 'accepted', existingAccess: true,
          expiresAt: grant.expiresAt, cleanupFailed, ...notification
        });
      }
      if (customerGrants.some(grant => Number.isFinite(grant.expiresAt) && grant.expiresAt <= now() &&
          !['deleted', 'revoked', 'pending', 'activating'].includes(grant.status))) {
        return jsonResponse({ error: 'This customer has expired access. Please contact the Super Admin to reactivate it.' }, 409);
      }
      const created = (dependencies.createInvitation || createGuestInvitationRecord)({
        customerEmail,
        duration,
        sharedBy: profile.email,
        sharedByName: profile.fullName,
        now: now()
      });
      await store.setJSON(`invitation:${created.invitation.id}`, created.invitation);
      await store.setJSON(`token:${created.tokenHash}`, { invitationId: created.invitation.id });
      const sent = await (dependencies.sendInvitation || sendCatalogInvitationEmail)(
        created.invitation,
        created.token,
        dependencies
      );
      if (!sent) {
        await store.delete(`token:${created.tokenHash}`);
        await store.delete(`invitation:${created.invitation.id}`);
        return jsonResponse({ error: 'The invitation email could not be sent.' }, 502);
      }

      const cleanupFailed = await retirePendingInvitations(
        invitations.filter(item => normalizeEmail(item.customerEmail) === customerEmail), store, grantStore, now, dependencies
      );
      const notificationRecipients = [...new Set([profile.email.toLowerCase(), ADMIN_EMAIL.toLowerCase()])].filter(to => to !== customerEmail);
      const notificationResults = await Promise.all(notificationRecipients.map(async (recipient) => {
        try {
          return await (dependencies.sendNotification || ((invitation, to) =>
            sendCatalogShareNotification(invitation, to, dependencies)))(created.invitation, recipient);
        } catch {
          return false;
        }
      }));
      const notificationsSent = notificationResults.every(Boolean);
      if (!notificationsSent) console.error('One or more catalog sharing notifications could not be sent.');
      return jsonResponse({
        invited: true,
        notificationsSent,
        ...(duration !== payload.duration ? { durationLabel: GUEST_DURATIONS[duration] } : {}),
        ...(cleanupFailed ? { cleanupFailed: true } : {})
      });
    } finally {
      if (indexChanged) await tryInvalidateGuestAdminIndex(dependencies);
      await releaseLock();
    }
  } catch (error) {
    console.error('The catalog invitation could not be processed.', error);
    return jsonResponse({ error: 'The catalog invitation could not be sent.' }, 503);
  }
};

export default adaptNetlifyHandler(createCatalogStaffShareHandler());
