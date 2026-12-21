// A scoped six-digit email login reuses Admin's store and OTP utilities, but
// cannot create, read, overwrite or revoke a Super Admin session.
import { getEmployeeCatalogSession } from './catalog-guest-access.js';
import { consumeSellerMagicToken } from './catalog-seller-link.js';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ADMIN_SESSION_LIFETIME_SECONDS, checkRateLimit, getAdminStore, hashOtp,
  hashValue, isSameOrigin, jsonResponse, makeCookie, parseJsonBody, readCookie
} from './admin-auth.js';

export const SELLER_RESOURCE = 'catalog-seller';
export const SELLER_CHALLENGE_COOKIE = '__Host-pl-catalog-seller-challenge';
export const SELLER_SESSION_COOKIE = '__Host-pl-catalog-seller-session';
const CODE_LIFETIME = 10 * 60 * 1000;
const validEmail = email => typeof email === 'string' && email.length <= 254 &&
  /^[^\s@]+@primelinedist\.com$/.test(email);
const validId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const generic = id => jsonResponse({ message: 'If this address is authorized, a verification code has been sent.' }, 202,
  [makeCookie(SELLER_CHALLENGE_COOKIE, id, CODE_LIFETIME / 1000)]);
const invalid = () => jsonResponse({ error: 'The code is invalid or expired. Request a new code and try again.' }, 401);
const clearCookies = () => [makeCookie(SELLER_CHALLENGE_COOKIE, '', 0), makeCookie(SELLER_SESSION_COOKIE, '', 0)];

export const requestSellerCode = async (event, dependencies = {}) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const { payload, error } = parseJsonBody(event);
  if (error || typeof payload.email !== 'string') return jsonResponse({ error: 'Invalid request.' }, 400);
  const email = payload.email.trim().toLowerCase();
  const id = randomUUID();
  if (!validEmail(email)) return generic(id);
  try {
    const store = await (dependencies.getStore || getAdminStore)();
    const now = (dependencies.now || Date.now)();
    if (!await checkRateLimit(store, `seller:rate:request:${hashValue(email)}`, 3, 15 * 60 * 1000, now)) return generic(id);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const key = `seller:challenge:${id}`;
    await store.setJSON(key, { email, resource: SELLER_RESOURCE, codeHash: hashOtp(id, code), attempts: 0, expiresAt: now + CODE_LIFETIME });
    if (!await dependencies.sendVerificationCode(code, email, SELLER_RESOURCE)) await store.delete(key);
    return generic(id);
  } catch {
    console.error('Catalog seller OTP request failed.');
    return generic(id);
  }
};

const createSellerSession = async (store, email, now, maxAge = ADMIN_SESSION_LIFETIME_SECONDS, source = {}) => {
  const sessionId = randomUUID();
  await store.setJSON(`seller:session:${sessionId}`, { email, resource: SELLER_RESOURCE,
    createdAt: now, expiresAt: now + maxAge * 1000, ...source });
  return jsonResponse({ authenticated: true }, 200, [
    makeCookie(SELLER_SESSION_COOKIE, sessionId, maxAge),
    makeCookie(SELLER_CHALLENGE_COOKIE, '', 0)
  ]);
};
const verifySellerBridge = async (event, payload, dependencies) => {
  try {
    const now = (dependencies.now || Date.now)();
    const store = await (dependencies.getStore || getAdminStore)();
    if (payload.staffSession === true) {
      const staff = await (dependencies.getEmployeeSession || getEmployeeCatalogSession)(
        event, dependencies.getEmployeeStore, now);
      const email = staff?.email?.trim().toLowerCase();
      const maxAge = Math.min(ADMIN_SESSION_LIFETIME_SECONDS, Math.floor((staff?.expiresAt - now) / 1000));
      if (!validEmail(email) || staff.resource !== 'catalog-pdf' || !validId(staff.sessionId) || !Number.isFinite(maxAge) || maxAge <= 0) return invalid();
      return await createSellerSession(store, email, now, maxAge, { source: 'staff-catalog', staffSessionId: staff.sessionId });
    }
    const email = await consumeSellerMagicToken(payload.sellerToken, store, now);
    if (!email) return jsonResponse({ error: 'This sign-in link is expired or has already been used. Sign in with your company email.' }, 401);
    return await createSellerSession(store, email, now);
  } catch {
    console.error('Catalog seller sign-in bridge failed.');
    return jsonResponse({ error: 'Sign-in is temporarily unavailable.' }, 503);
  }
};

