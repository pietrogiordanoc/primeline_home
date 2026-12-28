import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ADMIN_EMAIL, checkRateLimit, hashValue, isSameOrigin, jsonResponse,
  makeCookie, parseJsonBody, readCookie
} from './admin-auth.js';
import { getEmployeeProfile } from './catalog-guest-access.js';

export const SESSION_COOKIE = '__Host-pl-dam-visitor';
const CHALLENGE_COOKIE = '__Host-pl-dam-code';
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const CODE_SECONDS = 30 * 60;
const PREVIEW_SECONDS = 15 * 60;
const GENERIC = { message: 'If this address is authorized, a verification code has been sent.' };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const token = () => randomBytes(32).toString('hex');
const emailKey = (email) => `grant:${hashValue(email)}`;
const cleanEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';
const validEmail = (email) => email.length <= 254 && EMAIL_PATTERN.test(email);
const read = (store, key) => store.get(key, { type: 'json' });
const getHeader = (event, name) =>
  Object.entries(event.headers || {}).find(([key]) => key.toLowerCase() === name)?.[1] || '';

export class AccessError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const deny = (message = 'Access denied.', status = 403) => { throw new AccessError(message, status); };

export const verifyAtomicWrites = async (store) => {
  const key = `capability:${randomUUID()}`;
  try {
    const first = await store.setJSON(key, { value: 1 }, { onlyIfNew: true });
    if (first?.modified !== true) throw new Error('Netlify Blobs atomic create is unavailable.');
    const duplicate = await store.setJSON(key, { value: 2 }, { onlyIfNew: true });
    if (duplicate?.modified !== false) throw new Error('Netlify Blobs atomic create is unavailable.');
    const record = await store.getWithMetadata(key, { type: 'json' });
    if (!record?.etag || record.data.value !== 1) throw new Error('Netlify Blobs returned an invalid atomic record.');
    const updated = await store.setJSON(key, { value: 2 }, { onlyIfMatch: record.etag });
    if (updated?.modified !== true) throw new Error('Netlify Blobs conditional updates are unavailable.');
    const stale = await store.setJSON(key, { value: 3 }, { onlyIfMatch: record.etag });
    if (stale?.modified !== false) throw new Error('Netlify Blobs conditional updates are unavailable.');
  } finally {
    await store.delete(key);
  }
};

let atomicCheck;
export const getDamActivityStore = async () => {
  const { getStore } = await import('@netlify/blobs');
  return getStore({ name: 'prime-line-dam-events', consistency: 'strong' });
};

export const getAccessStores = async () => {
  const { getStore } = await import('@netlify/blobs');
  const open = (name) => getStore({ name, consistency: 'strong' });
  const stores = {
    grants: open('prime-line-dam-authorizations'),
    challenges: open('prime-line-dam-challenges'),
    sessions: open('prime-line-dam-sessions'),
    events: open('prime-line-dam-events'),
    previews: open('prime-line-dam-previews')
  };
  if (!atomicCheck) atomicCheck = verifyAtomicWrites(stores.grants).catch((error) => {
    atomicCheck = undefined;
    throw error;
  });
  await atomicCheck;
  return stores;
};

const listRecords = async (store, prefix = '') => {
  const { blobs } = await store.list({ prefix });
  const records = await Promise.all(blobs.map((blob) => read(store, blob.key)));
  return records.filter(Boolean);
};

