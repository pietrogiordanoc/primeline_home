import { randomUUID } from 'node:crypto';

export const DAM_BUCKET = 'DAM';
export const DAM_PREFIX = 'dam/';
export const MAX_FILE_BYTES = 5 * 1024 * 1024 * 1024;
export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;
const INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const PREVIEW_URL_SECONDS = 60 * 60;
const VIEW_URL_SECONDS = 10 * 60;
const DOWNLOAD_URL_SECONDS = 60;
const READ_CONCURRENCY = 25;
const COLLECTION_FIELDS = ['name', 'category', 'description', 'status', 'internalNote', 'sharedNote'];
const DEFAULT_CATEGORIES = [
  'Brand', 'Product', 'Label Design', 'Packaging', 'Truck Wrap', 'Logo', 'Catalog', 'Campaign', 'Other'
];

export class DamError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const fail = (message, status) => { throw new DamError(message, status); };

const text = (value, max, { required = false, label = 'Value' } = {}) => {
  const clean = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
  if (required && !clean) fail(`${label} is required.`);
  if (clean.length > max) fail(`${label} is too long.`);
  return clean;
};

const validName = (value, label = 'Name') => {
  const name = text(value, 200, { required: true, label });
  if (/[\\/\u0000-\u001f]/.test(name) || name === '.' || name === '..') fail(`${label} contains invalid characters.`);
  return name;
};

const isZip = (name) => typeof name === 'string' && /\.zip$/i.test(name);

const safeObjectName = (name) => {
  const clean = name.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-120);
  return clean || 'file';
};

export const mapLimit = async (items, limit, worker) => {
  const results = new Array(items.length);
  let index = 0;
  const run = async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await worker(items[current], current);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
};

export const folderDownloadManifest = (rows, collectionId, folderId) => {
  const ready = rows.filter((item) => item?.collectionId === collectionId &&
    item.status === 'ready' && ['file', 'folder'].includes(item.type));
  const folder = ready.find((item) => item.id === folderId && item.type === 'folder');
  if (!folder) fail('Folder not found.', 404);
  const children = new Map();
  for (const item of ready) {
    if (!children.has(item.parentId)) children.set(item.parentId, []);
    children.get(item.parentId).push(item);
  }
  const entries = [];
  const pending = [{ item: folder, prefix: '' }];
  const visited = new Set();
  while (pending.length) {
    const { item, prefix } = pending.pop();
    if (visited.has(item.id)) fail('Folder structure is invalid.', 409);
    visited.add(item.id);
    if (validName(item.name) !== item.name) fail('Folder contains an invalid name.', 409);
    const path = `${prefix}${item.name}`;
    if (item.type === 'file') {
      if (!Number.isSafeInteger(item.size) || item.size < 0) fail('File size is unavailable.', 409);
      entries.push({ id: item.id, type: item.type, path, size: item.size });
    } else {
      entries.push({ id: item.id, type: item.type, path: `${path}/` });
      for (const child of children.get(item.id) || []) pending.push({ item: child, prefix: `${path}/` });
    }
  }
  return { name: folder.name, entries };
};

