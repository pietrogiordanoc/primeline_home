import test from 'node:test';
import assert from 'node:assert/strict';
import { DamError, createDam } from '../shared/dam.js';

const memoryStore = () => {
  const data = new Map();
  const versions = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(data.get(key)) : null; },
    async getWithMetadata(key) { return data.has(key) ? { data: JSON.parse(data.get(key)), etag: versions.get(key) } : null; },
    async setJSON(key, value, options = {}) {
      if ((options.onlyIfNew && data.has(key)) || (options.onlyIfMatch && versions.get(key) !== options.onlyIfMatch)) return { modified: false };
      data.set(key, JSON.stringify(value));
      versions.set(key, String(Number(versions.get(key) || 0) + 1));
      return { modified: true };
    },
    async delete(key) { data.delete(key); },
    async list(options = {}) {
      return { blobs: [...data.keys()].filter((key) => key.startsWith(options.prefix || '')).map((key) => ({ key })) };
    }
  };
};

const setup = () => {
  const objects = new Map();
  const storage = {
    objects,
    async remove(paths) { paths.forEach((path) => objects.delete(path)); return { error: null }; },
    async info(path) { return objects.has(path) ? { data: { size: objects.get(path) }, error: null } : { data: null, error: { status: 404 } }; },
    async createSignedUrls(paths) { return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })), error: null }; },
    async createSignedUrl(path) { return { data: { signedUrl: `https://signed/${path}` }, error: null }; },
    async createSignedUploadUrl(path) { return { data: { token: 'tok', path }, error: null }; }
  };
  const stores = { collections: memoryStore(), groups: memoryStore(), assets: memoryStore(), settings: memoryStore() };
  return { stores, storage, dam: createDam({ stores, storage, supabaseUrl: 'https://x.supabase.co' }) };
};