export const createAccess = ({ stores, now = () => Date.now(), sendCode, getProfile = getEmployeeProfile }) => {
  const { grants, challenges, sessions, events, previews } = stores;

  const log = async (event, type, email, detail = {}) => {
    const time = now();
    await events.setJSON(`${String(time).padStart(13, '0')}:${randomUUID()}`, {
      type, email: email || null, time,
      ip: (getHeader(event, 'x-nf-client-connection-ip') || getHeader(event, 'client-ip') ||
        getHeader(event, 'x-forwarded-for').split(',')[0]).trim().slice(0, 100),
      userAgent: getHeader(event, 'user-agent').slice(0, 500),
      ...detail
    });
  };

  const effectiveGrant = async (email, expectedId) => {
    const seen = new Set();
    let currentEmail = email;
    let currentId = expectedId;
    let scope = null;
    let first = null;
    for (let depth = 0; depth < 32; depth += 1) {
      if (seen.has(currentEmail)) return null;
      seen.add(currentEmail);
      const grant = await read(grants, emailKey(currentEmail));
      if (!grant || grant.email !== currentEmail || !grant.active || (currentId && grant.id !== currentId)) return null;
      if (!first) first = grant;
      else if (!grant.canDelegate) return null;
      if (grant.scope !== 'full') {
        if (grant.scope !== 'selected' || !Array.isArray(grant.collections)) return null;
        scope = scope === null ? [...grant.collections] : scope.filter((id) => grant.collections.includes(id));
      }
      if (grant.authorizer === ADMIN_EMAIL && !grant.parentId) {
        return { grant: first, scope: scope === null ? 'full' : 'selected', collections: scope || [] };
      }
      if (!validEmail(grant.authorizer) || !grant.parentId) return null;
      currentEmail = grant.authorizer;
      currentId = grant.parentId;
    }
    return null;
  };

  const shareAllowed = async (record) => {
    if (!record?.active || !UUID_PATTERN.test(record.collectionId || '')) return false;
    if (record.authorizer === ADMIN_EMAIL && !record.grantId) return true;
    if (!record.grantId) return false;
    const access = await effectiveGrant(record.authorizer, record.grantId);
    return Boolean(access?.grant.canDelegate && (access.scope === 'full' || access.collections.includes(record.collectionId)));
  };

  const visitorSession = async (event) => {
    const raw = readCookie(event, SESSION_COOKIE);
    if (!TOKEN_PATTERN.test(raw)) return null;
    const session = await read(sessions, `session:${hashValue(raw)}`);
    if (!session || !Number.isFinite(session.expiresAt) || session.expiresAt <= now()) return null;
    if (session.sharedLinkId) {
      const record = await read(previews, `share:${session.sharedLinkId}`);
      if (!await shareAllowed(record)) return null;
      return { email: 'Shared link', sharedLink: true, canDelegate: false,
        scope: 'selected', collections: [record.collectionId] };
    }
    if (session.preview) {
      return { email: 'Preview', preview: true, canDelegate: session.canDelegate,
        scope: session.collectionId ? 'selected' : 'full', collections: session.collectionId ? [session.collectionId] : [] };
    }
    const access = await effectiveGrant(session.email, session.grantId);
    if (!access) return null;
    return {
      email: session.email, grantId: access.grant.id, canDelegate: Boolean(access.grant.canDelegate),
      scope: access.scope, collections: access.collections, preview: false
    };
  };

  const issueSession = async (session, seconds = SESSION_SECONDS) => {
    const raw = token();
    await sessions.setJSON(`session:${hashValue(raw)}`, { ...session, expiresAt: now() + seconds * 1000 });
    return makeCookie(SESSION_COOKIE, raw, seconds);
  };

  const requireVisitor = async (event) => {
    const session = await visitorSession(event);
    if (!session) deny('Your session has expired or access has been revoked.', 401);
    return session;
  };

  const requireManager = async (event, admin) => {
    const preview = await visitorSession(event);
    if (preview?.preview) {
      if (!preview.canDelegate) deny();
      return preview;
    }
    if (admin) return { email: ADMIN_EMAIL, admin: true, scope: 'full', collections: [] };
    const session = preview || await requireVisitor(event);
    if (!session.canDelegate) deny();
    return session;
  };

  const normalizeScope = (input, manager) => {
    const scope = input.scope;
    if (!['full', 'selected'].includes(scope)) deny('Invalid access scope.', 400);
    if (scope === 'full') {
      if (manager.scope !== 'full') deny('You cannot grant more access than you have.');
      return { scope, collections: [] };
    }
    if (!Array.isArray(input.collections) || !input.collections.length ||
      input.collections.length > 1000 || input.collections.some((id) => typeof id !== 'string' || !UUID_PATTERN.test(id))) {
      deny('Select at least one valid Collection.', 400);
    }
    const ids = [...new Set(input.collections)];
    if (manager.scope !== 'full' && ids.some((id) => !manager.collections.includes(id))) {
      deny('You cannot grant more access than you have.');
    }
    return { scope, collections: ids };
  };

  const actions = {
    async session(event) {
      const session = await visitorSession(event);
      return jsonResponse(session ? { authenticated: true, ...session } : { authenticated: false });
    },

    async 'auth.request'(event, input) {
      const email = cleanEmail(input.email);
      const challengeToken = token();
      const cookie = makeCookie(CHALLENGE_COOKIE, challengeToken, CODE_SECONDS);
      await log(event, 'auth_request', validEmail(email) ? email : null);
      const allowedEmail = validEmail(email) && await checkRateLimit(
        challenges, `request:email:${hashValue(email)}`, 3, 15 * 60 * 1000, now()
      );
      if (allowedEmail) {
        const access = await effectiveGrant(email);
        if (access) {
          const code = String(randomInt(0, 1000000)).padStart(6, '0');
          const key = `challenge:${hashValue(challengeToken)}`;
          await challenges.setJSON(key, {
            email, grantId: access.grant.id, codeHash: hashValue(`${challengeToken}:${code}`),
            attempts: 0, expiresAt: now() + CODE_SECONDS * 1000, used: false
          });
          try {
            await sendCode(email, code);
          } catch (error) {
            await challenges.delete(key);
            console.error('DAM verification email could not be sent.', error);
          }
        }
      }
      return jsonResponse(GENERIC, 202, [cookie]);
    },

    async 'auth.verify'(event, input) {
      const raw = readCookie(event, CHALLENGE_COOKIE);
      const genericError = 'The code is invalid or expired. Request a new code and try again.';
      if (!TOKEN_PATTERN.test(raw)) {
        await log(event, 'auth_failed', null);
        deny(genericError, 401);
      }
      const key = `challenge:${hashValue(raw)}`;
      const record = await challenges.getWithMetadata(key, { type: 'json' });
      const challenge = record?.data;
      if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) {
        await log(event, 'auth_failed', challenge?.email || null);
        deny(genericError, 401);
      }
      if (!challenge || challenge.used || challenge.expiresAt <= now() || challenge.attempts >= 5 || !record.etag) {
        await log(event, 'auth_failed', challenge?.email || null);
        deny(genericError, 401);
      }
      const actual = Buffer.from(hashValue(`${raw}:${input.code}`), 'hex');
      const expected = Buffer.from(challenge.codeHash || '', 'hex');
      const matches = actual.length === expected.length && timingSafeEqual(actual, expected);
      const next = { ...challenge, attempts: challenge.attempts + 1, used: matches };
      const write = await challenges.setJSON(key, next, { onlyIfMatch: record.etag });
      if (!write.modified || !matches) {
        await log(event, 'auth_failed', challenge.email);
        deny(genericError, 401);
      }
      const access = await effectiveGrant(challenge.email, challenge.grantId);
      if (!access) {
        await log(event, 'auth_failed', challenge.email);
        deny(genericError, 401);
      }
      const cookie = await issueSession({ email: challenge.email, grantId: challenge.grantId });
      await log(event, 'auth_success', challenge.email);
      return jsonResponse({ authenticated: true }, 200, [cookie, makeCookie(CHALLENGE_COOKIE, '', 0)]);
    },

    async logout(event) {
      const raw = readCookie(event, SESSION_COOKIE);
      if (TOKEN_PATTERN.test(raw)) await sessions.delete(`session:${hashValue(raw)}`);
      return jsonResponse({ ok: true }, 200, [makeCookie(SESSION_COOKIE, '', 0)]);
    },

    async 'authorizations.list'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview) return jsonResponse({ authorizations: [], preview: true });
      const rows = await listRecords(grants, 'grant:');
      let visible = rows;
      if (!manager.admin) {
        const children = new Map();
        for (const row of rows) {
          const key = JSON.stringify([row.authorizer, row.parentId]);
          if (!children.has(key)) children.set(key, []);
          children.get(key).push(row);
        }
        visible = [];
        const pending = [{ email: manager.email, id: manager.grantId }];
        const seen = new Set([manager.grantId]);
        while (pending.length) {
          const parent = pending.pop();
          for (const row of children.get(JSON.stringify([parent.email, parent.id])) || []) {
            if (!row.id || seen.has(row.id)) continue;
            seen.add(row.id);
            visible.push(row);
            pending.push(row);
          }
        }
      }
      const lastAccess = new Map();
      const emails = new Set(visible.map((row) => row.email));
      if (emails.size) {
        const { blobs } = await events.list();
        const keys = blobs.sort((a, b) => b.key.localeCompare(a.key));
        const activity = new Set(['auth_success', 'collection_visit', 'download_requested',
          'authorization_granted', 'authorization_updated', 'authorization_revoked']);
        for (let index = 0; index < keys.length && lastAccess.size < emails.size; index += 25) {
          const batch = await Promise.all(keys.slice(index, index + 25).map(({ key }) => read(events, key)));
          for (const entry of batch) {
            if (entry && emails.has(entry.email) && !lastAccess.has(entry.email) &&
                activity.has(entry.type) && Number.isFinite(entry.time)) lastAccess.set(entry.email, entry.time);
          }
        }
      }
      const authorizations = await Promise.all(visible.map(async (row) => ({
        ...row, effective: Boolean(await effectiveGrant(row.email, row.id)),
        manageable: Boolean(manager.admin || (row.authorizer === manager.email && row.parentId === manager.grantId)),
        lastAccess: lastAccess.get(row.email) || null
      })));
      return jsonResponse({ authorizations });
    },

    async 'authorizations.save'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview) deny('Preview mode cannot change authorizations.');
      const email = cleanEmail(input.email);
      if (!validEmail(email) || email === ADMIN_EMAIL || email === manager.email) deny('Enter a valid collaborator email.', 400);
      if (typeof input.canDelegate !== 'boolean') deny('Invalid delegation permission.', 400);
      const requested = normalizeScope(input, manager);
      const key = emailKey(email);
      const existing = await grants.getWithMetadata(key, { type: 'json' });
      if (existing && !existing.etag) deny('Authorization cannot be safely updated. Please retry.', 503);
      const previous = existing?.data;
      const active = previous?.active && await effectiveGrant(email, previous.id);
      if (input.singleCollectionShare === true) {
        if (requested.scope !== 'selected' || requested.collections.length !== 1) deny();
        if (previous && !manager.admin && (previous.authorizer !== manager.email || (previous.active && previous.parentId !== manager.grantId))) {
          deny('This email is already managed by another authorizer.', 409);
        }
        if (previous?.active) {
          if (active && previous.scope === 'selected' && previous.collections.length === 1 &&
              previous.collections[0] === requested.collections[0] && active.scope === 'selected' && active.collections.length === 1 &&
              active.collections[0] === requested.collections[0] && previous.canDelegate === input.canDelegate) {
            return jsonResponse({ authorization: previous });
          }
          deny('This email already has an authorization. Review it in Access & Sharing before changing its permissions.', 409);
        }
      }
      if (previous && !manager.admin &&
        (previous.authorizer !== manager.email || (active && previous.parentId !== manager.grantId))) {
        deny('This email is already managed by another authorizer.', 409);
      }
      const grant = {
        id: active ? previous.id : randomUUID(),
        email,
        authorizer: active ? previous.authorizer : manager.email,
        parentId: active ? previous.parentId : (manager.admin ? null : manager.grantId),
        createdAt: active ? previous.createdAt : now(),
        active: true,
        canDelegate: input.canDelegate,
        ...requested
      };
      const result = await grants.setJSON(key, grant, existing ? { onlyIfMatch: existing.etag } : { onlyIfNew: true });
      if (!result.modified) deny('Authorization changed. Please retry.', 409);
      await log(event, active ? 'authorization_updated' : 'authorization_granted', manager.email, {
        targetEmail: email, scope: grant.scope, collections: grant.collections, canDelegate: grant.canDelegate
      });
      return jsonResponse({ authorization: grant });
    },

    async 'authorizations.revoke'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview) deny('Preview mode cannot change authorizations.');
      const email = cleanEmail(input.email);
      if (!validEmail(email)) deny('Invalid email.', 400);
      const key = emailKey(email);
      const existing = await grants.getWithMetadata(key, { type: 'json' });
      const grant = existing?.data;
      if (!grant?.active) deny('Authorization not found.', 404);
      if (!existing.etag) deny('Authorization cannot be safely updated. Please retry.', 503);
      if (!manager.admin && (grant.authorizer !== manager.email || grant.parentId !== manager.grantId)) deny();
      const result = await grants.setJSON(key, { ...grant, active: false, revokedAt: now() }, { onlyIfMatch: existing.etag });
      if (!result.modified) deny('Authorization changed. Please retry.', 409);
      await log(event, 'authorization_revoked', manager.email, { targetEmail: email });
      return jsonResponse({ ok: true });
    },

    async 'activity.list'(event, input, admin) {
      if (!admin) deny();
      const { page = 1, pageSize = 25, sortBy = 'date', sortOrder = 'desc',
        user = '', activity = '', query = '', from = null, to = null } = input;
      if (!Number.isSafeInteger(page) || page < 1 || ![25, 50, 100].includes(pageSize) ||
          !['date', 'user'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder) ||
          typeof user !== 'string' || user.length > 254 || typeof activity !== 'string' || activity.length > 100 ||
          typeof query !== 'string' || query.length > 200 ||
          (from !== null && (!Number.isSafeInteger(from) || from < 0)) ||
          (to !== null && (!Number.isSafeInteger(to) || to < 0)) ||
          (from !== null && to !== null && from >= to)) deny('Invalid activity filters.', 400);
      const { blobs } = await events.list();
      const rows = [];
      for (let index = 0; index < blobs.length; index += 25) {
        const batch = blobs.slice(index, index + 25);
        const records = await Promise.all(batch.map(({ key }) => read(events, key)));
        records.forEach((record, offset) => { if (record) rows.push({ key: batch[offset].key, event: record }); });
      }
      const emails = [...new Set(rows.map(({ event: entry }) => entry.email)
        .filter((email) => typeof email === 'string' && /^[^\s@]+@primelinedist\.com$/i.test(email)))];
      const profileNames = new Map();
      for (let index = 0; index < emails.length; index += 25) {
        const batch = emails.slice(index, index + 25);
        const profiles = await Promise.all(batch.map((email) => getProfile(email)));
        profiles.forEach((profile, offset) => { if (profile?.fullName) profileNames.set(batch[offset], profile.fullName); });
      }
      const nameOf = (entry) => [entry.userName, entry.fullName, entry.name, profileNames.get(entry.email)]
        .find((value) => typeof value === 'string' && value.trim()) || '';
      const identityOf = (entry) => typeof entry.email === 'string' && entry.email ? entry.email : nameOf(entry);
      const users = new Map();
      const types = new Set();
      for (const { event: entry } of rows) {
        const identity = identityOf(entry);
        if (identity) {
          const previous = users.get(identity);
          users.set(identity, { value: identity, name: nameOf(entry) || previous?.name || identity });
        }
        if (typeof entry.type === 'string' && entry.type) types.add(entry.type);
      }
      const search = query.trim().toLowerCase();
      const matched = rows.filter(({ event: entry }) => {
        const time = Number.isFinite(entry.time) ? entry.time : 0;
        if (user && identityOf(entry).toLowerCase() !== user.toLowerCase()) return false;
        if (activity && entry.type !== activity) return false;
        if ((from !== null && time < from) || (to !== null && time >= to)) return false;
        return !search || [nameOf(entry), entry.email, entry.targetEmail, entry.collectionName, entry.assetName]
          .some((value) => typeof value === 'string' && value.toLowerCase().includes(search));
      });
      matched.sort((a, b) => {
        const first = sortBy === 'user'
          ? (nameOf(a.event) || identityOf(a.event)).localeCompare(nameOf(b.event) || identityOf(b.event), 'en', { sensitivity: 'base' })
          : (Number(a.event.time) || 0) - (Number(b.event.time) || 0);
        const ordered = sortOrder === 'asc' ? first : -first;
        return ordered || (Number(b.event.time) || 0) - (Number(a.event.time) || 0) || b.key.localeCompare(a.key);
      });
      const total = matched.length;
      const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
      return jsonResponse({
        events: matched.slice((currentPage - 1) * pageSize, currentPage * pageSize)
          .map(({ event: entry }) => ({ ...entry, userName: nameOf(entry) || undefined })),
        total, page: currentPage, pageSize,
        users: [...users.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
        activities: [...types].sort()
      });
    },

    async 'activity.admin_auth'(event, input, admin) {
      if (!admin) deny();
      await log(event, 'admin_authentication', ADMIN_EMAIL);
      return jsonResponse({ ok: true });
    },

    async 'share.create'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview || manager.sharedLink) deny();
      const { collections } = normalizeScope({ scope: 'selected', collections: [input.collectionId] }, manager);
      const emails = Array.isArray(input.emails) ? [...new Set(input.emails.map(cleanEmail))] : [];
      if (emails.length > 50 || emails.some((email) => !validEmail(email))) deny('Enter valid recipient emails.', 400);
      const raw = token();
      const id = hashValue(raw);
      const record = { id, collectionId: collections[0], collectionName: String(input.collectionName || '').slice(0, 250),
        emails, authorizer: manager.email, grantId: manager.admin ? null : manager.grantId, active: true, createdAt: now() };
      const saved = await previews.setJSON(`share:${id}`, record, { onlyIfNew: true });
      if (saved?.modified !== true) deny('The link could not be saved. Please try again.', 503);
      try {
        await log(event, 'collection_link_created', manager.email, { collectionId: record.collectionId, collectionName: record.collectionName, linkId: id });
      } catch (error) { console.error('DAM share activity could not be recorded.', error); }
      return jsonResponse({ token: raw });
    },

    async 'share.list'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview) return jsonResponse({ links: [] });
      const records = await listRecords(previews, 'share:');
      const visible = records.filter((row) => manager.admin || (row.authorizer === manager.email && row.grantId === manager.grantId));
      const links = await Promise.all(visible.map(async (row) => ({ ...row, effective: await shareAllowed(row) })));
      return jsonResponse({ links: links.sort((a, b) => b.createdAt - a.createdAt) });
    },

    async 'share.revoke'(event, input, admin) {
      const manager = await requireManager(event, admin);
      if (manager.preview || typeof input.id !== 'string' || !TOKEN_PATTERN.test(input.id)) deny();
      const key = `share:${input.id}`;
      const record = await previews.getWithMetadata(key, { type: 'json' });
      if (!record?.data || !record.etag) deny('Link not found.', 404);
      const row = record.data;
      if (!manager.admin && (row.authorizer !== manager.email || row.grantId !== manager.grantId)) deny();
      const result = await previews.setJSON(key, { ...row, active: false }, { onlyIfMatch: record.etag });
      if (!result.modified) deny('Link changed. Please retry.', 409);
      await log(event, 'collection_link_revoked', manager.email, { collectionId: row.collectionId, collectionName: row.collectionName, linkId: row.id });
      return jsonResponse({ ok: true });
    },

    async 'share.redeem'(event, input) {
      if (typeof input.token !== 'string' || !TOKEN_PATTERN.test(input.token)) deny('Shared link is invalid or revoked.', 401);
      const id = hashValue(input.token);
      const record = await read(previews, `share:${id}`);
      if (!await shareAllowed(record)) deny('Shared link is invalid or revoked.', 401);
      const cookie = await issueSession({ sharedLinkId: id });
      try {
        await log(event, 'collection_link_opened', 'Shared link', { collectionId: record.collectionId, collectionName: record.collectionName, linkId: id });
      } catch (error) { console.error('DAM share activity could not be recorded.', error); }
      return jsonResponse({ authenticated: true, collectionId: record.collectionId }, 200, [cookie]);
    },

    async 'preview.create'(event, input, admin) {
      if (!admin) deny();
      if (!['visitor', 'delegator'].includes(input.role)) deny('Invalid preview role.', 400);
      const collectionId = input.collectionId;
      if (collectionId !== undefined && (typeof collectionId !== 'string' || !UUID_PATTERN.test(collectionId))) deny('Invalid Collection.', 400);
      const raw = token();
      await previews.setJSON(`preview:${hashValue(raw)}`, {
        canDelegate: input.role === 'delegator', ...(collectionId ? { collectionId } : {}),
        expiresAt: now() + PREVIEW_SECONDS * 1000, used: false
      });
      return jsonResponse({ token: raw, expiresIn: PREVIEW_SECONDS });
    },

    async 'preview.redeem'(event, input) {
      if (typeof input.token !== 'string' || !TOKEN_PATTERN.test(input.token)) deny('Preview link is invalid or expired.', 401);
      const key = `preview:${hashValue(input.token)}`;
      const record = await previews.getWithMetadata(key, { type: 'json' });
      if (!record?.data || record.data.used || record.data.expiresAt <= now() || !record.etag) {
        deny('Preview link is invalid or expired.', 401);
      }
      const result = await previews.setJSON(key, { ...record.data, used: true }, { onlyIfMatch: record.etag });
      if (!result.modified) deny('Preview link is invalid or expired.', 401);
      const cookie = await issueSession({ preview: true, canDelegate: record.data.canDelegate,
        ...(record.data.collectionId ? { collectionId: record.data.collectionId } : {}) }, PREVIEW_SECONDS);
      return jsonResponse({ authenticated: true }, 200, [cookie]);
    }
  };

  return { actions, effectiveGrant, visitorSession, requireVisitor, log };
};

