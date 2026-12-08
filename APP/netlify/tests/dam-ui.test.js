import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function setup() {
  const element = (tag) => ({
    tag, nodeType: 1, children: [], attributes: {}, listeners: {}, style: {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes[name] = value; if (name === 'src') this.src = value; },
    addEventListener(name, listener) { this.listeners[name] = listener; },
    remove() { this.removed = true; }
  });
  const body = element('body');
  const document = {
    body, createElement: element,
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    addEventListener() {}, removeEventListener() {},
    getElementById: () => element('div')
  };
  const source = readFileSync(new URL('../../primelinedam/dam.js', import.meta.url), 'utf8')
    .replace(/\nstart\(\);\s*$/, '');
  const context = { document, window: { addEventListener() {} }, localStorage: { getItem: () => null, setItem() {} }, setTimeout() {} };
  runInNewContext(`${source}\nglobalThis.ui = { collectionImages, collectionSidebar, navigationBar, collectionCard, groupCard, canGeneratePreview, isIllustratorWarning, hasPreviewContent, generatePsdPreview, showAdobeStage, scheduleAutomaticPreview, previewJobs, guest, renderGuestExplorer, setMain: (el) => { mainEl = el; }, setBusy: () => { running = 1; } };`, context);
  return { ...context.ui, body };
}

test('both collection images open the corresponding lightbox and single-image collections still render', () => {
  const { collectionImages, body } = setup();
  const collection = { name: 'Artwork', coverUrl: 'cover.webp', logoUrl: 'artwork.webp' };
  const images = collectionImages(collection, async () => null, 'collection-thumbs');
  assert.equal(images.children.length, 2);
  assert.equal(images.children[0].attributes['aria-label'], 'Enlarge Cover Image');
  assert.equal(images.children[1].attributes['aria-label'], 'Enlarge Logo / Artwork Preview');
  images.children[1].listeners.click();
  const modal = body.children[0].children[0];
  assert.equal(modal.attributes['aria-label'], 'Logo / Artwork Preview');
  assert.equal(modal.children[1].children[0].attributes.src, 'artwork.webp');
  assert.equal(collectionImages({ name: 'Artwork', logoUrl: 'artwork.webp' }, async () => null, 'collection-thumbs').children.length, 1);
});

test('collection sidebar preserves full details and limits editing to administrators', () => {
  const { collectionSidebar } = setup();
  const collection = { name: 'Artwork', description: 'First line\nSecond line', fileCount: 2, totalBytes: 120, status: 'published' };
  const text = (node) => [node.textContent || '', ...(node.children || []).map(text)].join(' ');
  const admin = collectionSidebar(collection, () => {}, () => {});
  const visitor = collectionSidebar(collection, () => {});
  assert.match(text(admin), /First line\nSecond line/);
  assert.match(text(visitor), /2 files · 120 B/);
  assert.match(text(admin), /Edit Collection/);
  assert.doesNotMatch(text(visitor), /Edit Collection/);
});

test('visitor explorer keeps collection details in folders and supports searching and list view', () => {
  const { guest, renderGuestExplorer, setMain } = setup();
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  setMain(main);
  guest.collection = { id: 'c', name: 'Artwork', description: 'Full description' };
  guest.items = [
    { id: 'folder', type: 'folder', name: 'Folder', parentId: null },
    { id: 'file', type: 'file', name: 'Artwork.psd', parentId: 'folder', size: 120 }
  ];
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  renderGuestExplorer();
  nodes(main).find((node) => node.tag === 'button' && text(node).includes('Folder') && node.className?.includes('item-name')).listeners.click();
  assert.match(text(main), /Full description/);
  assert.match(text(main), /1 files · 120 B/);
  nodes(main).find((node) => node.attributes?.['aria-label'] === 'List view').listeners.click();
  assert.ok(nodes(main).some((node) => node.tag === 'table'));
  const search = nodes(main).find((node) => node.attributes?.placeholder === 'Search files');
  search.value = 'missing';
  search.listeners.input();
  assert.match(text(main), /No matching files/);
  assert.doesNotMatch(text(main), /Artwork\.psd/);
});

