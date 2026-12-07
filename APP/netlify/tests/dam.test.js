import test from 'node:test';
import assert from 'node:assert/strict';
import { DamError, createDam } from '../shared/dam.js';

const memoryStore = () => {
  const data = new Map();
  return {
    data,
    async get(key) { return data.has(key) ? JSON.parse(data.get(key)) : null; },
    async setJSON(key, value) { data.set(key, JSON.stringify(value)); },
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
  const stores = { collections: memoryStore(), assets: memoryStore(), settings: memoryStore() };
  return { storage, dam: createDam({ stores, storage, supabaseUrl: 'https://x.supabase.co' }) };
};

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

test('preview paths outside the collection are rejected and unknown actions fail', async () => {
  const { dam } = setup();
  const { collection } = await dam('collection.save', { name: 'Brand' });
  assert.equal((await dam('preview.init', { collectionId: collection.id, kind: 'cover' })).bucket, 'DAM');
  await assert.rejects(dam('preview.commit', { collectionId: collection.id, kind: 'cover', path: 'dam/other/previews/x.webp' }), /Invalid preview path/);
  await assert.rejects(dam('nope'), /Unknown action/);
  await assert.rejects(dam('constructor'), /Unknown action/);
});