test('deferred previews return immediately and sign only requested authorized assets', async () => {
  const { dam, stores, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const coverPath = `dam/${collection.id}/previews/cover.webp`;
  await stores.collections.setJSON(collection.id, { ...await stores.collections.get(collection.id), coverPath });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.pdf', size: 5 });
  storage.objects.set(ticket.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const assetKey = `${collection.id}/${ticket.assetId}`;
  const thumbPath = `dam/${collection.id}/previews/thumb.webp`;
  await stores.assets.setJSON(assetKey, { ...await stores.assets.get(assetKey), thumbPath });
  let signs = 0;
  const sign = storage.createSignedUrl;
  const signMany = storage.createSignedUrls;
  storage.createSignedUrl = async (...args) => { signs += 1; return sign(...args); };
  storage.createSignedUrls = async (...args) => { signs += 1; return signMany(...args); };
  const bootstrap = await dam('bootstrap', { deferPreviews: true });
  const listing = await dam('asset.list', { collectionId: collection.id, deferPreviews: true });
  assert.equal(signs, 0);
  assert.equal(listing.previewExpiresIn, 3600);
  assert.equal(bootstrap.collections[0].coverAvailable, true);
  assert.equal(bootstrap.collections[0].coverUrl, null);
  assert.equal(listing.items[0].thumbAvailable, true);
  assert.equal(listing.items[0].thumbUrl, null);
  assert.deepEqual(await dam('preview.sign', { collectionId: collection.id, kind: 'cover' }),
    { url: `https://signed/${coverPath}`, expiresIn: 3600 });
  assert.equal((await dam('preview.sign', { collectionId: collection.id, kind: 'thumb', assetId: ticket.assetId })).url,
    `https://signed/${thumbPath}`);
  assert.equal(signs, 2);
  await assert.rejects(dam('preview.sign', { collectionId: collection.id, kind: 'logo' }), /Preview not found/);
  await assert.rejects(dam('preview.sign', { collectionId: collection.id, kind: 'invalid' }), /Invalid preview type/);
});

test('groups organize collections in Blobs without changing their files or metadata', async () => {
  const { dam, stores, storage } = setup();
  const image = `data:image/webp;base64,${Buffer.from('RIFF0000WEBP').toString('base64')}`;
  const { group } = await dam('group.save', { name: 'Poma Rosa', description: 'Brand', image });
  assert.equal(group.backgroundColor, '#ffffff');
  await dam('group.save', { id: group.id, backgroundColor: '#A1B2C3' });
  const other = (await dam('group.save', { name: 'Other' })).group;
  const updated = (await dam('group.save', { id: group.id, name: 'Poma Rosa updated' })).group;
  assert.equal(updated.image, image);
  assert.equal(updated.backgroundColor, '#a1b2c3');
  await assert.rejects(dam('group.save', { id: group.id, backgroundColor: 'red' }), /Invalid background color/);
  const { collection } = await dam('collection.save', { name: 'Artwork', status: 'published', sharedNote: 'shared', groupId: group.id });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.ai', size: 5 });
  storage.objects.set(ticket.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  await dam('group.reorder', { ids: [other.id, group.id] });
  let data = await dam('bootstrap');
  assert.deepEqual(data.groups.map((g) => g.id), [other.id, group.id]);
  assert.equal(data.groups[1].image, image);
  await dam('collection.save', { id: collection.id, groupId: null });
  assert.equal((await stores.collections.get(collection.id)).groupId, null);
  await dam('collection.move', { id: collection.id, groupId: group.id });
  await dam('group.delete', { id: group.id });
  data = await dam('bootstrap');
  assert.equal(data.collections[0].groupId, null);
  assert.equal(data.collections[0].status, 'published');
  assert.equal(data.collections[0].sharedNote, 'shared');
  assert.equal(data.collections[0].fileCount, 1);
  assert.equal(storage.objects.get(ticket.path), 5);
  await assert.rejects(dam('collection.save', { id: collection.id, groupId: group.id }), /Group not found/);
  await assert.rejects(dam('group.save', { name: 'Bad', image: 'data:image/svg+xml;base64,AAAA' }), /Invalid group image/);
  await assert.rejects(dam('group.save', { name: 'Bad', image: `data:image/webp;base64,${Buffer.alloc(256 * 1024 + 1).toString('base64')}` }), /Invalid group image/);
  await assert.rejects(dam('group.reorder', { ids: [other.id, other.id] }), /Invalid order/);
});

test('mixed root order is stored in Blobs and moves preserve collection metadata and assets', async () => {
  const { dam, stores, storage } = setup();
  const { group } = await dam('group.save', { name: 'Group' });
  const { collection } = await dam('collection.save', { name: 'Artwork', status: 'published', sharedNote: 'Keep me' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.psd', size: 5 });
  storage.objects.set(ticket.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const entries = [{ type: 'collection', id: collection.id }, { type: 'group', id: group.id }];
  await dam('layout.reorder', { entries });
  assert.deepEqual((await dam('bootstrap')).rootOrder, entries);
  await assert.rejects(dam('layout.reorder', { entries: [entries[0], entries[0]] }), /Invalid order/);
  await assert.rejects(dam('layout.reorder', { entries: [entries[0]] }), /layout changed/i);
  const original = await stores.collections.get(collection.id);
  await stores.collections.setJSON(collection.id, { ...original, sharedNote: '  Keep me  ' });
  await dam('collection.move', { id: collection.id, groupId: group.id });
  await assert.rejects(dam('layout.reorder', { entries }), /layout changed/i);
  await dam('collection.move', { id: collection.id, groupId: null });
  const saved = await stores.collections.get(collection.id);
  assert.equal(saved.sharedNote, '  Keep me  ');
  assert.equal(saved.status, 'published');
  assert.equal(storage.objects.get(ticket.path), 5);
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].path, ticket.path);
  await assert.rejects(dam('collection.reorder', { ids: [collection.id, collection.id] }), /Invalid order/);
});

test('moving a Collection rejects concurrent edits rather than overwriting them', async () => {
  const { dam, stores } = setup();
  const { group } = await dam('group.save', { name: 'Group' });
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const setJSON = stores.collections.setJSON;
  stores.collections.setJSON = async (id, value, options = {}) => {
    if (options.onlyIfMatch) await setJSON(id, { ...await stores.collections.get(id), sharedNote: 'Concurrent edit' });
    return setJSON(id, value, options);
  };
  await assert.rejects(dam('collection.move', { id: collection.id, groupId: group.id }), /changed/i);
  const saved = await stores.collections.get(collection.id);
  assert.equal(saved.sharedNote, 'Concurrent edit');
  assert.equal(saved.groupId, undefined);
});

test('uploads are only recorded after the object is verified in storage', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'US Foods Label' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'logo.ai', size: 10, uploadKey: 'k' });
  assert.equal(ticket.bucket, 'DAM');
  assert.match(ticket.endpoint, /\/storage\/v1\/upload\/resumable\/sign$/);
  assert.ok(ticket.path.startsWith(`dam/${collection.id}/`));

  await assert.rejects(dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId }), DamError);
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items.length, 0);

  storage.objects.set(ticket.path, undefined);
  await assert.rejects(dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId }), /size could not be verified/);
  storage.objects.set(ticket.path, 9);
  await assert.rejects(dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId }), /size does not match/);

  const again = await dam('upload.init', { collectionId: collection.id, name: 'logo.ai', size: 10, uploadKey: 'k' });
  assert.equal(again.assetId, ticket.assetId);

  storage.objects.set(ticket.path, 10);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const { items } = await dam('asset.list', { collectionId: collection.id });
  assert.equal(items.length, 1);
  assert.equal(items[0].uploadKey, undefined);
  assert.equal((await dam('bootstrap')).usage.bytes, 10);
});

