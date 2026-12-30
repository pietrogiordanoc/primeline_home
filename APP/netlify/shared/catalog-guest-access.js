import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ADMIN_EMAIL, hashValue } from './admin-auth.js';
import { issueSellerMagicToken } from './catalog-seller-link.js';
import { verifyTransferredStaffSession } from './catalog-web-staff.js';

export const GUEST_INVITATION_STORE = 'prime-line-guest-invitations';
export const GUEST_GRANT_STORE = 'prime-line-guest-grants';
export const GUEST_SESSION_STORE = 'prime-line-guest-sessions';
export const GUEST_VERIFICATION_STORE = 'prime-line-guest-verifications';
export const GUEST_CLAIM_STORE = 'prime-line-guest-claims';
export const GUEST_SESSION_COOKIE = '__Host-pl-guest-catalog-session';
export const GUEST_DEVICE_COOKIE = '__Host-pl-guest-catalog-device';
export const GUEST_INVITATION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const GUEST_VERIFICATION_LIFETIME_MS = 15 * 60 * 1000;
export const GUEST_SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
export const GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
export const CATALOG_PUBLIC_URL = 'https://fcdrjlzqrbvnbsehkqgm.supabase.co/storage/v1/object/public/PDF%20Catalog/catalogpdf.pdf';
export const GUEST_DURATIONS = Object.freeze({
  '24-hours': '24 Hours',
  '7-days': '7 Days',
  '1-month': '1 Month',
  '3-months': '3 Months',
  '6-months': '6 Months',
  permanent: 'Permanent'
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_EMAIL_PATTERN = /^[^\s@]+@primelinedist\.com$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const jsonResponse = (body, statusCode = 200, cookies = []) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  },
  ...(cookies.length ? { multiValueHeaders: { 'Set-Cookie': cookies } } : {}),
  body: JSON.stringify(body)
});

