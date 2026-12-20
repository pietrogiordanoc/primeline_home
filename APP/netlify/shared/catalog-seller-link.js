import { randomBytes } from 'node:crypto';
import { getAdminStore, hashValue } from './admin-auth.js';

// Personal mailbox links are scoped to seller access, never Super Admin.
export const SELLER_MAGIC_LIFETIME_MS = 72 * 60 * 60 * 1000;
const validEmail = email => typeof email === 'string' && email.length <= 254 && /^[^\s@]+@primelinedist\.com$/.test(email);
const tokenParts = token => typeof token === 'string' && /^([a-f0-9]{64})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
const magicKey = (parts, token) => `seller:magic:${parts[1]}:${parts[2]}:${hashValue(token)}`;

export const issueSellerMagicToken = async (email, dependencies = {}) => {
  if (!validEmail(email)) throw new Error('Invalid seller email.');
  const store = await (dependencies.getSellerAuthStore || getAdminStore)();
  const now = (dependencies.now || Date.now)();
  const emailHash = hashValue(email);
  const prefix = `seller:magic:${emailHash}:`;
  // Expired records for this seller are removed opportunistically; expiry is
  // enforced even if cleanup fails.
  try {
    const listing = await store.list({ prefix });
    for (const blob of listing.blobs || []) {
      const expiry = Number(blob.key.slice(prefix.length).split(':')[0]);
      if (Number.isFinite(expiry) && expiry <= now) await store.delete(blob.key);
    }
  } catch { console.error('Expired seller links could not be cleaned up.'); }
  const expiresAt = now + SELLER_MAGIC_LIFETIME_MS;
  const token = `${emailHash}.${expiresAt}.${randomBytes(32).toString('base64url')}`;
  const saved = await store.setJSON(magicKey(tokenParts(token), token),
    { email, resource: 'catalog-seller', expiresAt }, { onlyIfNew: true });
  if (!saved?.modified) throw new Error('Seller link could not be created.');
  return token;
};

export const consumeSellerMagicToken = async (token, store, now) => {
  const parts = tokenParts(token);
  if (!parts || Number(parts[2]) <= now) return null;
  const key = magicKey(parts, token);
  const current = await store.getWithMetadata(key, { type: 'json' });
  const record = current?.data;
  if (!current?.etag || !record || record.consumed || record.resource !== 'catalog-seller' ||
      !validEmail(record.email) || hashValue(record.email) !== parts[1] ||
      record.expiresAt !== Number(parts[2]) || record.expiresAt <= now) return null;
  const result = await store.setJSON(key, { ...record, consumed: true }, { onlyIfMatch: current.etag });
  if (!result?.modified) return null;
  try { await store.delete(key); } catch { /* Consumed marker still prevents reuse. */ }
  return record.email;
};
