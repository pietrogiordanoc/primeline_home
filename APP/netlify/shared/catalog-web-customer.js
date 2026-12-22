import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { normalizeEmail, readCookie } from './catalog-guest-access.js';

export const WEB_CUSTOMER_COOKIE = '__Host-pl-web-customer-catalog';
const LIFETIME_SECONDS = 3600;
const SCOPE = 'prime-line-home:registered-customer-magazine:v1';
const AUTH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validSecret = secret => typeof secret === 'string' && secret.trim() && Buffer.byteLength(secret) >= 32;
const getSecret = () => process.env.PDF_CATALOG_TRANSFER_SECRET;
const signature = (payload, secret) => createHmac('sha256', secret).update(SCOPE + ':' + payload).digest();
const cookie = (value, age) => `${WEB_CUSTOMER_COOKIE}=${value}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Strict`;
export const clearWebCustomerCookie = () => cookie('', 0);

export const verifyWebCustomer = async ({ email, authUserId, customerId }, create = createClient) => {
  const url = process.env.WEB_CATALOG_SUPABASE_URL;
  const key = process.env.WEB_CATALOG_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Web Catalog customer verification is not configured.');
  const supabase = create(url, key, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: userData, error: userError } = await supabase.auth.admin.getUserById(authUserId);
  if (userError) {
    if (userError.status === 404) return false;
    throw userError;
  }
  const user = userData?.user;
  if (!user || user.id !== authUserId || normalizeEmail(user.email) !== email ||
      (user.banned_until && Date.parse(user.banned_until) > Date.now())) return false;
  const { data: customer, error } = await supabase.from('customers')
    .select('id,auth_user_id,email,status')
    .eq('id', customerId)
    .eq('auth_user_id', authUserId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(customer && String(customer.id) === customerId &&
    customer.auth_user_id === authUserId && normalizeEmail(customer.email) === email &&
    ['Approved', 'Active'].includes(customer.status));
};

export const createWebCustomerCookie = (claims, secret, now) => {
  if (!validSecret(secret)) throw new Error('Web Catalog signing is unavailable.');
  const payload = Buffer.from(JSON.stringify({
    scope: SCOPE, authUserId: claims.sub, customerId: claims.customerId, email: claims.email,
    expiresAt: now + LIFETIME_SECONDS * 1000
  })).toString('base64url');
  return cookie(payload + '.' + signature(payload, secret).toString('base64url'), LIFETIME_SECONDS);
};

export const validateWebCustomerSession = async (event, dependencies = {}) => {
  const token = readCookie(event, WEB_CUSTOMER_COOKIE);
  if (!token || token.length > 2000) return null;
  const secret = (dependencies.getSigningSecret || getSecret)();
  if (!validSecret(secret)) throw new Error('Web Catalog signing is unavailable.');
  const parts = token.split('.');
  if (parts.length !== 2 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  const expected = signature(parts[0], secret);
  const actual = Buffer.from(parts[1], 'base64url');
  if (actual.length !== expected.length || actual.toString('base64url') !== parts[1] ||
      !timingSafeEqual(expected, actual)) return null;
  let session;
  try { session = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return null; }
  const now = dependencies.now || Date.now;
  if (!session || session.scope !== SCOPE || !Number.isSafeInteger(session.expiresAt) ||
      session.expiresAt <= now() || !AUTH_UUID.test(session.authUserId || '') ||
      typeof session.customerId !== 'string' || !session.customerId || session.customerId.length > 128 ||
      !session.email || normalizeEmail(session.email) !== session.email) return null;
  if (!await (dependencies.verifyCustomer || verifyWebCustomer)(session) || session.expiresAt <= now()) return null;
  return session;
};
