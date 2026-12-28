import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { isSameOrigin } from '../shared/admin-auth.js';
import { tryInvalidateGuestAdminIndex } from '../shared/catalog-guest-admin-index.js';
import {
  GUEST_DURATIONS,
  GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS,
  acquireGuestCustomerLock,
  authorizeGuestDevice,
  createId,
  getActiveGrant,
  getGrantExpiresAt,
  getGrantStore,
  getGuestClaimStore,
  getInvitationStore,
  getVerificationStore,
  guestDeviceCookie,
  guestDeviceIdentity,
  hashToken,
  isGuestDuration,
  isGuestInvitationCurrent,
  jsonResponse,
  parseBody
} from '../shared/catalog-guest-access.js';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// Internal only: a verified email may redeem an existing invitation by its stored hash.
export const redeemGuestInvitationByHash = async (hash, event, dependencies, now, expectedEmail = null) => {
  const invitationStore = await (dependencies.getInvitationStore || getInvitationStore)();
  const pointer = await invitationStore.get(`token:${hash}`, { type: 'json' });
  if (!pointer?.invitationId) return jsonResponse({ error: 'This invitation is invalid or has already been used.' }, 401);

  const invitationKey = `invitation:${pointer.invitationId}`;
  let invitationRecord = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
  let invitation = invitationRecord?.data;
  if (
    !invitation ||
    invitation.tokenHash !== hash ||
    (expectedEmail && invitation.customerEmail !== expectedEmail) ||
    !isGuestDuration(invitation.duration)
  ) return jsonResponse({ error: 'This invitation is invalid or has expired.' }, 401);

  const grantStore = await (dependencies.getGrantStore || getGrantStore)();
  let grant = await grantStore.get(`grant:${invitation.grantId}`, { type: 'json' });
  const mayActivate = (invitation.status === 'pending' && !invitation.usedAt) ||
    (invitation.status === 'activating' && invitation.usedAt);
  let releaseLock;
  if (mayActivate) {
    for (let attempt = 0; attempt < 20 && !releaseLock; attempt++) {
      releaseLock = await acquireGuestCustomerLock(invitation.customerEmail, { ...dependencies, boundedCustomerLock: true });
      if (!releaseLock && attempt < 19) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!releaseLock) return jsonResponse({ error: 'Catalog access is being updated. Please try again.' }, 409);
  }
  try {
    if (mayActivate) {
      invitationRecord = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
      invitation = invitationRecord?.data;
      if (!invitation || invitation.tokenHash !== hash || (expectedEmail && invitation.customerEmail !== expectedEmail) || !isGuestDuration(invitation.duration)) {
        return jsonResponse({ error: 'This invitation is invalid or has expired.' }, 401);
      }
      grant = await grantStore.get(`grant:${invitation.grantId}`, { type: 'json' });
      await tryInvalidateGuestAdminIndex(dependencies);
    }
    if (invitation.status === 'pending' && !invitation.usedAt) {
      if (!isGuestInvitationCurrent(invitation, now())) {
        return jsonResponse({ error: 'This invitation is invalid or has expired.' }, 401);
      }

      const redeemedAt = now();
      const activating = {
        ...invitation, usedAt: redeemedAt, status: 'activating',
        expiresAt: getGrantExpiresAt(invitation.duration, redeemedAt)
      };
      if (activating.expiresAt === undefined) return jsonResponse({ error: 'Invalid access duration.' }, 400);
      const updated = await invitationStore.setJSON(invitationKey, activating, { onlyIfMatch: invitationRecord.etag });
      if (!updated.modified) {
        invitationRecord = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
        invitation = invitationRecord?.data;
      } else {
        invitation = activating;
        invitationRecord = await invitationStore.getWithMetadata(invitationKey, { type: 'json' });
      }
    }
    if (invitation?.status === 'activating' && invitation.usedAt) {
      const candidate = {
        id: invitation.grantId,
        invitationId: invitation.id,
        email: invitation.customerEmail,
        sharedBy: invitation.sharedBy,
        sharedByName: invitation.sharedByName || null,
        ...(invitation.customerName ? {customerName:invitation.customerName} : {}),
        ...(invitation.customerCompany ? {customerCompany:invitation.customerCompany} : {}),
        duration: invitation.duration,
        createdAt: invitation.usedAt,
        expiresAt: invitation.expiresAt,
        revokedAt: null,
        status: 'active',
        deviceHashes: []
      };
      await grantStore.setJSON(`grant:${candidate.id}`, candidate, { onlyIfNew: true });
      grant = await grantStore.get(`grant:${candidate.id}`, { type: 'json' });
      if (!getActiveGrant(grant, now())) return jsonResponse({ error: 'This catalog access has expired or been revoked.' }, 401);
      const finalized = await invitationStore.setJSON(invitationKey, { ...invitation, status: 'redeemed' }, { onlyIfMatch: invitationRecord.etag });
      if (!finalized.modified) {
        invitation = await invitationStore.get(invitationKey, { type: 'json' });
      } else invitation.status = 'redeemed';
    }
    if (invitation?.status === 'redeemed' && !grant) {
      grant = await grantStore.get(`grant:${invitation.grantId}`, { type: 'json' });
    }
    if (
      !invitation ||
      invitation.status !== 'redeemed' ||
      !invitation.usedAt ||
      !getActiveGrant(grant, now())
    ) {
      return jsonResponse({ error: 'This catalog access has expired or been revoked.' }, 401);
    }
  } finally {
    if (mayActivate) await tryInvalidateGuestAdminIndex(dependencies);
    if (releaseLock) await releaseLock();
  }

  const device = await (dependencies.authorizeDevice || authorizeGuestDevice)(grant.id, event, {
    ...dependencies, now, email: invitation.customerEmail
  });
  if (device.resetConflict) return jsonResponse({ error: 'Catalog sessions were invalidated. Please try again.' }, 409);
  if (device.expired || device.missing) return jsonResponse({ error: 'This catalog access has expired or been revoked.' }, 401);
  grant = device.grant;
  return jsonResponse({
    authenticated: true,
    resource: 'catalog-guest',
    duration: GUEST_DURATIONS[grant.duration],
    expiresAt: grant.expiresAt,
    sharedBy: grant.sharedBy || null,
    sharedByName: grant.sharedByName || null
  }, 200, [device.session.cookie, device.deviceCookie]);
};