test('folders keep structure, block self-moves and delete storage objects recursively', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Packaging' });
  const { folders } = await dam('folder.ensure', { collectionId: collection.id, paths: ['a/b', 'a/c'] });
  assert.ok(folders['a/b'] && folders['a/c']);
  const { items } = await dam('asset.list', { collectionId: collection.id });
  const a = items.find((item) => item.name === 'a');
  assert.equal(items.length, 3);

  const ticket = await dam('upload.init', { collectionId: collection.id, parentId: folders['a/b'], name: 'x.pdf', size: 5 });
  storage.objects.set(ticket.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });

  await assert.rejects(dam('asset.move', { collectionId: collection.id, ids: [a.id], parentId: folders['a/b'] }), /itself/);
  await dam('asset.delete', { collectionId: collection.id, ids: [a.id] });
  assert.equal(storage.objects.size, 0);
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items.length, 0);
});

test('folder download lists only ready descendants with exact paths and empty folders', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Packaging' });
  const { folders } = await dam('folder.ensure', { collectionId: collection.id, paths: ['Artwork', 'Artwork/Sub Folder', 'Artwork/Empty', 'Other'] });
  const ticket = await dam('upload.init', { collectionId: collection.id, parentId: folders['Artwork/Sub Folder'], name: 'ñ artwork.ai', size: 5 });
  storage.objects.set(ticket.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  await dam('upload.init', { collectionId: collection.id, parentId: folders.Artwork, name: 'pending.pdf', size: 3 });
  const manifest = await dam('folder.download', { collectionId: collection.id, id: folders.Artwork });
  assert.deepEqual(manifest.entries.map((entry) => entry.path).sort(),
    ['Artwork/', 'Artwork/Empty/', 'Artwork/Sub Folder/', 'Artwork/Sub Folder/ñ artwork.ai'].sort());
  assert.equal(manifest.entries.find((entry) => entry.type === 'file').size, 5);
  assert.ok(manifest.entries.every((entry) => !('storagePath' in entry) && !('url' in entry)));
  await assert.rejects(dam('folder.download', { collectionId: collection.id, id: ticket.assetId }), /Folder not found/);
});

test('only uploaded ZIP files can be marked as artwork packages', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const zip = await dam('upload.init', { collectionId: collection.id, name: 'complete.ZIP', size: 5 });
  await assert.rejects(dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: true }), /Only uploaded ZIP/);
  storage.objects.set(zip.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: zip.assetId });
  await dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: true });
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].completeArtworkPackage, true);
  await assert.rejects(dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: 'true' }), /Invalid artwork/);
  await dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: false });
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].completeArtworkPackage, undefined);
  await dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: true });
  await dam('asset.update', { collectionId: collection.id, id: zip.assetId, name: 'complete.pdf' });
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].completeArtworkPackage, undefined);
  await assert.rejects(dam('asset.update', { collectionId: collection.id, id: zip.assetId, completeArtworkPackage: true }), /Only uploaded ZIP/);
  await dam('asset.update', { collectionId: collection.id, id: zip.assetId, name: 'complete.zip', completeArtworkPackage: true });
  const replacement = await dam('upload.init', { collectionId: collection.id, replaceId: zip.assetId, name: 'replacement.pdf', size: 3 });
  storage.objects.set(replacement.path, 3);
  await dam('upload.complete', { collectionId: collection.id, assetId: zip.assetId });
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].completeArtworkPackage, undefined);
});