export const verifySellerCode = async (event, dependencies = {}) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const { payload, error } = parseJsonBody(event);
  if (!error && (payload.staffSession === true || typeof payload.sellerToken === 'string')) {
    return verifySellerBridge(event, payload, dependencies);
  }
  const id = readCookie(event, SELLER_CHALLENGE_COOKIE);
  if (error || !validId(id) || typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) return invalid();
  try {
    const store = await (dependencies.getStore || getAdminStore)();
    const now = (dependencies.now || Date.now)();
    const key = `seller:challenge:${id}`;
    // Read the identity from the stored challenge, never from the caller.
    const initial = await store.getWithMetadata(key, { type: 'json' });
    const email = initial?.data?.email;
    if (!validEmail(email) || !await checkRateLimit(store, `seller:rate:verify:${hashValue(email)}`, 15, 60 * 60 * 1000, now)) return invalid();
    for (let attempt = 0; attempt < 10; attempt++) {
      const current = await store.getWithMetadata(key, { type: 'json' });
      const challenge = current?.data;
      if (!current?.etag || challenge?.email !== email || challenge.resource !== SELLER_RESOURCE ||
          challenge.consumed || !Number.isFinite(challenge.expiresAt) || challenge.expiresAt <= now ||
          !Number.isSafeInteger(challenge.attempts) || challenge.attempts >= 5 ||
          !/^[a-f0-9]{64}$/i.test(challenge.codeHash || '')) return invalid();
      const match = timingSafeEqual(Buffer.from(hashOtp(id, payload.code), 'hex'), Buffer.from(challenge.codeHash, 'hex'));
      const updated = { ...challenge, attempts: challenge.attempts + 1, ...(match ? { consumed: true } : {}) };
      if (!(await store.setJSON(key, updated, { onlyIfMatch: current.etag }))?.modified) continue;
      if (!match) return invalid();
      const response = await createSellerSession(store, email, now);
      await store.delete(key);
      return response;
    }
    return invalid();
  } catch {
    console.error('Catalog seller OTP verification failed.');
    return jsonResponse({ error: 'Verification is temporarily unavailable.' }, 503);
  }
};

export const getSellerAdminSession = async (event, dependencies = {}) => {
  const sessionId = readCookie(event, SELLER_SESSION_COOKIE);
  if (!validId(sessionId)) return null;
  const store = await (dependencies.getStore || getAdminStore)();
  const session = await store.get(`seller:session:${sessionId}`, { type: 'json' });
  if (!session || session.resource !== SELLER_RESOURCE || !validEmail(session.email) ||
      !Number.isFinite(session.expiresAt) || session.expiresAt <= (dependencies.now || Date.now)()) return null;
  if (session.source === 'staff-catalog') {
    const staff = await (dependencies.getEmployeeSession || getEmployeeCatalogSession)(
      event, dependencies.getEmployeeStore, (dependencies.now || Date.now)());
    if (!staff || staff.resource !== 'catalog-pdf' || staff.sessionId !== session.staffSessionId ||
        staff.email?.trim().toLowerCase() !== session.email) return null;
  }
  return { session, sessionId, store };
};

export const sellerSessionStatus = async event => {
  if (event.httpMethod !== 'GET') return jsonResponse({ error: 'Method not allowed.' }, 405);
  try {
    const authenticated = await getSellerAdminSession(event);
    return authenticated
      ? jsonResponse({ authenticated: true, resource: SELLER_RESOURCE, email: authenticated.session.email }, 200)
      : jsonResponse({ authenticated: false }, 200);
  } catch { return jsonResponse({ error: 'Session status is temporarily unavailable.' }, 503); }
};

export const logoutSeller = async event => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  try {
    const sessionId = readCookie(event, SELLER_SESSION_COOKIE);
    if (validId(sessionId)) await (await getAdminStore()).delete(`seller:session:${sessionId}`);
    return jsonResponse({ authenticated: false }, 200, clearCookies());
  } catch { return jsonResponse({ error: 'Sign out is temporarily unavailable.' }, 503); }
};

// Catalog navigation from My Customers uses the exact same authenticated seller.
// The existing employee session path remains unchanged for all normal catalog visits.
export const getScopedCatalogEmployeeSession = async (event, dependencies = {}) => {
  const now = (dependencies.now || Date.now)();
  if (event.queryStringParameters?.scope === 'mine') {
    const auth = await (dependencies.getSellerSession || getSellerAdminSession)(event, {
      getStore: dependencies.getSellerAuthStore, now: dependencies.now,
      getEmployeeSession: dependencies.getEmployeeSession, getEmployeeStore: dependencies.getEmployeeStore
    });
    return auth?.session || null;
  }
  return (dependencies.getEmployeeSession || getEmployeeCatalogSession)(event, dependencies.getEmployeeStore, now);
};
