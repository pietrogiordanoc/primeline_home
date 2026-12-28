import { AccessError } from './dam-access.js';
import { jsonResponse, isSameOrigin, parseJsonBody } from './admin-auth.js';
import { DamError, folderDownloadManifest, mapLimit } from './dam.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE = /^image\/(png|jpe?g|webp|gif|svg\+xml)$/i;
const SIGN_SECONDS = 300;

export const createVisitorHandler = ({ access, stores, storage }) => async (event) => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!isSameOrigin(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const { payload, error } = parseJsonBody(event);
  if (error || typeof payload.action !== 'string') return jsonResponse({ error: 'Invalid request.' }, 400);
  try {
    const session = await access.requireVisitor(event);
    const canSee = (collection) => collection?.status === 'published' &&
      (session.scope === 'full' || session.collections.includes(collection.id));
    const collectionFor = async (id) => {
      if (typeof id !== 'string' || !ID.test(id)) throw new AccessError('Collection not found.', 404);
      const collection = await stores.collections.get(id, { type: 'json' });
      if (!canSee(collection)) throw new AccessError('Collection not found.', 404);
      return collection;
    };
    const safePath = (collection, path) => typeof path === 'string' &&
      path.startsWith(`dam/${collection.id}/`) && !path.includes('..');
    const sign = async (collection, path, download) => {
      if (!safePath(collection, path)) throw new AccessError('File not available.', 404);
      const { data, error: signingError } = await storage.createSignedUrl(
        path, SIGN_SECONDS, download ? { download } : undefined
      );
      if (signingError || !data?.signedUrl) throw new AccessError('The file link could not be created.', 502);
      return data.signedUrl;
    };
    const previewPath = (item) => item.thumbPath || (item.type === 'file' && !/\.(?:psd|ai|cdr)$/i.test(item.name || '') &&
      IMAGE.test(item.mime || '') && item.size <= 10 * 1024 * 1024 ? item.path : null);
    const collectionView = async (collection, deferPreviews = false) => ({
      id: collection.id, groupId: session.sharedLink ? null : collection.groupId || null, name: collection.name, category: collection.category,
      description: collection.description, sharedNote: collection.sharedNote, updatedAt: collection.updatedAt,
      logoAvailable: Boolean(collection.logoPath && safePath(collection, collection.logoPath)),
      coverAvailable: Boolean(collection.coverPath && safePath(collection, collection.coverPath)),
      logoUrl: !deferPreviews && collection.logoPath && safePath(collection, collection.logoPath) ? await sign(collection, collection.logoPath) : null,
      coverUrl: !deferPreviews && collection.coverPath && safePath(collection, collection.coverPath) ? await sign(collection, collection.coverPath) : null
    });

    if (payload.action === 'collections.list') {
      const rows = session.sharedLink ? await Promise.all(session.collections.map((id) => stores.collections.get(id, { type: 'json' }))) :
        await (async () => { const { blobs } = await stores.collections.list(); return Promise.all(blobs.map(({ key }) => stores.collections.get(key, { type: 'json' }))); })();
      const visible = rows.filter(canSee).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const groupIds = new Set(session.sharedLink ? [] : visible.map((collection) => collection.groupId).filter(Boolean));
      const groupRows = await Promise.all([...groupIds].map((id) => stores.groups.get(id, { type: 'json' })));
      const groups = groupRows.filter(Boolean).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map(({ id, name, description, image, backgroundColor }) => ({ id, name, description, image, backgroundColor }));
      const collections = await mapLimit(visible, 4, async (collection) => {
        const { blobs: assetBlobs } = await stores.assets.list({ prefix: `${collection.id}/` });
        const assets = await mapLimit(assetBlobs, 25, ({ key }) => stores.assets.get(key, { type: 'json' }));
        const files = assets.filter((asset) => asset?.collectionId === collection.id &&
          asset.type === 'file' && asset.status === 'ready');
        return { ...await collectionView(collection, payload.deferPreviews === true), fileCount: files.length,
          totalBytes: files.reduce((total, asset) => total + (asset.size || 0), 0) };
      });
      const savedOrder = await stores.settings.get('root-order', { type: 'json' });
      const visibleGroupIds = new Set(groups.map((group) => group.id));
      const allowed = new Set([
        ...groups.map((group) => `group:${group.id}`),
        ...visible.filter((collection) => !visibleGroupIds.has(collection.groupId)).map((collection) => `collection:${collection.id}`)
      ]);
      const rootOrder = Array.isArray(savedOrder)
        ? savedOrder.filter((entry) => entry && allowed.has(`${entry.type}:${entry.id}`))
          .map(({ type, id }) => ({ type, id })) : [];
      return jsonResponse({ collections, groups, rootOrder });
    }

    if (payload.action === 'asset.list') {
      const collection = await collectionFor(payload.collectionId);
      const { blobs } = await stores.assets.list({ prefix: `${collection.id}/` });
      const rows = await Promise.all(blobs.map(({ key }) => stores.assets.get(key, { type: 'json' })));
      const ready = rows.filter((item) => item?.collectionId === collection.id && item.status === 'ready' &&
        ['file', 'folder'].includes(item.type));
      const items = await Promise.all(ready.map(async (item) => {
        const path = previewPath(item);
        return {
          id: item.id, parentId: item.parentId, type: item.type, name: item.name, size: item.size,
          mime: item.mime, updatedAt: item.updatedAt, sharedNote: item.sharedNote,
          completeArtworkPackage: item.type === 'file' && /\.zip$/i.test(item.name || '') && item.completeArtworkPackage === true,
          thumbAvailable: Boolean(path && safePath(collection, path)),
          thumbUrl: payload.deferPreviews !== true && path && safePath(collection, path) ? await sign(collection, path) : null
        };
      }));
      if (payload.logVisit !== false) {
        await access.log(event, 'collection_visit', session.email, { collectionId: collection.id, collectionName: collection.name });
      }
      return jsonResponse({ collection: await collectionView(collection, payload.deferPreviews === true), items, previewExpiresIn: SIGN_SECONDS });
    }

    if (payload.action === 'preview.sign') {
      const collection = await collectionFor(payload.collectionId);
      let path;
      if (payload.kind === 'cover' || payload.kind === 'logo') path = collection[`${payload.kind}Path`];
      else if (payload.kind === 'thumb') {
        if (typeof payload.assetId !== 'string' || !ID.test(payload.assetId)) throw new AccessError('Preview not found.', 404);
        const item = await stores.assets.get(`${collection.id}/${payload.assetId}`, { type: 'json' });
        if (!item || item.collectionId !== collection.id || item.status !== 'ready' || item.type !== 'file') {
          throw new AccessError('Preview not found.', 404);
        }
        path = previewPath(item);
      } else throw new AccessError('Invalid preview type.', 400);
      if (!safePath(collection, path)) throw new AccessError('Preview not found.', 404);
      return jsonResponse({ url: await sign(collection, path), expiresIn: SIGN_SECONDS });
    }

    if (payload.action === 'folder.download') {
      const collection = await collectionFor(payload.collectionId);
      if (typeof payload.id !== 'string' || !ID.test(payload.id)) throw new AccessError('Folder not found.', 404);
      const { blobs } = await stores.assets.list({ prefix: `${collection.id}/` });
      const rows = await mapLimit(blobs, 25, ({ key }) => stores.assets.get(key, { type: 'json' }));
      const manifest = folderDownloadManifest(rows, collection.id, payload.id);
      await access.log(event, 'download_requested', session.email, {
        collectionId: collection.id, collectionName: collection.name, assetId: payload.id, assetName: manifest.name
      });
      return jsonResponse(manifest);
    }

    if (payload.action === 'asset.sign') {
      const collection = await collectionFor(payload.collectionId);
      if (typeof payload.id !== 'string' || !ID.test(payload.id) || !['view', 'download'].includes(payload.mode)) {
        throw new AccessError('Invalid request.', 400);
      }
      const item = await stores.assets.get(`${collection.id}/${payload.id}`, { type: 'json' });
      if (!item || item.collectionId !== collection.id || item.type !== 'file' || item.status !== 'ready') {
        throw new AccessError('File not found.', 404);
      }
      if (payload.mode === 'download') {
        await access.log(event, 'download_requested', session.email, {
          collectionId: collection.id, collectionName: collection.name, assetId: item.id, assetName: item.name
        });
      }
      return jsonResponse({ url: await sign(collection, item.path, payload.mode === 'download' ? item.name : undefined), expiresIn: SIGN_SECONDS });
    }
    return jsonResponse({ error: 'Unknown action.' }, 404);
  } catch (caught) {
    if (caught instanceof AccessError || caught instanceof DamError) return jsonResponse({ error: caught.message }, caught.status);
    console.error('DAM visitor request failed.', caught);
    return jsonResponse({ error: 'The service is temporarily unavailable.' }, 503);
  }
};