test('preview paths outside the collection are rejected and unknown actions fail', async () => {
  const { dam } = setup();
  const { collection } = await dam('collection.save', { name: 'Brand' });
  assert.equal((await dam('preview.init', { collectionId: collection.id, kind: 'cover' })).bucket, 'DAM');
  await assert.rejects(dam('preview.commit', { collectionId: collection.id, kind: 'cover', path: 'dam/other/previews/x.webp' }), /Invalid preview path/);
  await assert.rejects(dam('nope'), /Unknown action/);
  await assert.rejects(dam('constructor'), /Unknown action/);
});

test('retrying a collection creation keeps the same collection and its metadata', async () => {
  const { dam } = setup();
  const createId = 'c7697c58-5c47-4f34-978a-653b1cc71d17';
  const first = await dam('collection.save', { createId, name: 'Artwork' });
  const second = await dam('collection.save', { createId, name: 'Artwork updated' });
  assert.equal(first.collection.id, second.collection.id);
  const { collections } = await dam('bootstrap');
  assert.equal(collections.length, 1);
  assert.equal(collections[0].name, 'Artwork updated');
});

test('failed previews can be discarded without deleting committed images', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const cover = await dam('preview.init', { collectionId: collection.id, kind: 'cover' });
  storage.objects.set(cover.path, 10);
  await dam('preview.commit', { collectionId: collection.id, kind: 'cover', path: cover.path });
  await dam('preview.discard', { collectionId: collection.id, path: cover.path });
  assert.equal(storage.objects.has(cover.path), true);

  const logo = await dam('preview.init', { collectionId: collection.id, kind: 'logo' });
  storage.objects.set(logo.path, 20);
  await dam('preview.discard', { collectionId: collection.id, path: logo.path });
  assert.equal(storage.objects.has(logo.path), false);

  const file = await dam('upload.init', { collectionId: collection.id, name: 'art.ai', size: 5 });
  storage.objects.set(file.path, 5);
  await dam('upload.complete', { collectionId: collection.id, assetId: file.assetId });
  const thumbnail = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(thumbnail.path, 15);
  await dam('preview.commit', { collectionId: collection.id, kind: 'thumb', assetId: file.assetId, path: thumbnail.path });
  await dam('preview.discard', { collectionId: collection.id, path: thumbnail.path });
  assert.equal(storage.objects.has(thumbnail.path), true);

  const pending = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(pending.path, 30);
  await dam('collection.delete', { id: collection.id });
  assert.equal(storage.objects.size, 0);
});

test('automatic previews never replace manual previews or attach to a changed file', async () => {
  const { dam, storage, stores } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.pdf', size: 5 });
  storage.objects.set(ticket.path, 5);
  const { asset } = await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const automatic = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(automatic.path, 10);
  assert.equal((await dam('preview.commit', {
    collectionId: collection.id, kind: 'thumb', assetId: asset.id, path: automatic.path,
    automatic: true, sourcePath: 'old-path'
  })).skipped, true);
  const manual = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(manual.path, 10);
  await dam('preview.commit', { collectionId: collection.id, kind: 'thumb', assetId: asset.id, path: manual.path });
  assert.equal((await dam('preview.commit', {
    collectionId: collection.id, kind: 'thumb', assetId: asset.id, path: automatic.path,
    automatic: true, sourcePath: asset.path
  })).skipped, true);
  assert.equal((await stores.assets.get(`${collection.id}/${asset.id}`)).thumbPath, manual.path);
  await dam('preview.discard', { collectionId: collection.id, path: automatic.path });
  assert.equal(storage.objects.has(manual.path), true);
});

test('automatic preview commit uses conditional writes when a manual preview is assigned concurrently', async () => {
  const { dam, storage, stores } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.pdf', size: 5 });
  storage.objects.set(ticket.path, 5);
  const { asset } = await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const preview = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(preview.path, 10);
  const key = `${collection.id}/${asset.id}`;
  const setJSON = stores.assets.setJSON;
  stores.assets.setJSON = async (id, value, options = {}) => {
    if (options.onlyIfMatch) {
      await setJSON(id, { ...await stores.assets.get(id), thumbPath: 'manual-preview' });
    }
    return setJSON(id, value, options);
  };
  const result = await dam('preview.commit', {
    collectionId: collection.id, kind: 'thumb', assetId: asset.id, path: preview.path,
    automatic: true, sourcePath: asset.path
  });
  assert.equal(result.skipped, true);
  assert.equal((await stores.assets.get(key)).thumbPath, 'manual-preview');
});

