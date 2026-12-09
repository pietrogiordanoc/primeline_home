import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function setup(options = {}) {
  const element = (tag) => ({
    tag, nodeType: 1, children: [], attributes: {}, listeners: {}, style: {}, isConnected: true,
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; if (name === 'src') this.src = value; },
    addEventListener(name, callback) { this.listeners[name] = callback; }
  });
  const observers = [];
  class Observer {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
    show() { this.callback([{ target: this.target, isIntersecting: true }]); }
  }
  const document = {
    createElement: element, createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    getElementById: () => element('div'), addEventListener() {}
  };
  const source = readFileSync(new URL('../../primelinedam/dam.js', import.meta.url), 'utf8')
    .replace(/\nstart\(\);\s*$/, '');
  const context = {
    document, window: { addEventListener() {} }, localStorage: { getItem: () => null }, setTimeout() {},
    IntersectionObserver: Observer, console: { warn() {} }, ...options
  };
  runInNewContext(`${source}\nglobalThis.testApi = { signedPreview, clearPreviewUrls, thumbnailImage, assetThumbnail, collectionImages, refreshCollections, loadItems, state, guest };`, context);
  return { ...context.testApi, observers, element };
}

test('signed thumbnail URLs are shared, expire safely and refresh on demand', async () => {
  let now = 1000000;
  let calls = 0;
  let release;
  class Clock extends Date { static now() { return now; } }
  const ui = setup({
    Date: Clock,
    fetch: async () => {
      calls += 1;
      if (calls === 1) await new Promise((resolve) => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({ url: `https://signed/${calls}`, expiresIn: 300 }) };
    }
  });
  const item = { id: 'item', updatedAt: 1 };
  const first = ui.signedPreview(true, 'collection', 'thumb', item);
  const simultaneous = ui.signedPreview(true, 'collection', 'thumb', item);
  assert.equal(calls, 1);
  release();
  assert.equal(await first, await simultaneous);
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/1');
  now += 269000;
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/1');
  now += 2000;
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/2');
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item, true), 'https://signed/3');
  ui.clearPreviewUrls();
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/4');
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', { ...item, updatedAt: 2 }), 'https://signed/5');
});

test('a pending signature cannot repopulate the cache after a session change', async () => {
  let calls = 0;
  let release;
  const ui = setup({
    fetch: async () => {
      const call = ++calls;
      if (call === 1) await new Promise((resolve) => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({ url: `https://signed/${call}`, expiresIn: 300 }) };
    }
  });
  const item = { id: 'item', updatedAt: 1 };
  const previous = ui.signedPreview(true, 'collection', 'thumb', item);
  ui.clearPreviewUrls();
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/2');
  release();
  assert.equal(await previous, 'https://signed/1');
  assert.equal(await ui.signedPreview(true, 'collection', 'thumb', item), 'https://signed/2');
  assert.equal(calls, 2);
});

test('visible thumbnails use a placeholder and retry a failed image only once', async () => {
  const ui = setup();
  const container = ui.element('button');
  const attempts = [];
  const image = ui.thumbnailImage(container, async (force) => { attempts.push(force); return 'https://signed/same'; });
  const placeholder = container.children[0];
  assert.equal(image.hidden, true);
  assert.equal(attempts.length, 0);
  ui.observers[0].show();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(attempts, [false]);
  assert.equal(image.src, 'https://signed/same');
  image.listeners.error();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(attempts, [false, true]);
  image.listeners.error();
  assert.equal(attempts.length, 2);
  assert.equal(image.hidden, true);
  assert.equal(placeholder.hidden, false);
  image.listeners.load();
  assert.equal(image.hidden, false);
  assert.equal(placeholder.hidden, true);
});

test('admin and guest thumbnails use the listing URL immediately and refresh it only on failure', async () => {
  for (const isGuest of [false, true]) {
    const calls = [];
    const ui = setup({
      fetch: async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body) });
        return { ok: true, status: 200, json: async () => ({ url: 'https://signed/refreshed', expiresIn: 300 }) };
      }
    });
    ui.guest.collection = { id: 'collection' };
    const item = { id: 'item', collectionId: 'collection', thumbAvailable: true, thumbUrl: 'https://signed/initial' };
    const button = ui.assetThumbnail(item, isGuest);
    const image = button.children[1];
    assert.equal(image.src, 'https://signed/initial');
    assert.equal(ui.observers.length, 0);
    assert.equal(calls.length, 0);
    image.listeners.error();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(image.src, 'https://signed/refreshed');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, isGuest ? '/api/dam/visitor' : '/api/dam/admin');
    assert.equal(calls[0].body.action, 'preview.sign');
    image.listeners.error();
    assert.equal(calls.length, 1);
  }
});

test('administrator listings request signed previews with their data', async () => {
  const calls = [];
  const collection = { id: 'collection' };
  const ui = setup({
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      calls.push(request);
      return { ok: true, status: 200, json: async () => request.action === 'bootstrap'
        ? { collections: [collection], groups: [], settings: {}, usage: {} }
        : { collection, items: [] } };
    }
  });
  await ui.refreshCollections();
  ui.state.collection = collection;
  await ui.loadItems();
  assert.deepEqual(calls, [
    { action: 'bootstrap' }, { action: 'asset.list', collectionId: 'collection' }
  ]);
});

test('collection images use the listing URL immediately and retry on failure', async () => {
  const ui = setup();
  const attempts = [];
  const images = ui.collectionImages({ name: 'Collection', coverAvailable: true, coverUrl: 'https://signed/cover' },
    async (field, force) => { attempts.push([field, force]); return 'https://signed/refreshed'; }, 'images');
  const image = images.children[0].children[1];
  assert.equal(image.src, 'https://signed/cover');
  assert.equal(ui.observers.length, 0);
  assert.equal(attempts.length, 0);
  image.listeners.error();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(image.src, 'https://signed/refreshed');
  assert.deepEqual(attempts, [['coverUrl', true]]);
});