test('automatic preview eligibility respects supported formats and size limits', () => {
  const { canGeneratePreview } = setup();
  for (const name of ['design.ai', 'design.PSD', 'document.pdf', 'photo.jpg', 'photo.png', 'photo.webp', 'art.svg']) {
    assert.equal(canGeneratePreview(name, 100), true);
    assert.equal(canGeneratePreview(name, 40 * 1024 * 1024 + 1), false);
  }
  assert.equal(canGeneratePreview('layout.indd', 100), false);
  assert.equal(canGeneratePreview('empty.pdf', 0), false);
});

test('AI warning detection recognizes split PDF text without rejecting ordinary artwork', () => {
  const { isIllustratorWarning } = setup();
  assert.equal(isIllustratorWarning([{ str: 'This is an Adobe Illustrator File that was saved without PDF' }, { str: 'Content.' }]), true);
  assert.equal(isIllustratorWarning([{ str: 'Archivo de Adobe Illustrator guardado sin contenido PDF' }]), true);
  assert.equal(isIllustratorWarning([{ str: 'Adobe Illustrator artwork' }, { str: 'PDF compatible' }]), false);
});

test('Adobe preview validation rejects blank, transparent and invalid output', () => {
  const { hasPreviewContent } = setup();
  const canvas = (pixels) => ({ width: 1, height: 1, getContext: () => ({ getImageData: () => ({ data: pixels }) }) });
  assert.equal(hasPreviewContent(canvas([255, 255, 255, 255])), false);
  assert.equal(hasPreviewContent(canvas([0, 0, 0, 0])), false);
  assert.equal(hasPreviewContent(canvas([])), false);
  assert.equal(hasPreviewContent(canvas([40, 80, 120, 255])), true);
  assert.equal(hasPreviewContent({ width: 0, height: 1 }), false);
});

test('CMYK PSD files fall back without reading or processing the full file', async () => {
  const { generatePsdPreview } = setup();
  const header = new ArrayBuffer(26);
  const view = new DataView(header);
  new Uint8Array(header).set([56, 66, 80, 83]);
  view.setUint16(4, 1);
  view.setUint32(14, 100);
  view.setUint32(18, 100);
  view.setUint16(24, 4);
  const file = { slice: () => ({ arrayBuffer: async () => header }), arrayBuffer: () => { throw new Error('Unexpected read'); } };
  assert.equal(await generatePsdPreview(file), null);
});

test('Adobe placeholder offers the appropriate fallback and displays assigned thumbnails', () => {
  const { showAdobeStage } = setup();
  const stage = { children: [], replaceChildren(...children) { this.children = children; } };
  const text = (node) => [node.textContent || '', ...(node.children || []).map(text)].join(' ');
  const item = { type: 'file', name: 'art.ai' };
  showAdobeStage(stage, item, null);
  assert.match(text(stage), /Preview not available for this file/);
  assert.match(text(stage), /Use Custom Thumbnail/);
  assert.match(text(stage), /Some Adobe CMYK files cannot be previewed directly in the browser/);
  showAdobeStage(stage, item, 'custom.webp');
  assert.equal(stage.children[0].attributes.src, 'custom.webp');
  showAdobeStage(stage, item, null, true);
  assert.match(text(stage), /Ask an administrator/);
});

test('existing compatible assets are queued once and custom thumbnails are preserved', () => {
  const { scheduleAutomaticPreview, previewJobs, setBusy } = setup();
  setBusy();
  const asset = { id: 'a', type: 'file', name: 'design.PSD', size: 100, path: 'old-path' };
  scheduleAutomaticPreview('collection', asset);
  scheduleAutomaticPreview('collection', asset);
  scheduleAutomaticPreview('collection', { ...asset, id: 'manual', thumbPath: 'custom' });
  scheduleAutomaticPreview('collection', { ...asset, path: 'new-path' });
  assert.equal(previewJobs.length, 2);
  assert.equal(previewJobs[1].asset.path, 'new-path');
});