const redeemVerification = async (token, event, dependencies, now, automatic = false) => {
  const hash = hashToken(token);
  const verificationStore = await (dependencies.getVerificationStore || getVerificationStore)();
  const pointer = await verificationStore.get(`token:${hash}`, { type: 'json' });
  if (!pointer?.grantId) return jsonResponse({ error: 'This verification link is invalid or has already been used.' }, 401);
  const record = await verificationStore.get(`verification:${pointer.grantId}:${hash}`, { type: 'json' });
  if (
    !record ||
    record.tokenHash !== hash ||
    record.grantId !== pointer.grantId
  ) return jsonResponse({ error: 'This verification link is invalid or has expired.' }, 401);

  const grantStore = await (dependencies.getGrantStore || getGrantStore)();
  const grant = await grantStore.get(`grant:${record.grantId}`, { type: 'json' });
  if (!getActiveGrant(grant, now()) || grant.email !== record.email) {
    return jsonResponse({ error: 'Catalog access is no longer active.' }, 401);
  }
  // The current grant, not the age or original duration of the link, controls
  // permanent access. Deleted/revoked grants and missing tokens never qualify.
  const permanent = grant.status === 'active' && grant.expiresAt === null;
  const reusable = permanent || record.expiresAt === null;
  if (!reusable) {
    if (automatic) return jsonResponse({ code: 'confirmation_required' }, 409);
    if (record.usedAt || !Number.isFinite(record.expiresAt) || record.expiresAt <= now()) {
      return jsonResponse({ error: 'This verification link is invalid or has expired.' }, 401);
    }
    const legacyClaims = await (dependencies.getClaimStore || getGuestClaimStore)();
    if (await legacyClaims.get(`claim:${hash}`)) {
      return jsonResponse({ error: 'This verification link has already been used.' }, 409);
    }
  }
  const device = await (dependencies.authorizeDevice || authorizeGuestDevice)(grant.id, event, {
    ...dependencies, now, email: record.email,
    ...(reusable ? { requireActiveStatus: true, ...(permanent ? { requirePermanent: true } : {}) } : { verification: { hash, expiresAt: record.expiresAt } })
  });
  if (device.resetConflict) return jsonResponse({ error: 'Catalog sessions were invalidated. Please try again.' }, 409);
  if (device.verificationUsed) return jsonResponse({ error: 'This verification link has already been used.' }, 409);
  if (device.expired || device.missing) return jsonResponse({ error: 'Catalog access is no longer active.' }, 401);
  const authorizedGrant = device.grant;
  return jsonResponse({
    authenticated: true,
    resource: 'catalog-guest',
    duration: GUEST_DURATIONS[authorizedGrant.duration],
    expiresAt: authorizedGrant.expiresAt,
    sharedBy: authorizedGrant.sharedBy || null,
    sharedByName: authorizedGrant.sharedByName || null
  }, 200, [device.session.cookie, device.deviceCookie]);
};

export const createCatalogGuestRedeemHandler = (dependencies = {}) => async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!(dependencies.isSameOrigin || isSameOrigin)(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);

  const payload = (dependencies.parseBody || parseBody)(event);
  if (!payload || !TOKEN_PATTERN.test(payload.token || '') || !['invite', 'verify'].includes(payload.purpose)) {
    return jsonResponse({ error: 'Invalid or expired link.' }, 400);
  }
  if (!guestDeviceIdentity(event)) {
    return jsonResponse({ error: 'Preparing this browser for catalog access.', code: 'device_setup_required' }, 428, [
      guestDeviceCookie(createId(), GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS)
    ]);
  }

  const now = dependencies.now || Date.now;
  try {
    if (payload.purpose === 'invite') return await redeemGuestInvitationByHash(hashToken(payload.token), event, dependencies, now);
    return await redeemVerification(payload.token, event, dependencies, now, payload.automatic === true);
  } catch {
    console.error('Catalog guest redemption could not be completed.');
    return jsonResponse({ error: 'Catalog access could not be verified. Please request a fresh link or contact Prime Line.' }, 503);
  }
};

export default adaptNetlifyHandler(createCatalogGuestRedeemHandler());