export const sendVisitorCode = async (email, code) => {
  if (!process.env.RESEND_API_KEY) throw new Error('Resend is not configured.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'info@primelinedist.com', to: [email], subject: 'Your Prime Line DAM access code',
      text: `Your Prime Line DAM access code is ${code}. It expires in 30 minutes and can only be used once.`,
      html: `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7f6f2;font-family:Arial,Helvetica,sans-serif;color:#17284d;">
          <tr><td align="center" style="padding:40px 18px;">
            <!--[if mso]><table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border:1px solid #e7e3dc;">
              <tr><td align="center" style="padding:28px 24px;border-bottom:1px solid #eeeae3;">
                <img src="https://primelinehome.netlify.app/images/Logo1500.png" width="180" alt="Prime Line" style="display:block;width:180px;max-width:100%;height:auto;">
              </td></tr>
              <tr><td align="center" style="padding:38px 28px;">
                <div style="color:#c4933b;font-size:11px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">Digital Asset Management</div>
                <h1 style="margin:14px 0;color:#17284d;font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:400;">Prime Line DAM — Access Code</h1>
                <p style="margin:0 0 24px;color:#737984;font-size:14px;line-height:1.6;">Use the following verification code to access Prime Line DAM.</p>
                <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                  <td align="center" style="padding:14px 22px;border:1px solid #d9dce1;color:#17284d;font-family:Georgia,'Times New Roman',serif;font-size:34px;letter-spacing:8px;line-height:1.2;">${code}</td>
                </tr></table>
                <p style="margin:24px 0 0;color:#737984;font-size:12px;line-height:1.5;">This code expires in 30 minutes and can only be used once.</p>
              </td></tr>
              <tr><td align="center" style="padding:18px 24px;border-top:1px solid #eeeae3;color:#737984;font-size:11px;line-height:1.5;">
                Prime Line<br>Importers of Selected Specialty Foods<br><br>
                If you did not request this code, you can safely ignore this email.
              </td></tr>
            </table>
            <!--[if mso]></td></tr></table><![endif]-->
          </td></tr>
        </table>
      `
    })
  });
  if (!response.ok) throw new Error(`Resend returned ${response.status}.`);
};

export const createAccessHandler = ({ access, getAdminSession }) => async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const { payload, error } = parseJsonBody(event, 128 * 1024);
  if (error || typeof payload.action !== 'string') return jsonResponse({ error: 'Invalid request.' }, 400);
  try {
    const action = Object.hasOwn(access.actions, payload.action) && access.actions[payload.action];
    if (!action) return jsonResponse({ error: 'Unknown action.' }, 404);
    const visitor = await access.visitorSession(event);
    const admin = visitor?.preview ? false : Boolean(await getAdminSession(event));
    return await action(event, payload, admin);
  } catch (caught) {
    if (caught instanceof AccessError) return jsonResponse({ error: caught.message }, caught.status);
    console.error('DAM access request failed.', caught);
    return jsonResponse({ error: 'The service is temporarily unavailable.' }, 503);
  }
};
