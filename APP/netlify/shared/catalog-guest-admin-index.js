import { createId, getStore } from './catalog-guest-access.js';

const INDEX_STORE = 'prime-line-guest-admin-index';
const REVISION_KEY = 'revision';
const SNAPSHOT_KEY = 'snapshot';
const MAX_INDEX_AGE_MS = 60 * 1000;
export const INDEX_VERSION = 2;

export const getGuestAdminIndexStore = () => getStore(INDEX_STORE);

const currentRevision = async (store) => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const record = await store.getWithMetadata(REVISION_KEY, { type: 'json' });
    if (record?.etag && typeof record.data?.revision === 'string') return record;
    if (record) throw new Error('Guest index revision is invalid.');
    const revision = createId();
    const created = await store.setJSON(REVISION_KEY, { revision }, { onlyIfNew: true });
    if (created.modified && created.etag) return { data: { revision }, etag: created.etag };
  }
  throw new Error('Guest index revision could not be initialized.');
};

export const invalidateGuestAdminIndex = async (dependencies = {}) => {
  const store = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = await currentRevision(store);
    const changed = await store.setJSON(REVISION_KEY, { revision: createId() }, { onlyIfMatch: current.etag });
    if (changed.modified) return;
  }
  throw new Error('Guest index invalidation conflicted repeatedly.');
};

export const tryInvalidateGuestAdminIndex = async (dependencies = {}) => {
  try {
    await invalidateGuestAdminIndex(dependencies);
  } catch (error) {
    console.error('Catalog guest index could not be invalidated; it will be rebuilt on reload or expiry.', error);
  }
};

export const loadGuestAdminIndex = async (buildRows, dependencies = {}, refresh = false) => {
  const store = await (dependencies.getGuestAdminIndexStore || getGuestAdminIndexStore)();
  const now = dependencies.now || Date.now;
  for (let attempt = 0; attempt < 5; attempt++) {
    const before = await currentRevision(store);
    if (!refresh) {
      const snapshot = await store.get(SNAPSHOT_KEY, { type: 'json' });
      if (snapshot?.version === INDEX_VERSION && typeof snapshot.id === 'string' &&
          snapshot.revision === before.data.revision && Array.isArray(snapshot.rows) &&
          Number.isFinite(snapshot.builtAt) && snapshot.builtAt <= now() &&
          now() - snapshot.builtAt < MAX_INDEX_AGE_MS) {
        return snapshot;
      }
    }
    const builtAt = now();
    const rows = await buildRows(builtAt);
    const after = await currentRevision(store);
    if (after.data.revision !== before.data.revision) continue;
    const snapshot = { version: INDEX_VERSION, id: createId(), revision: after.data.revision, builtAt, rows };
    await store.setJSON(SNAPSHOT_KEY, snapshot);
    return snapshot;
  }
  throw new Error('Guest access changed while the index was being rebuilt.');
};