export const createDam = ({ stores, storage, supabaseUrl, now = () => Date.now() }) => {
  const { collections, assets, settings, groups } = stores;

  const readAll = async (store, prefix) => {
    const { blobs } = await store.list(prefix ? { prefix } : undefined);
    const rows = await mapLimit(blobs, READ_CONCURRENCY, (blob) => store.get(blob.key, { type: 'json' }));
    return rows.filter(Boolean);
  };

  const assetKey = (collectionId, id) => `${collectionId}/${id}`;
  const listAssets = (collectionId) => readAll(assets, `${collectionId}/`);
  const saveAsset = (asset) => assets.setJSON(assetKey(asset.collectionId, asset.id), asset);
  const previewPath = (asset) => asset.thumbPath ||
    (asset.type === 'file' && !/\.(?:psd|ai|cdr)$/i.test(asset.name || '') &&
      /^image\/(png|jpe?g|webp|gif|svg\+xml)$/i.test(asset.mime || '') && asset.size <= INLINE_IMAGE_BYTES
      ? asset.path : null);

  const getCollection = async (id) => {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) fail('Collection not found.', 404);
    const collection = await collections.get(id, { type: 'json' });
    return collection || fail('Collection not found.', 404);
  };

  const getGroup = async (id) => {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) fail('Group not found.', 404);
    return await groups.get(id, { type: 'json' }) || fail('Group not found.', 404);
  };

  const getAsset = async (collectionId, id) => {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) fail('Item not found.', 404);
    const asset = await assets.get(assetKey(collectionId, id), { type: 'json' });
    return asset || fail('Item not found.', 404);
  };

  const removeObjects = async (paths) => {
    const unique = [...new Set(paths.filter((path) => typeof path === 'string' && path.startsWith(DAM_PREFIX)))];
    for (let index = 0; index < unique.length; index += 100) {
      const { error } = await storage.remove(unique.slice(index, index + 100));
      if (error) throw new DamError('Files could not be removed from storage.', 502);
    }
  };

  const objectInfo = async (path) => {
    const { data, error } = await storage.info(path);
    if (error) {
      if (Number(error.status) === 404 || Number(error.statusCode) === 404) return null;
      throw new DamError('Storage could not be checked. Please try again.', 502);
    }
    return data;
  };

  const signMany = async (paths, seconds) => {
    const unique = [...new Set(paths.filter(Boolean))];
    const urls = new Map();
    if (!unique.length) return urls;
    const { data, error } = await storage.createSignedUrls(unique, seconds);
    if (error) throw new DamError('Preview links could not be created.', 502);
    for (const entry of data || []) if (entry.signedUrl && !entry.error) urls.set(entry.path, entry.signedUrl);
    return urls;
  };

  const uploadTicket = async (path) => {
    const { data, error } = await storage.createSignedUploadUrl(path, { upsert: true });
    if (error || !data?.token) throw new DamError('Upload could not be authorized.', 502);
    return {
      token: data.token,
      path,
      bucket: DAM_BUCKET,
      endpoint: `${supabaseUrl.replace(/\/$/, '')}/storage/v1/upload/resumable/sign`
    };
  };

  const loadSettings = async () => {
    const saved = (await settings.get('general', { type: 'json' })) || {};
    return {
      planCapacityGb: Number.isFinite(saved.planCapacityGb) && saved.planCapacityGb > 0 ? saved.planCapacityGb : 100,
      categories: Array.isArray(saved.categories) && saved.categories.length ? saved.categories : DEFAULT_CATEGORIES
    };
  };

  const collectionView = (collection, assetRows, urls) => {
    const files = assetRows.filter((asset) => asset.type === 'file' && asset.status === 'ready');
    return {
      ...collection,
      coverUrl: collection.coverPath ? urls.get(collection.coverPath) || null : null,
      logoUrl: collection.logoPath ? urls.get(collection.logoPath) || null : null,
      coverAvailable: Boolean(collection.coverPath),
      logoAvailable: Boolean(collection.logoPath),
      fileCount: files.length,
      totalBytes: files.reduce((sum, asset) => sum + (asset.size || 0), 0)
    };
  };

  const actions = {
    async bootstrap({ deferPreviews = false } = {}) {
      const [rows, saved, groupRows, rootOrder] = await Promise.all([
        readAll(collections), loadSettings(), readAll(groups), settings.get('root-order', { type: 'json' })
      ]);
      rows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      groupRows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const perCollection = await mapLimit(rows, 4, (collection) => listAssets(collection.id));
      const urls = deferPreviews ? new Map() : await signMany(rows.flatMap((c) => [c.coverPath, c.logoPath]), PREVIEW_URL_SECONDS);
      const views = rows.map((collection, index) => collectionView(collection, perCollection[index], urls));
      return {
        collections: views,
        groups: groupRows,
        rootOrder: Array.isArray(rootOrder) ? rootOrder : [],
        settings: saved,
        usage: {
          files: views.reduce((sum, c) => sum + c.fileCount, 0),
          bytes: views.reduce((sum, c) => sum + c.totalBytes, 0)
        }
      };
    },

    async 'settings.save'({ planCapacityGb, categories }) {
      const current = await loadSettings();
      const next = { ...current };
      if (planCapacityGb !== undefined) {
        const value = Number(planCapacityGb);
        if (!Number.isFinite(value) || value <= 0 || value > 100000) fail('Capacity must be a positive number.');
        next.planCapacityGb = value;
      }
      if (categories !== undefined) {
        if (!Array.isArray(categories) || categories.length > 50) fail('Invalid categories.');
        next.categories = [...new Set(categories.map((c) => text(c, 60, { required: true, label: 'Category' })))];
      }
      await settings.setJSON('general', next);
      return { settings: next };
    },

    async 'group.save'(input) {
      const timestamp = now();
      let group;
      let creating = false;
      if (input.id) {
        group = await getGroup(input.id);
      } else {
        if (input.createId && !/^[0-9a-f-]{36}$/i.test(input.createId)) fail('Invalid group ID.');
        const id = input.createId || randomUUID();
        group = await groups.get(id, { type: 'json' });
        if (!group) {
          creating = true;
          group = { id, createdAt: timestamp, order: timestamp };
        }
      }
      const name = text(input.name ?? group.name, 120, { required: true, label: 'Name' });
      const description = text(input.description ?? group.description, 2000);
      let backgroundColor = input.backgroundColor ?? group.backgroundColor ?? '#ffffff';
      if (typeof backgroundColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(backgroundColor)) fail('Invalid background color.');
      backgroundColor = backgroundColor.toLowerCase();
      let image = group.image || null;
      if (input.image !== undefined) {
        image = input.image;
        if (image !== null) {
          if (typeof image !== 'string' || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) fail('Invalid group image.');
          const bytes = Buffer.from(image.slice('data:image/webp;base64,'.length), 'base64');
          if (bytes.length > 256 * 1024 || bytes.length < 12 ||
              bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') fail('Invalid group image.');
        }
      }
      Object.assign(group, { name, description, image, backgroundColor, updatedAt: timestamp });
      const result = await groups.setJSON(group.id, group, creating ? { onlyIfNew: true } : undefined);
      if (result?.modified === false) fail('Group could not be saved. Please retry.', 409);
      return { group };
    },

    async 'group.reorder'({ ids }) {
      if (!Array.isArray(ids) || ids.length > 1000 || new Set(ids).size !== ids.length) fail('Invalid order.');
      await mapLimit(ids, READ_CONCURRENCY, async (id, index) => {
        const group = await getGroup(id);
        if (group.order !== index) await groups.setJSON(id, { ...group, order: index });
      });
      return { ok: true };
    },

    async 'layout.reorder'({ entries }) {
      if (!Array.isArray(entries) || entries.length > 2000 ||
          entries.some((entry) => !entry || !['group', 'collection'].includes(entry.type) || typeof entry.id !== 'string')) fail('Invalid order.');
      const keys = entries.map((entry) => `${entry.type}:${entry.id}`);
      if (new Set(keys).size !== keys.length) fail('Invalid order.');
      const [groupRows, collectionRows] = await Promise.all([readAll(groups), readAll(collections)]);
      const groupIds = new Set(groupRows.map((group) => group.id));
      const current = new Set([
        ...groupRows.map((group) => `group:${group.id}`),
        ...collectionRows.filter((collection) => !groupIds.has(collection.groupId)).map((collection) => `collection:${collection.id}`)
      ]);
      if (keys.length !== current.size || keys.some((key) => !current.has(key))) fail('The layout changed. Please refresh and try again.', 409);
      await settings.setJSON('root-order', entries.map(({ type, id }) => ({ type, id })));
      return { ok: true };
    },

    async 'group.delete'({ id }) {
      await getGroup(id);
      const rows = await readAll(collections);
      await mapLimit(rows.filter((collection) => collection.groupId === id), READ_CONCURRENCY,
        (collection) => collections.setJSON(collection.id, { ...collection, groupId: null }));
      await groups.delete(id);
      return { ok: true };
    },

    async 'collection.save'(input) {
      const timestamp = now();
      let collection;
      let creating = false;
      if (input.id) {
        collection = await getCollection(input.id);
      } else {
        if (input.createId && !/^[0-9a-f-]{36}$/i.test(input.createId)) fail('Invalid collection ID.');
        const id = input.createId || randomUUID();
        collection = await collections.get(id, { type: 'json' });
        if (!collection) {
          creating = true;
          collection = { id, status: 'draft', createdAt: timestamp, order: timestamp };
        }
      }
      const next = {
        name: text(input.name ?? collection.name, 120, { required: true, label: 'Name' }),
        category: text(input.category ?? collection.category, 60),
        description: text(input.description ?? collection.description, 2000),
        internalNote: text(input.internalNote ?? collection.internalNote, 5000),
        sharedNote: text(input.sharedNote ?? collection.sharedNote, 5000),
        status: input.status ?? collection.status
      };
      if (!['draft', 'published'].includes(next.status)) fail('Invalid status.');
      if (input.groupId !== undefined) {
        if (input.groupId !== null) await getGroup(input.groupId);
        collection.groupId = input.groupId;
      }
      for (const field of COLLECTION_FIELDS) collection[field] = next[field];
      collection.updatedAt = timestamp;
      const result = await collections.setJSON(collection.id, collection, creating ? { onlyIfNew: true } : undefined);
      if (result?.modified === false) fail('Collection could not be saved. Please retry.', 409);
      return { collection };
    },

    async 'collection.move'({ id, groupId }) {
      await getCollection(id);
      if (groupId !== null) await getGroup(groupId);
      const record = await collections.getWithMetadata(id, { type: 'json' });
      if (!record?.data) fail('Collection not found.', 404);
      if ((record.data.groupId || null) === groupId) return { collection: record.data };
      if (!record.etag) fail('Collection could not be safely moved.', 503);
      const collection = { ...record.data, groupId, updatedAt: now() };
      const result = await collections.setJSON(id, collection, { onlyIfMatch: record.etag });
      if (result?.modified !== true) fail('Collection changed. Please refresh and try again.', 409);
      return { collection };
    },

    async 'collection.reorder'({ ids }) {
      if (!Array.isArray(ids) || ids.length > 1000 || new Set(ids).size !== ids.length) fail('Invalid order.');
      await Promise.all(ids.map((id) => getCollection(id)));
      await mapLimit(ids, READ_CONCURRENCY, async (id, index) => {
        const collection = await getCollection(id);
        if (collection.order !== index) await collections.setJSON(id, { ...collection, order: index });
      });
      return { ok: true };
    },

    async 'collection.delete'({ id }) {
      const collection = await getCollection(id);
      const rows = await listAssets(collection.id);
      await removeObjects([
        collection.coverPath,
        collection.logoPath,
        ...(collection.pendingPreviews || []),
        ...rows.flatMap((asset) => [asset.path, asset.thumbPath, asset.pendingPath])
      ]);
      await mapLimit(rows, READ_CONCURRENCY, (asset) => assets.delete(assetKey(asset.collectionId, asset.id)));
      await collections.delete(collection.id);
      return { ok: true };
    },

    async 'asset.list'({ collectionId, deferPreviews = false }) {
      const collection = await getCollection(collectionId);
      const rows = (await listAssets(collection.id)).filter((asset) => asset.status === 'ready');
      const urls = deferPreviews ? new Map() : await signMany(rows.map(previewPath), PREVIEW_URL_SECONDS);
      const items = rows.map((asset) => {
        const { pendingPath, uploadKey, ...visible } = asset;
        return { ...visible, thumbAvailable: Boolean(previewPath(asset)), thumbUrl: urls.get(previewPath(asset)) || null };
      });
      const urlsForCollection = deferPreviews ? new Map() : await signMany([collection.coverPath, collection.logoPath], PREVIEW_URL_SECONDS);
      return { items, collection: collectionView(collection, rows, urlsForCollection), previewExpiresIn: PREVIEW_URL_SECONDS };
    },

    async 'preview.sign'({ collectionId, kind, assetId }) {
      const collection = await getCollection(collectionId);
      let path;
      if (kind === 'cover' || kind === 'logo') path = collection[`${kind}Path`];
      else if (kind === 'thumb') {
        const asset = await getAsset(collection.id, assetId);
        if (asset.collectionId !== collection.id || asset.status !== 'ready' || asset.type !== 'file') fail('Preview not found.', 404);
        path = previewPath(asset);
      } else fail('Invalid preview type.', 400);
      if (typeof path !== 'string' || !path.startsWith(`${DAM_PREFIX}${collection.id}/`) || path.includes('..')) fail('Preview not found.', 404);
      const { data, error } = await storage.createSignedUrl(path, PREVIEW_URL_SECONDS);
      if (error || !data?.signedUrl) fail('Preview link could not be created.', 502);
      return { url: data.signedUrl, expiresIn: PREVIEW_URL_SECONDS };
    },

    async 'folder.ensure'({ collectionId, parentId = null, paths }) {
      const collection = await getCollection(collectionId);
      if (!Array.isArray(paths) || !paths.length || paths.length > 2000) fail('Invalid folder list.');
      const rows = await listAssets(collection.id);
      if (parentId && !rows.some((asset) => asset.id === parentId && asset.type === 'folder')) fail('Folder not found.', 404);
      const folders = rows.filter((asset) => asset.type === 'folder');
      const result = {};
      for (const path of paths) {
        const segments = String(path).split('/').filter(Boolean).map((segment) => validName(segment, 'Folder name'));
        if (!segments.length) fail('Invalid folder path.');
        let current = parentId;
        for (const segment of segments) {
          let folder = folders.find((item) => item.parentId === current && item.name === segment);
          if (!folder) {
            const timestamp = now();
            folder = {
              id: randomUUID(), collectionId: collection.id, parentId: current, type: 'folder',
              name: segment, status: 'ready', createdAt: timestamp, updatedAt: timestamp
            };
            await saveAsset(folder);
            folders.push(folder);
          }
          current = folder.id;
        }
        result[path] = current;
      }
      return { folders: result };
    },

    async 'upload.init'({ collectionId, parentId = null, name, size, mime, uploadKey, replaceId }) {
      const collection = await getCollection(collectionId);
      const fileName = validName(name, 'File name');
      if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) fail('Invalid file size or file exceeds the 5 GB limit.');
      const rows = await listAssets(collection.id);
      if (parentId && !rows.some((asset) => asset.id === parentId && asset.type === 'folder' && asset.status === 'ready')) {
        fail('Folder not found.', 404);
      }
      const contentType = text(mime, 150) || 'application/octet-stream';
      const key = text(uploadKey, 300);
      const timestamp = now();

      if (replaceId) {
        const asset = await getAsset(collection.id, replaceId);
        if (asset.type !== 'file') fail('Only files can be replaced.');
        const pendingPath = `${DAM_PREFIX}${collection.id}/${asset.id}/${randomUUID().slice(0, 8)}-${safeObjectName(fileName)}`;
        if (asset.pendingPath) await removeObjects([asset.pendingPath]);
        await saveAsset({
          ...asset, pendingPath, pendingName: fileName, pendingSize: size, pendingMime: contentType, updatedAt: timestamp
        });
        return { assetId: asset.id, ...(await uploadTicket(pendingPath)) };
      }

      let asset = key
        ? rows.find((item) => item.status === 'uploading' && item.uploadKey === key && item.parentId === parentId)
        : null;
      if (!asset) {
        const siblings = new Set(rows.filter((item) => item.parentId === parentId).map((item) => item.name.toLowerCase()));
        let finalName = fileName;
        const dot = fileName.lastIndexOf('.');
        const base = dot > 0 ? fileName.slice(0, dot) : fileName;
        const ext = dot > 0 ? fileName.slice(dot) : '';
        for (let copy = 2; siblings.has(finalName.toLowerCase()); copy += 1) finalName = `${base} (${copy})${ext}`;
        const id = randomUUID();
        asset = {
          id, collectionId: collection.id, parentId, type: 'file', name: finalName, size, mime: contentType,
          path: `${DAM_PREFIX}${collection.id}/${id}/${safeObjectName(fileName)}`,
          status: 'uploading', uploadKey: key, createdAt: timestamp, updatedAt: timestamp
        };
        await saveAsset(asset);
      }
      return { assetId: asset.id, name: asset.name, ...(await uploadTicket(asset.path)) };
    },

    async 'upload.complete'({ collectionId, assetId }) {
      const asset = await getAsset(collectionId, assetId);
      const replacing = asset.status === 'ready' && asset.pendingPath;
      if (asset.status !== 'uploading' && !replacing) fail('Upload is not in progress.', 409);
      const path = replacing ? asset.pendingPath : asset.path;
      const expected = replacing ? asset.pendingSize : asset.size;
      const info = await objectInfo(path);
      if (!info) fail('The file was not found in storage. Retry the upload.', 409);
      if (!Number.isSafeInteger(info.size)) fail('Stored file size could not be verified. Retry the upload.', 502);
      if (info.size !== expected) fail('Stored file size does not match. Retry the upload.', 409);
      const timestamp = now();
      if (replacing) {
        const previousPath = asset.path;
        const { pendingPath, pendingName, pendingSize, pendingMime, ...rest } = asset;
        const updated = { ...rest, path: pendingPath, name: pendingName, size: pendingSize, mime: pendingMime, updatedAt: timestamp };
        if (!isZip(updated.name)) delete updated.completeArtworkPackage;
        await saveAsset(updated);
        await removeObjects([previousPath]);
        return { asset: updated };
      }
      const { uploadKey, ...rest } = asset;
      const updated = { ...rest, status: 'ready', updatedAt: timestamp };
      await saveAsset(updated);
      return { asset: updated };
    },

    async 'upload.abort'({ collectionId, assetId }) {
      const asset = await getAsset(collectionId, assetId);
      if (asset.status === 'uploading') {
        await removeObjects([asset.path]);
        await assets.delete(assetKey(collectionId, assetId));
      } else if (asset.pendingPath) {
        await removeObjects([asset.pendingPath]);
        const { pendingPath, pendingName, pendingSize, pendingMime, ...rest } = asset;
        await saveAsset(rest);
      }
      return { ok: true };
    },

    async 'preview.init'({ collectionId, kind, uploadId }) {
      const collection = await getCollection(collectionId);
      if (!['cover', 'logo', 'thumb'].includes(kind)) fail('Invalid preview type.');
      if (uploadId && !/^[0-9a-f-]{36}$/i.test(uploadId)) fail('Invalid preview ID.');
      const path = `${DAM_PREFIX}${collection.id}/previews/${uploadId || randomUUID()}.webp`;
      const pending = collection.pendingPreviews || [];
      if (!pending.includes(path)) {
        collection.pendingPreviews = [...pending, path];
        await collections.setJSON(collection.id, collection);
      }
      return uploadTicket(path);
    },

    async 'preview.discard'({ collectionId, path }) {
      const collection = await getCollection(collectionId);
      if (typeof path !== 'string' || !path.startsWith(`${DAM_PREFIX}${collection.id}/previews/`) || path.includes('..')) {
        fail('Invalid preview path.');
      }
      const rows = await listAssets(collection.id);
      const referenced = collection.coverPath === path || collection.logoPath === path ||
        rows.some((asset) => asset.thumbPath === path);
      if (!referenced) await removeObjects([path]);
      collection.pendingPreviews = (collection.pendingPreviews || []).filter((pending) => pending !== path);
      await collections.setJSON(collection.id, collection);
      return { ok: true };
    },

    async 'preview.commit'({ collectionId, kind, path, assetId, clear = false, automatic = false, regenerate = false, sourcePath, expectedThumbPath }) {
      const collection = await getCollection(collectionId);
      if (!['cover', 'logo', 'thumb'].includes(kind)) fail('Invalid preview type.');
      if (typeof automatic !== 'boolean' || typeof regenerate !== 'boolean' ||
          ((automatic || regenerate) && kind !== 'thumb') || (automatic && (clear || regenerate)) ||
          (regenerate && expectedThumbPath !== null && typeof expectedThumbPath !== 'string')) fail('Invalid preview type.');
      let record;
      if (automatic || regenerate) {
        await getAsset(collection.id, assetId);
        record = await assets.getWithMetadata(assetKey(collection.id, assetId), { type: 'json' });
        if (!record?.data || record.data.type !== 'file' || record.data.status !== 'ready' ||
            record.data.path !== sourcePath ||
            (automatic ? Boolean(record.data.thumbPath) : (record.data.thumbPath || null) !== expectedThumbPath)) {
          return { skipped: true };
        }
        if (!record.etag) fail('Preview could not be safely saved.', 503);
      }
      const target = automatic || regenerate ? record.data : kind === 'thumb' ? await getAsset(collection.id, assetId) : collection;
      const field = kind === 'cover' ? 'coverPath' : kind === 'logo' ? 'logoPath' : 'thumbPath';
      const previous = target[field];
      if (clear) {
        delete target[field];
      } else {
        if (typeof path !== 'string' || !path.startsWith(`${DAM_PREFIX}${collection.id}/previews/`) || path.includes('..')) {
          fail('Invalid preview path.');
        }
        const info = await objectInfo(path);
        if (!info) fail('The preview was not found in storage.', 409);
        if (Number.isFinite(info.size) && info.size > MAX_PREVIEW_BYTES) {
          await removeObjects([path]);
          fail('Preview image is too large.');
        }
        target[field] = path;
      }
      target.updatedAt = now();
      if (automatic || regenerate) {
        const result = await assets.setJSON(assetKey(collection.id, assetId), target, { onlyIfMatch: record.etag });
        if (result?.modified !== true) return { skipped: true };
      } else if (kind === 'thumb') await saveAsset(target);
      collection.pendingPreviews = (collection.pendingPreviews || []).filter((pending) => pending !== path);
      if (previous && previous !== target[field] && !collection.pendingPreviews.includes(previous)) {
        collection.pendingPreviews.push(previous);
      }
      await collections.setJSON(collection.id, collection);
      if (previous && previous !== target[field]) {
        await removeObjects([previous]);
        collection.pendingPreviews = collection.pendingPreviews.filter((pending) => pending !== previous);
        await collections.setJSON(collection.id, collection);
      }
      return kind === 'thumb' ? { asset: target } : { collection: target };
    },

    async 'asset.update'({ collectionId, id, name, note, sharedNote, completeArtworkPackage }) {
      const asset = await getAsset(collectionId, id);
      if (name !== undefined) {
        const next = validName(name);
        const rows = await listAssets(collectionId);
        if (rows.some((item) => item.id !== id && item.parentId === asset.parentId && item.name.toLowerCase() === next.toLowerCase())) {
          fail('An item with that name already exists here.', 409);
        }
        asset.name = next;
        if (!isZip(next)) delete asset.completeArtworkPackage;
      }
      if (note !== undefined) asset.note = text(note, 5000);
      if (sharedNote !== undefined) asset.sharedNote = text(sharedNote, 5000);
      if (completeArtworkPackage !== undefined) {
        if (typeof completeArtworkPackage !== 'boolean') fail('Invalid artwork package setting.');
        if (completeArtworkPackage && (asset.type !== 'file' || asset.status !== 'ready' || !isZip(asset.name))) {
          fail('Only uploaded ZIP files can be marked as a Complete Artwork Package.');
        }
        if (completeArtworkPackage) asset.completeArtworkPackage = true;
        else delete asset.completeArtworkPackage;
      }
      asset.updatedAt = now();
      await saveAsset(asset);
      return { asset };
    },

    async 'asset.move'({ collectionId, ids, parentId = null }) {
      const collection = await getCollection(collectionId);
      if (!Array.isArray(ids) || !ids.length || ids.length > 500) fail('Invalid selection.');
      const rows = await listAssets(collection.id);
      const byId = new Map(rows.map((asset) => [asset.id, asset]));
      if (parentId && byId.get(parentId)?.type !== 'folder') fail('Destination folder not found.', 404);
      for (const id of ids) {
        const asset = byId.get(id);
        if (!asset) fail('Item not found.', 404);
        for (let cursor = parentId; cursor; cursor = byId.get(cursor)?.parentId) {
          if (cursor === id) fail('A folder cannot be moved into itself.');
        }
        const clash = rows.some((item) => item.id !== id && item.parentId === parentId && item.name.toLowerCase() === asset.name.toLowerCase());
        if (clash) fail(`"${asset.name}" already exists in the destination.`, 409);
        asset.parentId = parentId;
        asset.updatedAt = now();
        await saveAsset(asset);
      }
      return { ok: true };
    },

    async 'asset.delete'({ collectionId, ids }) {
      const collection = await getCollection(collectionId);
      if (!Array.isArray(ids) || !ids.length || ids.length > 500) fail('Invalid selection.');
      const rows = await listAssets(collection.id);
      const doomed = new Set(ids);
      let grew = true;
      while (grew) {
        grew = false;
        for (const asset of rows) {
          if (!doomed.has(asset.id) && asset.parentId && doomed.has(asset.parentId)) {
            doomed.add(asset.id);
            grew = true;
          }
        }
      }
      const victims = rows.filter((asset) => doomed.has(asset.id));
      await removeObjects(victims.flatMap((asset) => [asset.path, asset.thumbPath, asset.pendingPath]));
      await mapLimit(victims, READ_CONCURRENCY, (asset) => assets.delete(assetKey(collection.id, asset.id)));
      return { deleted: victims.length };
    },

    async 'folder.download'({ collectionId, id }) {
      const collection = await getCollection(collectionId);
      return folderDownloadManifest(await listAssets(collection.id), collection.id, id);
    },

    async 'asset.sign'({ collectionId, id, mode = 'view' }) {
      const asset = await getAsset(collectionId, id);
      if (asset.type !== 'file' || asset.status !== 'ready') fail('File not available.', 404);
      const download = mode === 'download';
      const { data, error } = await storage.createSignedUrl(
        asset.path,
        download ? DOWNLOAD_URL_SECONDS : VIEW_URL_SECONDS,
        download ? { download: asset.name } : undefined
      );
      if (error || !data?.signedUrl) fail('The file link could not be created.', 502);
      return { url: data.signedUrl, expiresIn: download ? DOWNLOAD_URL_SECONDS : VIEW_URL_SECONDS };
    }
  };

  return async (action, input) => {
    const run = Object.hasOwn(actions, action) ? actions[action] : null;
    if (!run) fail('Unknown action.', 404);
    return run(input || {});
  };
};

export const getDamStores = async () => {
  const { getStore } = await import('@netlify/blobs');
  const open = (name) => getStore({ name, consistency: 'strong' });
  return {
    collections: open('prime-line-dam-collections'),
    groups: open('prime-line-dam-groups'),
    assets: open('prime-line-dam-assets'),
    settings: open('prime-line-dam-settings')
  };
};

export const getDamStorage = async () => {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new DamError('Storage is not configured.', 503);
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  return { storage: client.storage.from(DAM_BUCKET), supabaseUrl: url };
};