export const parseBody = (event, maxBytes = 8192) => {
  const body = typeof event.body === 'string' ? event.body : '';
  const bytes = event.isBase64Encoded ? Buffer.from(body, 'base64') : Buffer.from(body, 'utf8');
  if (bytes.byteLength > maxBytes) return null;
  try {
    const parsed = JSON.parse(bytes.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const normalizeEmail = (value) => {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : '';
};

export const isGuestDuration = (value) => Object.hasOwn(GUEST_DURATIONS, value);

// A still-pending permanent invitation has no deadline, including legacy records.
export const guestInvitationExpiresAt = invitation =>
  invitation.status === 'pending' && !invitation.usedAt && invitation.duration === 'permanent'
    ? null : invitation.expiresAt;

export const isGuestInvitationCurrent = (invitation, now) => {
  const expiry = guestInvitationExpiresAt(invitation);
  return expiry === null || (Number.isFinite(expiry) && expiry > now);
};

export const getGrantExpiresAt = (duration, startTime) => {
  if (duration === 'permanent') return null;
  if (duration === '24-hours') return startTime + 24 * 60 * 60 * 1000;
  if (duration === '7-days') return startTime + 7 * 24 * 60 * 60 * 1000;
  if (duration !== '1-month' && duration !== '3-months' && duration !== '6-months') return undefined;

  const months = duration === '1-month' ? 1 : duration === '3-months' ? 3 : 6;
  const date = new Date(startTime);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
};

export const createOpaqueToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
export const createId = () => randomUUID();

export const getStore = async (name) => {
  const { getStore: getNetlifyStore } = await import('@netlify/blobs');
  return getNetlifyStore({ name, consistency: 'strong' });
};

export const getInvitationStore = () => getStore(GUEST_INVITATION_STORE);
export const getGrantStore = () => getStore(GUEST_GRANT_STORE);
export const getGuestSessionStore = () => getStore(GUEST_SESSION_STORE);
export const getVerificationStore = () => getStore(GUEST_VERIFICATION_STORE);
export const getGuestClaimStore = () => getStore(GUEST_CLAIM_STORE);

export const readCookie = (event, name) => {
  const header = event.headers?.cookie || event.headers?.Cookie || '';
  const value = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return value ? value.slice(name.length + 1) : '';
};

export const guestSessionCookie = (sessionId, maxAge) =>
  `${GUEST_SESSION_COOKIE}=${sessionId}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;

export const guestDeviceCookie = (deviceId, maxAge) =>
  `${GUEST_DEVICE_COOKIE}=${deviceId}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;

export const clearGuestSessionCookie = () =>
  `${GUEST_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`;

export const claimGuestToken = async (claimKey, getClaimStore = getGuestClaimStore) => {
  if (!/^[0-9a-f]{64}$/.test(claimKey)) return false;
  const store = await getClaimStore();
  const key = `claim:${claimKey}`;
  if (await store.get(key)) return false;
  await store.setJSON(key, { claimedAt: Date.now() });
  return true;
};

export const hashEmail = (email) => hashValue(email);
export const hashDeviceId = (deviceId) => createHash('sha256').update(deviceId).digest('hex');

const CUSTOMER_LOCK_RECOVERY_WAIT_MS = 10 * 60 * 1000;

export const acquireGuestCustomerLock = async (email, dependencies = {}) => {
  const normalized = normalizeEmail(email);
  if (!normalized) throw new Error('A valid customer email is required for catalog coordination.');
  const store = await (dependencies.getInvitationStore || getInvitationStore)();
  const key = `customer-share-lock:${hashEmail(normalized)}`;
  const owner = createId();
  const bounded = dependencies.boundedCustomerLock === true &&
    (dependencies.hasBoundedFunctionRuntime || (() => Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)))();
  const lock = { owner, createdAt: (dependencies.now || Date.now)(), bounded };
  let result = await store.setJSON(key, lock, { onlyIfNew: true });
  if (!result?.modified) {
    const current = await store.getWithMetadata(key, { type: 'json' });
    if (current?.data?.state !== 'released' || !current.etag) return null;
    result = await store.setJSON(key, lock, { onlyIfMatch: current.etag });
    if (!result?.modified) return null;
  }
  return async () => {
    try {
      const current = await store.getWithMetadata(key, { type: 'json' });
      if (current?.data?.owner !== owner || !current.etag) throw new Error('Catalog customer lock ownership changed.');
      const released = await store.setJSON(key, { state: 'released' }, { onlyIfMatch: current.etag });
      if (!released?.modified) throw new Error('Catalog customer lock release conflicted.');
    } catch (error) {
      console.error('Catalog customer lock could not be released; administrator recovery is required.', error);
    }
  };
};

export const recoverGuestCustomerLock = async (email, dependencies = {}) => {
  const normalized = normalizeEmail(email);
  if (!normalized) return { error: 'Enter a valid customer email.', status: 400 };
  if (!(dependencies.hasBoundedFunctionRuntime || (() => Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)))()) {
    return { error: 'Lock recovery is available only in the bounded production function runtime.', status: 503 };
  }
  const store = await (dependencies.getInvitationStore || getInvitationStore)();
  const key = `customer-share-lock:${hashEmail(normalized)}`;
  const current = await store.getWithMetadata(key, { type: 'json' });
  if (!current || current.data?.state === 'released') return { recovered: false };
  if (!current.etag || current.data?.bounded !== true || typeof current.data?.owner !== 'string' ||
      !Number.isFinite(current.data?.createdAt) ||
      (dependencies.now || Date.now)() - current.data.createdAt < CUSTOMER_LOCK_RECOVERY_WAIT_MS) {
    return { error: 'The lock is too recent or cannot be verified. Try again later or contact support.', status: 409 };
  }
  const released = await store.setJSON(key, { state: 'released' }, { onlyIfMatch: current.etag });
  if (!released?.modified) return { error: 'The lock changed. Try again.', status: 409 };
  return { recovered: true };
};

export const normalizeStaffFullName = (value) => {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return '';
  return name;
};

export const getEmployeeProfileStore = () => getStore('prime-line-access');

export const getEmployeeProfile = async (email, storeFactory = getEmployeeProfileStore) => {
  const verifiedEmail = typeof email === 'string' && STAFF_EMAIL_PATTERN.test(email)
    ? email.trim().toLowerCase()
    : '';
  if (!verifiedEmail) return { email: '', fullName: '' };
  const store = await storeFactory();
  const profile = await store.get(`staff-profile:${hashEmail(verifiedEmail)}`, { type: 'json' });
  return {
    email: verifiedEmail,
    fullName: profile?.email === verifiedEmail ? normalizeStaffFullName(profile.fullName) : ''
  };
};

export const saveEmployeeProfile = async (
  email,
  fullName,
  { getProfileStore = getEmployeeProfileStore, now = Date.now } = {}
) => {
  const verifiedEmail = typeof email === 'string' && STAFF_EMAIL_PATTERN.test(email)
    ? email.trim().toLowerCase()
    : '';
  const normalizedName = normalizeStaffFullName(fullName);
  if (!verifiedEmail || !normalizedName) throw new Error('A verified staff email and full name are required.');

  const store = await getProfileStore();
  await store.setJSON(`staff-profile:${hashEmail(verifiedEmail)}`, {
    email: verifiedEmail,
    fullName: normalizedName,
    updatedAt: now()
  });
  return { email: verifiedEmail, fullName: normalizedName };
};

export const getActiveGrant = (grant, now = Date.now()) => Boolean(
  grant &&
  grant.status !== 'deleted' &&
  grant.status !== 'revoked' &&
  !grant.revokedAt &&
  (grant.expiresAt === null || (Number.isFinite(grant.expiresAt) && grant.expiresAt > now))
);

export const guestDeviceIdentity = (event) => {
  const cookieDeviceId = readCookie(event, GUEST_DEVICE_COOKIE);
  if (!UUID_PATTERN.test(cookieDeviceId)) return null;
  return { deviceId: cookieDeviceId, deviceHash: hashDeviceId(cookieDeviceId) };
};

export const guestDeviceCookieForGrant = (deviceId, grant, now = Date.now()) => {
  const remaining = grant.expiresAt === null
    ? GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS
    : Math.floor((grant.expiresAt - now) / 1000);
  if (remaining <= 0) throw new Error('Guest access has expired.');
  return guestDeviceCookie(deviceId, Math.min(remaining, GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS));
};

export const updateGuestGrant = async (store, grantId, update) => {
  const key = `grant:${grantId}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await store.getWithMetadata(key, { type: 'json' });
    if (!current) return { missing: true };
    if (!current.data || !current.etag) throw new Error('Guest grant metadata is unavailable.');
    const result = await update(current.data);
    if (!result.grant) return result;
    const write = await store.setJSON(key, result.grant, { onlyIfMatch: current.etag });
    if (write.modified) return { ...result, grant: result.grant };
  }
  throw new Error('Guest grant update conflicted repeatedly.');
};

export const authorizeGuestDevice = async (grantId, event, options = {}) => {
  const identity = guestDeviceIdentity(event);
  if (!identity) return { deviceRequired: true };
  const now = options.now || Date.now;
  const grantStore = await (options.getGrantStore || getGrantStore)();
  let startingVersion;
  return updateGuestGrant(grantStore, grantId, async (grant) => {
    if (grant.id !== grantId || !getActiveGrant(grant, now()) ||
        (options.requireActiveStatus && grant.status !== 'active')) return { expired: true };
    if (options.email && grant.email !== options.email) return { expired: true };
    if (options.requirePermanent && (grant.status !== 'active' || grant.expiresAt !== null)) return { expired: true };
    const version = grant.deviceVersion || 0;
    if (startingVersion === undefined) startingVersion = version;
    else if (startingVersion !== version) return { resetConflict: true };
    const verification = options.verification;
    const claims = Array.isArray(grant.usedVerifications)
      ? grant.usedVerifications.filter(item => Number.isFinite(item.expiresAt) && item.expiresAt > now())
      : [];
    if (verification && (verification.expiresAt <= now() || claims.some(item => item.hash === verification.hash))) {
      return { verificationUsed: true };
    }
    const session = await (options.createSession || createGuestSession)(grant, {
      getSessionStore: options.getGuestSessionStore || getGuestSessionStore, now, deviceHash: identity.deviceHash
    });
    if (!getActiveGrant(grant, now()) || (verification && verification.expiresAt <= now())) return { expired: true };
    if (verification) claims.push(verification);
    return {
      grant: { ...grant, ...(verification ? { usedVerifications: claims } : {}) },
      session,
      deviceCookie: guestDeviceCookieForGrant(identity.deviceId, grant, now())
    };
  });
};

export const validateGuestSession = async (event, options = {}) => {
  const sessionId = readCookie(event, GUEST_SESSION_COOKIE);
  if (!UUID_PATTERN.test(sessionId)) return null;

  const now = options.now || Date.now;
  const sessionStore = await (options.getSessionStore || options.getGuestSessionStore || getGuestSessionStore)();
  const session = await sessionStore.get(`session:${sessionId}`, { type: 'json' });
  if (
    !session ||
    session.resource !== 'catalog-guest' ||
    !Number.isFinite(session.expiresAt) ||
    session.expiresAt <= now()
  ) {
    if (session) await sessionStore.delete(`session:${sessionId}`);
    return null;
  }
  const deviceId = readCookie(event, GUEST_DEVICE_COOKIE);
  if (
    session.deviceHash &&
    (!UUID_PATTERN.test(deviceId) || session.deviceHash !== hashDeviceId(deviceId))
  ) return null;

  const grantStore = await (options.getGrantStorage || options.getGrantStore || getGrantStore)();
  const grant = await grantStore.get(`grant:${session.grantId}`, { type: 'json' });
  if (!getActiveGrant(grant, now()) || grant.email !== session.email || grant.id !== session.grantId ||
      (session.deviceVersion || 0) !== (grant.deviceVersion || 0)) return null;
  return { session, grant, sessionId, sessionStore };
};

export const createGuestSession = async (
  grant,
  { getSessionStore = getGuestSessionStore, now = Date.now, deviceHash = '' } = {}
) => {
  const createdAt = now();
  const grantRemaining = grant.expiresAt === null
    ? GUEST_SESSION_LIFETIME_SECONDS
    : Math.floor((grant.expiresAt - createdAt) / 1000);
  const maxAge = Math.min(GUEST_SESSION_LIFETIME_SECONDS, grantRemaining);
  if (maxAge <= 0) throw new Error('Guest access has expired.');

  const sessionId = createId();
  const session = {
    id: sessionId,
    email: grant.email,
    grantId: grant.id,
    ...(deviceHash ? { deviceHash } : {}),
    deviceVersion: grant.deviceVersion || 0,
    resource: 'catalog-guest',
    createdAt,
    expiresAt: createdAt + maxAge * 1000
  };
  const store = await getSessionStore();
  await store.setJSON(`session:${sessionId}`, session);
  return { session, cookie: guestSessionCookie(sessionId, maxAge) };
};

export const listStoreRecords = async (store, prefix, concurrency = 1) => {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error('Invalid Blob read concurrency.');
  const result = store.list({ prefix, paginate: true });
  const blobs = [];
  if (result && typeof result[Symbol.asyncIterator] === 'function') {
    for await (const page of result) blobs.push(...page.blobs);
  } else {
    const page = await result;
    blobs.push(...(page?.blobs || []));
  }
  const records = [];
  for (let index = 0; index < blobs.length; index += concurrency) {
    const values = await Promise.all(blobs.slice(index, index + concurrency)
      .map(blob => store.get(blob.key, { type: 'json' })));
    records.push(...values.filter(Boolean));
  }
  return records;
};

export const removeDeletedGuestInvitationToken = async (invitation, dependencies = {}) => {
  const invitationStore = await (dependencies.getInvitationStore || getInvitationStore)();
  if (invitation?.tokenHash && /^[0-9a-f]{64}$/.test(invitation.tokenHash)) {
    const key = `token:${invitation.tokenHash}`;
    const pointer = await invitationStore.get(key, { type: 'json' });
    if (pointer?.invitationId === invitation.id) await invitationStore.delete(key);
  }
};

export const removeDeletedGuestArtifacts = async (invitation, grantId, dependencies = {}) => {
  if (!/^[0-9a-f-]{36}$/i.test(grantId || '')) throw new Error('Guest grant identifier is invalid.');
  await removeDeletedGuestInvitationToken(invitation, dependencies);
  const [sessionStore, verificationStore] = await Promise.all([
    (dependencies.getGuestSessionStore || getGuestSessionStore)(),
    (dependencies.getVerificationStore || getVerificationStore)()
  ]);
  const [sessions, verifications] = await Promise.all([
    listStoreRecords(sessionStore, 'session:', 10),
    listStoreRecords(verificationStore, `verification:${grantId}:`, 10)
  ]);
  for (const session of sessions) {
    if (session.grantId === grantId && UUID_PATTERN.test(session.id || '')) {
      const key = `session:${session.id}`;
      const current = await sessionStore.get(key, { type: 'json' });
      if (current?.grantId === grantId) await sessionStore.delete(key);
    }
  }
  for (const verification of verifications) {
    if (verification.grantId !== grantId || !/^[0-9a-f]{64}$/.test(verification.tokenHash || '')) continue;
    const tokenKey = `token:${verification.tokenHash}`;
    const pointer = await verificationStore.get(tokenKey, { type: 'json' });
    if (pointer?.grantId === grantId) await verificationStore.delete(tokenKey);
    await verificationStore.delete(`verification:${grantId}:${verification.tokenHash}`);
  }
};

export const completeGuestArtifactCleanup = async (invitationId, grantId, dependencies = {}) => {
  const [invitationStore, grantStore] = await Promise.all([
    (dependencies.getInvitationStore || getInvitationStore)(),
    (dependencies.getGrantStore || getGrantStore)()
  ]);
  for (const [store, key] of [
    [invitationStore, `invitation:${invitationId}`],
    [grantStore, `grant:${grantId}`]
  ]) {
    if (key.endsWith(':undefined') || key.endsWith(':null')) continue;
    for (let attempt = 0; attempt < 10; attempt++) {
      const current = await store.getWithMetadata(key, { type: 'json' });
      if (!current || !current.data?.cleanupPending) break;
      if (current.data.status !== 'deleted' || !current.etag) throw new Error('Guest cleanup marker is invalid.');
      const { cleanupPending, cleanupWatermark, tokenHash, ...marker } = current.data;
      const updated = await store.setJSON(key, marker, { onlyIfMatch: current.etag });
      if (updated?.modified) break;
      if (attempt === 9) throw new Error('Guest cleanup marker conflicted repeatedly.');
    }
  }
};

export const checkGuestRateLimit = async (key, maxRequests, windowMs, now = Date.now) => {
  const store = await getVerificationStore();
  const prefix = `rate:${key}:`;
  const cutoff = now() - windowMs;
  const current = await store.list({ prefix });
  const blobs = current?.blobs || [];
  const active = [];
  for (const blob of blobs) {
    const timestamp = Number(blob.key.slice(prefix.length).split(':')[0]);
    if (Number.isFinite(timestamp) && timestamp > cutoff) active.push(blob);
    else await store.delete(blob.key);
  }
  if (active.length >= maxRequests) return false;
  await store.set(`${prefix}${now()}:${createId()}`, String(now()));
  return true;
};

export const sendGuestEmail = async ({ to, subject, text, html }) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: process.env.FROM_EMAIL || 'info@primelinedist.com',
        to: [to],
        subject,
        text,
        html
      })
    });
    return response.ok;
  } catch {
    return false;
  }
};

export const sendGuestEmailWithResult = async ({ to, subject, text, html }, idempotencyKey) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('Catalog recovery email is not configured.');
    return { status: 'failed' };
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey
      },
      body: JSON.stringify({ from: process.env.FROM_EMAIL || 'info@primelinedist.com', to: [to], subject, text, html })
    });
    if (response.ok) {
      // An accepted HTTP response is authoritative even if its body is unavailable.
      let messageId;
      try {
        const data = await response.json();
        if (typeof data?.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.id)) messageId = data.id;
      } catch { /* Optional Resend reference. */ }
      return { status: 'accepted', ...(messageId ? { messageId } : {}) };
    }
    console.error(`Catalog recovery email request returned HTTP ${response.status}.`);
    return { status: response.status >= 500 || response.status === 408 || response.status === 409 ? 'unknown' : 'failed' };
  } catch {
    console.error('Catalog recovery email request outcome is unknown.');
    return { status: 'unknown' };
  }
};

export const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

export const getPublicBaseUrl = () => {
  const parsed = new URL(process.env.URL || 'https://primelinedist.com');
  if (parsed.protocol !== 'https:') throw new Error('The public site URL is invalid.');
  return parsed.origin;
};

export const createGuestInvitationRecord = ({
  customerEmail,
  duration,
  sharedBy,
  sharedByName = '',
  now = Date.now(),
  id = createId()
}) => {
  const token = createOpaqueToken();
  const tokenHash = hashToken(token);
  return {
    token,
    tokenHash,
    invitation: {
      id,
      customerEmail,
      sharedBy,
      sharedByName: normalizeStaffFullName(sharedByName) || null,
      duration,
      status: 'pending',
      createdAt: now,
      expiresAt: null,
      usedAt: null,
      grantId: createId(),
      tokenHash
    }
  };
};

export const renderCatalogEmail = ({ heading, body, footer = '', eyebrow = 'Catalog Access', baseUrl = getPublicBaseUrl() }) => `
      <div style="margin:0;background:#f7f6f2;padding:40px 18px;font-family:Arial,Helvetica,sans-serif;color:#17284d;">
        <div style="max-width:540px;margin:0 auto;background:#fff;border:1px solid #e7e3dc;">
          <div style="padding:26px 24px;text-align:center;border-bottom:1px solid #eeeae3;">
            <img src="${escapeHtml(baseUrl)}/images/Logo1500.png" width="180" alt="Prime Line" style="display:block;width:180px;height:auto;margin:0 auto;">
          </div>
          <div style="padding:36px 30px;text-align:center;">
            <div style="color:#c4933b;font-size:11px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">${escapeHtml(eyebrow)}</div>
            <h1 style="margin:14px 0;color:#17284d;font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:400;">${escapeHtml(heading)}</h1>
            ${body}
          </div>
          <div style="padding:16px 22px;text-align:center;border-top:1px solid #eeeae3;color:#969ba3;font-size:11px;line-height:1.5;">${escapeHtml(footer)}</div>
        </div>
      </div>
    `;

// Label only supervisory copies; never change the actual customer email.
export const labelCatalogAdminCopy = (message, description) => {
  if (normalizeEmail(message.to) !== normalizeEmail(ADMIN_EMAIL)) return message;
  const notice = `This is a Super Admin copy of ${description}.`;
  return {
    ...message,
    subject: /^copy:/i.test(message.subject) ? message.subject : `Copy: ${message.subject}`,
    text: `${notice}\n\n${message.text}`,
    html: `<div style="background:#f7f6f2;padding:18px 18px 0;font-family:Arial,Helvetica,sans-serif;"><div style="max-width:504px;margin:0 auto;padding:14px 18px;text-align:center;background:#f3ecdb;border:1px solid #e7e3dc;color:#17284d;"><strong style="font-size:12px;letter-spacing:1px;">SUPER ADMIN COPY</strong><p style="font-size:14px;line-height:1.5;margin:6px 0 0;">${escapeHtml(notice)}</p></div></div>${message.html}`
  };
};

// Only the responsible seller receives a personal, one-use sign-in link.
// The guest catalog token and Super Admin credentials are never included.
export const catalogSellerEmailLink = async (recipient, owner, dependencies = {}, presentation = {}) => {
  const email = normalizeEmail(recipient);
  if (!email || !STAFF_EMAIL_PATTERN.test(email) || email !== normalizeEmail(owner)) return { text: '', html: '' };
  const base = `${(dependencies.getPublicBaseUrl || getPublicBaseUrl)()}/admin/?view=my-customers`;
  let token;
  try {
    token = dependencies.sellerMagicToken || await issueSellerMagicToken(email, dependencies);
  } catch {
    console.error('Seller sign-in link could not be created; using normal sign-in.');
  }
  const url = token ? `${base}#seller=${encodeURIComponent(token)}` : base;
  const label = presentation.label || 'MANAGE MY CUSTOMERS';
  const textLabel = presentation.textLabel || 'Manage My Customers';
  const note = token
    ? presentation.personalNote || 'Personal sign-in link, valid for 72 hours and one use. Do not forward. If expired, sign in with your company email.'
    : 'Sign in with your company email.';
  return {
    text: `\n\n${textLabel}: ${url}\n${note}`,
    html: `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 22px;background:#17284d;color:#fff;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:1px;">${escapeHtml(label)}</a></p><p style="color:#969ba3;font-size:11px;line-height:1.5;">${escapeHtml(note)}</p>`
  };
};

// Internal notifications for seller operations that do not issue a customer link.
export const sendCatalogManagementCopies = async (grant, action, actor, dependencies = {}) => {
  const owner = normalizeEmail(grant.sharedBy);
  const recipients = [...new Set([ADMIN_EMAIL, owner])].filter(to => STAFF_EMAIL_PATTERN.test(to) && to !== normalizeEmail(grant.email));
  const heading = `Catalog access ${action}`;
  const text = `${heading} for ${grant.email}.
Performed by: ${actor}.
Original salesperson: ${owner}.
Access expiration: ${grant.expiresAt === null ? 'Permanent' : new Date(grant.expiresAt).toUTCString()}.
No customer access email was requested.`;
  const results = await Promise.all(recipients.map(async to => {
    try {
      const link = await catalogSellerEmailLink(to, owner, dependencies);
      return await (dependencies.sendAccessCopyEmail || sendGuestEmail)(labelCatalogAdminCopy({
        to, subject: `Prime Line | ${heading} for ${grant.email}`, text: text + link.text,
        html: renderCatalogEmail({ heading, eyebrow: 'Catalog Sharing Copy', baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(),
          body: `<p style="line-height:1.7;">${escapeHtml(text).replaceAll('\n', '<br>')}</p>${link.html}` })
      }, `the catalog access ${action} notification for ${grant.email}`));
    } catch { return false; }
  }));
  if (!results.every(Boolean)) console.error('One or more catalog management notifications could not be sent.');
  return results.every(Boolean) ? 'accepted' : 'failed';
};

export const sendCatalogInvitationEmail = async (invitation, token, dependencies = {}) => {
  const baseUrl = (dependencies.getPublicBaseUrl || getPublicBaseUrl)();
  const link = `${baseUrl}/catalog-pdf/guest/#invite=${encodeURIComponent(token)}`;
  const safeEmail = escapeHtml(invitation.customerEmail);
  const safeDuration = escapeHtml(GUEST_DURATIONS[invitation.duration]);
  const inviterEmail = typeof invitation.sharedBy === 'string' && STAFF_EMAIL_PATTERN.test(invitation.sharedBy)
    ? invitation.sharedBy.trim().toLowerCase()
    : '';
  const inviterName = normalizeStaffFullName(invitation.sharedByName);
  const safeInviterEmail = escapeHtml(inviterEmail);
  const safeInviterName = escapeHtml(inviterName);
  const inviterText = inviterEmail
    ? `\n\nINVITED BY\n${inviterName ? `${inviterName}\nPrime Line Distributors\n` : ''}${inviterEmail}`
    : '';
  const reissued = dependencies.notificationAction === 'reissued';
  const heading = reissued ? 'Your catalog invitation has been reissued' : 'Your catalog invitation';
  const introduction = reissued ? 'Your replacement invitation to the Prime Line Specialty Foods Catalog is ready.' : 'You have been invited to explore the Prime Line Specialty Foods Catalog.';
  const linkUsageText = 'Your private catalog invitation link has no expiration. Your access period begins when you open it and you can reuse it on any browser or device while catalog access remains active. Keep it private.';
  const inviterHtml = inviterEmail
    ? `<div style="max-width:340px;margin:22px auto 0;padding:14px 18px;border:1px solid #eeeae3;background:#faf9f6;text-align:left;">
        <div style="margin-bottom:7px;color:#c4933b;font-size:10px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;">Invited by</div>
        ${inviterName ? `<div style="color:#17284d;font-size:13px;font-weight:bold;line-height:1.5;">${safeInviterName}</div><div style="color:#737984;font-size:12px;line-height:1.5;">Prime Line Distributors</div>` : ''}
        <a href="mailto:${safeInviterEmail}" style="color:#17284d;font-size:12px;line-height:1.5;text-decoration:underline;">${safeInviterEmail}</a>
      </div>`
    : '';
  return (dependencies.sendEmail || sendGuestEmail)({
    to: invitation.customerEmail,
    subject: reissued ? 'Prime Line | Your catalog invitation has been reissued' : 'Prime Line | Your Catalog Invitation',
    text: `${introduction}${inviterText}\n\nClick below to access the catalog: ${link}\n\nAccess duration: ${GUEST_DURATIONS[invitation.duration]}. Your access begins when you open the invitation.\n\n${linkUsageText}`,
    html: renderCatalogEmail({ baseUrl, heading, body: `
            <p style="color:#737984;font-size:14px;line-height:1.6;">${escapeHtml(introduction)}</p>
            <p style="color:#737984;font-size:12px;line-height:1.6;">Invited for ${safeEmail}<br>Access duration: <strong>${safeDuration}</strong><br>Your access period begins when you open the invitation.</p>
            ${inviterHtml}
            <a href="${link}" style="display:inline-block;margin-top:12px;padding:14px 22px;background:#17284d;color:#fff;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:1px;">VIEW CATALOG</a>
`, footer: `${linkUsageText} If you did not expect this invitation, you can ignore this email.` })
  });
};

export const sendCatalogShareNotification = async (invitation, recipient, dependencies = {}) => {
  const staffEmail = typeof invitation.sharedBy === 'string' && STAFF_EMAIL_PATTERN.test(invitation.sharedBy)
    ? invitation.sharedBy.trim().toLowerCase()
    : '';
  if (!staffEmail || !STAFF_EMAIL_PATTERN.test(recipient)) return false;

  const staffName = normalizeStaffFullName(invitation.sharedByName);
  const safeStaffName = escapeHtml(staffName || staffEmail);
  const safeStaffEmail = escapeHtml(staffEmail);
  const safeCustomerEmail = escapeHtml(invitation.customerEmail);
  const duration = GUEST_DURATIONS[invitation.duration];
  if (!duration) return false;
  const safeDuration = escapeHtml(duration);
  const reissued = dependencies.notificationAction === 'reissued';
  const heading = reissued ? 'Catalog invitation reissued' : 'Catalog invitation sent';
  const actor = reissued ? normalizeEmail(dependencies.notificationActor) : '';
  const actionText = actor ? `Reissued by: ${actor}.` : '';
  const managementLink = await catalogSellerEmailLink(recipient, staffEmail, dependencies);
  return (dependencies.sendEmail || sendGuestEmail)(labelCatalogAdminCopy({
    to: recipient,
    subject: `Copy: ${heading} to ${invitation.customerEmail}`,
    text: `This is a copy of the catalog invitation generated by ${staffName || staffEmail} (${staffEmail}) for ${invitation.customerEmail}.\n\nAccess duration: ${duration}.\n\nThe private catalog access link was submitted for delivery to the customer. This notification does not contain that link.${actionText ? `\n\n${actionText}` : ''}${managementLink.text}`,
    html: renderCatalogEmail({ baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(), eyebrow: 'Catalog Sharing Copy', heading, body: `
            <p style="color:#737984;font-size:14px;line-height:1.6;">This is a copy of the catalog invitation generated by <strong>${safeStaffName}</strong> (${safeStaffEmail}) for <strong>${safeCustomerEmail}</strong>.</p>
            <p style="color:#737984;font-size:13px;line-height:1.6;">Access duration: <strong>${safeDuration}</strong>.</p>
            ${actor ? `<p>Reissued by: ${escapeHtml(actor)}</p>` : ''}
            <p style="color:#969ba3;font-size:12px;line-height:1.6;">The private link was submitted for delivery to the customer. This notification does not contain that link.</p>
            ${managementLink.html}
` })
  }, `the catalog invitation ${reissued ? "reissued" : "sent"} for ${invitation.customerEmail}`));
};

export const getEmployeeCatalogSession = async (
  event, storeFactory, now = Date.now(), verifySession = verifyTransferredStaffSession
) => {
  const sessionId = readCookie(event, 'access_session');
  if (!UUID_PATTERN.test(sessionId)) return null;
  const store = await (storeFactory || (() => getStore('prime-line-access')))();
  const session = await store.get(`session:${sessionId}`, { type: 'json' });
  if (
    !session ||
    session.resource !== 'catalog-pdf' ||
    !Number.isFinite(session.expiresAt) ||
    session.expiresAt <= now ||
    typeof session.email !== 'string' ||
    !STAFF_EMAIL_PATTERN.test(session.email)
  ) return null;
  if (!(await verifySession(session))) return null;
  return { ...session, sessionId };
};