test('automatic preview is committed for the unchanged file without an existing thumbnail', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.pdf', size: 5 });
  storage.objects.set(ticket.path, 5);
  const { asset } = await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const preview = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(preview.path, 10);
  await dam('preview.commit', { collectionId: collection.id, kind: 'thumb', assetId: asset.id,
    path: preview.path, automatic: true, sourcePath: asset.path });
  const { items } = await dam('asset.list', { collectionId: collection.id });
  assert.equal(items[0].thumbPath, preview.path);
  assert.equal(storage.objects.has(ticket.path), true);
});

test('PSD thumbnail regeneration replaces or clears only the expected thumbnail on the unchanged original', async () => {
  const { dam, storage, stores } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.psd', size: 5, mime: 'image/png' });
  storage.objects.set(ticket.path, 5);
  const { asset } = await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const old = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(old.path, 10);
  await dam('preview.commit', { collectionId: collection.id, kind: 'thumb', assetId: asset.id, path: old.path });
  const next = await dam('preview.init', { collectionId: collection.id, kind: 'thumb' });
  storage.objects.set(next.path, 10);
  const base = { collectionId: collection.id, kind: 'thumb', assetId: asset.id, regenerate: true };
  assert.equal((await dam('preview.commit', { ...base, path: next.path, sourcePath: 'old-file', expectedThumbPath: old.path })).skipped, true);
  await dam('preview.commit', { ...base, path: next.path, sourcePath: asset.path, expectedThumbPath: old.path });
  assert.equal((await stores.assets.get(`${collection.id}/${asset.id}`)).thumbPath, next.path);
  assert.equal(storage.objects.has(old.path), false);
  assert.equal((await dam('preview.commit', { ...base, clear: true, sourcePath: asset.path, expectedThumbPath: old.path })).skipped, true);
  await dam('preview.commit', { ...base, clear: true, sourcePath: asset.path, expectedThumbPath: next.path });
  assert.equal((await stores.assets.get(`${collection.id}/${asset.id}`)).thumbPath, undefined);
  assert.equal((await dam('asset.list', { collectionId: collection.id })).items[0].thumbUrl, null);
  assert.equal(storage.objects.has(ticket.path), true);
});

test('PSD thumbnail regeneration does not overwrite a concurrent manual thumbnail', async () => {
  const { dam, storage, stores } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const ticket = await dam('upload.init', { collectionId: collection.id, name: 'art.psd', size: 5 });
  storage.objects.set(ticket.path, 5);
  const { asset } = await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  const setJSON = stores.assets.setJSON;
  stores.assets.setJSON = async (id, value, options = {}) => {
    if (options.onlyIfMatch) await setJSON(id, { ...await stores.assets.get(id), thumbPath: 'manual-preview' });
    return setJSON(id, value, options);
  };
  const result = await dam('preview.commit', { collectionId: collection.id, kind: 'thumb', assetId: asset.id,
    regenerate: true, sourcePath: asset.path, expectedThumbPath: null, clear: true });
  assert.equal(result.skipped, true);
  assert.equal((await stores.assets.get(`${collection.id}/${asset.id}`)).thumbPath, 'manual-preview');
});

test('AI and CDR files with an image MIME do not use the original as a thumbnail', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  for (const name of ['art.AI', 'art.CDR']) {
    const ticket = await dam('upload.init', { collectionId: collection.id, name, size: 5, mime: 'image/png' });
    storage.objects.set(ticket.path, 5);
    await dam('upload.complete', { collectionId: collection.id, assetId: ticket.assetId });
  }
  assert.ok((await dam('asset.list', { collectionId: collection.id })).items.every((item) => item.thumbUrl === null));
});

test('a preview remains tracked if cleanup fails', async () => {
  const { dam, storage } = setup();
  const { collection } = await dam('collection.save', { name: 'Artwork' });
  const preview = await dam('preview.init', { collectionId: collection.id, kind: 'logo' });
  storage.objects.set(preview.path, 20);
  const remove = storage.remove;
  storage.remove = async () => ({ error: new Error('unavailable') });
  await assert.rejects(dam('preview.discard', { collectionId: collection.id, path: preview.path }), /could not be removed/);
  storage.remove = remove;
  await dam('collection.delete', { id: collection.id });
  assert.equal(storage.objects.size, 0);
});