async function runPsdWorker(readPsd) {
  const options = [];
  let result;
  const context = {
    importScripts() {},
    agPsd: {
      initializeCanvas() {},
      readPsd(_data, settings) {
        options.push(settings);
        return readPsd(settings);
      }
    },
    OffscreenCanvas: class {
      constructor(width, height) { this.width = width; this.height = height; }
      getContext() {
        return {
          drawImage: (source) => { this.pixels = source.pixels; },
          getImageData: () => ({ data: this.pixels })
        };
      }
      async convertToBlob() { return { type: 'image/webp' }; }
    },
    self: { postMessage(message) { result = message; } }
  };
  const source = readFileSync(new URL('../../primelinedam/psd-preview-worker.js', import.meta.url), 'utf8');
  runInNewContext(source, context);
  await context.self.onmessage({ data: new ArrayBuffer(26) });
  return { options, result };
}

test('PSD worker skips layers and falls back to the embedded thumbnail after a composite error', async () => {
  const { options, result } = await runPsdWorker((settings) => {
    if (!settings.skipCompositeImageData) throw new Error('No composite');
    return { imageResources: { thumbnail: { width: 1, height: 1, pixels: [20, 40, 60, 255] } } };
  });
  assert.equal(options.length, 2);
  assert.ok(options.every((entry) => entry.skipLayerImageData && entry.skipLinkedFilesData && entry.totalMemoryLimit === 128 * 1024 * 1024));
  assert.equal(options[1].skipCompositeImageData, true);
  assert.equal(result.preview.type, 'image/webp');
});

test('PSD worker rejects white and transparent previews, falling back without discarding white artwork on transparency', async () => {
  const image = (pixels) => ({ width: pixels.length / 4, height: 1, pixels });
  const white = image([255, 255, 255, 255]);
  const transparent = image([0, 0, 0, 0]);
  const artwork = image([255, 255, 255, 255, 0, 0, 0, 0]);
  assert.equal((await runPsdWorker(() => ({ canvas: white, imageResources: { thumbnail: artwork } }))).result.preview.type, 'image/webp');
  assert.equal((await runPsdWorker(() => ({ canvas: transparent, imageResources: { thumbnail: white } }))).result.preview, null);
  assert.equal((await runPsdWorker(() => ({ canvas: artwork }))).result.preview.type, 'image/webp');
});

test('collection and group cards omit descriptions while retaining names and counts', () => {
  const { collectionCard, groupCard } = setup();
  const collection = collectionCard({ id: 'c', name: 'Collection', description: 'Hidden description',
    category: 'Category', fileCount: 3, totalBytes: 120, status: 'published' }, false);
  const group = groupCard({ id: 'g', name: 'Group', description: 'Hidden group description' }, false);
  const text = (node) => [node.textContent || '', ...(node.children || []).map(text)].join(' ');
  assert.match(text(collection), /Collection/);
  assert.match(text(collection), /3 Files · 120 B/);
  assert.doesNotMatch(text(collection), /Hidden description|Category/);
  assert.match(text(group), /Group/);
  assert.match(text(group), /0 Collections/);
  assert.doesNotMatch(text(group), /Hidden group description/);
});

test('breadcrumbs navigate to each level and Back opens the immediate parent', () => {
  const { navigationBar } = setup();
  let destination = '';
  const names = ['Collections', 'Group', 'Collection', 'Folder', 'Subfolder'];
  const bar = navigationBar(names.map((name) => ({ name, open: () => { destination = name; } })));
  const [back, crumbs] = bar.children;
  assert.equal(crumbs.children.filter((child) => child.tag === 'button').length, 5);
  back.listeners.click();
  assert.equal(destination, 'Folder');
  crumbs.children.find((child) => child.tag === 'button' && child.children[0].textContent === 'Group').listeners.click();
  assert.equal(destination, 'Group');
  assert.equal(crumbs.children.at(-1).attributes['aria-current'], 'page');
});
