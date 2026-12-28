import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function setup(extra = {}) {
  const element = (tag) => ({
    tag, nodeType: 1, children: [], attributes: {}, listeners: {}, style: {},
    classList: { add() {}, remove() {} },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    contains(target) { return this === target || this.children.some((child) => child.contains?.(target)); },
    setAttribute(name, value) { this.attributes[name] = value; if (name === 'src') this.src = value; },
    addEventListener(name, listener) { this.listeners[name] = listener; },
    focus() { this.focused = true; },
    remove() { this.removed = true; }
  });
  const body = element('body');
  const listeners = new Map();
  const document = {
    body, createElement: element,
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
    },
    removeEventListener(name, listener) { listeners.get(name)?.delete(listener); },
    dispatch(name, event) { for (const listener of listeners.get(name) || []) listener(event); },
    querySelectorAll: () => [],
    getElementById: () => element('div')
  };
  let source = readFileSync(new URL('../../primelinedam/dam.js', import.meta.url), 'utf8')
    .replace(/\nstart\(\);\s*$/, '');
  if (extra.mockPdfJs) {
    source = source.replace("await import('./vendor/pdf.min.mjs')", 'await globalThis.mockPdfJs()');
  }
  const context = { document, window: { addEventListener() {}, scrollTo() {} }, localStorage: { getItem: () => null, setItem() {} }, setTimeout() {}, clearTimeout() {}, ...extra };
  runInNewContext(`${source}\nglobalThis.ui = { collectionImages, collectionSidebar, navigationBar, collectionCard, groupCard, groupCover, parseHexColor, orderedRootEntries, canGeneratePreview, generatePreview, generateCdrPreview, createEmbeddedViewer, isIllustratorWarning, hasPreviewContent, generatePsdPreview, showAdobeStage, scheduleAutomaticPreview, previewJobs, guest, openGuestCollection, renderGuestExplorer, showGuestCollections, renderAccess, renderActivity, state, renderExplorer, renderCollections, collectDropped, jobs, downloadFolder, downloadArchive, openZipExplorer, openViewer, openGuestViewer, zipTree, extractZipEntry, loadZipArchive, createFontPreview, isFontFile, setZipLoader: (fn) => { loadZipArchive = fn; }, setPdfPreview: (fn) => { generatePdfPreview = fn; }, setMain: (el) => { mainEl = el; }, setBusy: () => { running = 1; }, setUploadBusy: () => { running = 3; } };`, context);
  return { ...context.ui, body, document };
}

test('global search matches names literally, not other metadata', () => {
  for (const isGuest of [false, true]) {
    const ui = setup();
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    ui.setMain(main);
    const model = isGuest ? ui.guest : ui.state;
    model.groups = [
      { id: 'g1', name: 'Current' },
      { id: 'g2', name: 'OIL Accessories' },
      { id: 'g3', name: 'Kitchen', description: 'oil' }
    ];
    model.collections = [
      { id: 'c1', name: 'Extra Virgin Oil-123', groupId: 'g2', fileCount: 0, totalBytes: 0 },
      { id: 'c2', name: 'Cooking Tools', groupId: 'g3', category: 'oil', description: 'oil', sharedNote: 'oil', fileCount: 0, totalBytes: 0 }
    ];
    model.groupId = 'g1';
    (isGuest ? ui.showGuestCollections : ui.renderCollections)();
    const input = nodes(main).find((node) => node.attributes?.placeholder === 'Search collections and groups');
    const names = () => nodes(main).filter((node) => node.tag === 'article').map((card) =>
      nodes(card).find((node) => node.tag === 'h3').children[0].textContent);
    input.value = 'oIl'; input.listeners.input();
    assert.deepEqual(names().sort(), ['Extra Virgin Oil-123', 'OIL Accessories']);
    input.value = '123'; input.listeners.input();
    assert.deepEqual(names(), ['Extra Virgin Oil-123']);
    input.value = 'o i l'; input.listeners.input();
    assert.deepEqual(names(), []);
    nodes(main).find((node) => node.attributes?.['aria-label'] === 'Clear search').listeners.click();
    assert.equal(model.groupId, 'g1');
    assert.equal(input.value, '');
  }
});

test('collection search is global from a group, identifies locations and opens the correct breadcrumb', async () => {
  for (const isGuest of [false, true]) {
    const target = { id: 'c2', type: 'collection', name: 'Seashore', groupId: 'g2', fileCount: 0, totalBytes: 0 };
    let requests = 0;
    const ui = setup({ fetch: async () => {
      requests += 1;
      return { ok: true, status: 200, json: async () => ({ collection: target, items: [] }) };
    } });
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
    ui.document.getElementById = (id) => nodes(main).find((node) => node.attributes?.id === id);
    ui.setMain(main);
    const model = isGuest ? ui.guest : ui.state;
    model.groups = [{ id: 'g1', name: 'First Group' }, { id: 'g2', name: 'Second Group' }];
    model.collections = [{ id: 'c1', name: 'Local', groupId: 'g1', fileCount: 0, totalBytes: 0 }, target];
    model.groupId = 'g1';
    const render = isGuest ? ui.showGuestCollections : ui.renderCollections;
    render();
    const input = nodes(main).find((node) => node.attributes?.placeholder === 'Search collections and groups');
    input.value = 'sHoRe'; input.listeners.input();
    let cards = nodes(main).filter((node) => node.tag === 'article');
    assert.equal(cards.length, 1);
    assert.match(text(cards[0]), /Seashore.*Group: Second Group/);
    assert.equal(requests, 0);
    const clear = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Clear search');
    assert.equal(clear.hidden, false);
    clear.listeners.click();
    assert.equal(clear.hidden, true);
    assert.equal(input.focused, true);
    assert.equal(model.groupId, 'g1');
    assert.match(text(main), /Local/);
    assert.doesNotMatch(text(main), /Seashore/);
    input.value = 'SHORE'; input.listeners.input();
    const result = nodes(main).find((node) => node.tag === 'article' && text(node).includes('Seashore'));
    await nodes(result).find((node) => node.tag === 'button' && text(node).trim() === 'Open').listeners.click();
    assert.match(text(nodes(main).find((node) => node.attributes?.['aria-label'] === 'Breadcrumb')), /Collections.*Second Group.*Seashore/);
    model.groupId = 'g1';
    render();
    const groupSearch = nodes(main).find((node) => node.attributes?.placeholder === 'Search collections and groups');
    groupSearch.value = 'SECOND'; groupSearch.listeners.input();
    cards = nodes(main).filter((node) => node.tag === 'article');
    assert.equal(cards.length, 1);
    assert.match(text(cards[0]), /Second Group.*Collections/);
    nodes(cards[0]).find((node) => node.tag === 'button' && text(node).includes('Open Group')).listeners.click();
    assert.equal(model.groupId, 'g2');
    assert.match(text(nodes(main).find((node) => node.attributes?.['aria-label'] === 'Breadcrumb')), /Collections.*Second Group/);
  }
});

test('global search from a folder restores the existing file view and file search on clear', () => {
  for (const isGuest of [false, true]) {
    const ui = setup();
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    ui.document.getElementById = (id) => nodes(main).find((node) => node.attributes?.id === id);
    ui.setMain(main);
    const model = isGuest ? ui.guest : ui.state;
    model.groups = [{ id: 'g', name: 'Artwork' }];
    model.collections = [{ id: 'c', name: 'Current', groupId: 'g' }, { id: 'other', name: 'Other', groupId: 'g' }];
    model.collection = model.collections[0];
    model.items = [{ id: 'folder', type: 'folder', name: 'Folder' }, { id: 'file', type: 'file', name: 'file.txt', parentId: 'folder' }];
    model.parentId = 'folder';
    model.search = 'file';
    (isGuest ? ui.renderGuestExplorer : ui.renderExplorer)();
    const input = nodes(main).find((node) => node.attributes?.placeholder === 'Search collections and groups');
    const content = main.children[2];
    const fileInput = nodes(content).find((node) => node.attributes?.placeholder === 'Search files');
    input.value = 'other'; input.listeners.input();
    assert.equal(content.hidden, true);
    assert.equal(main.children[1].hidden, false);
    assert.ok(nodes(main.children[1]).some((node) => node.textContent === 'Group: Artwork'));
    nodes(main.children[0]).find((node) => node.attributes?.['aria-label'] === 'Clear search').listeners.click();
    assert.equal(content.hidden, false);
    assert.equal(main.children[1].hidden, true);
    assert.equal(model.parentId, 'folder');
    assert.equal(fileInput.value, 'file');
    nodes(content).find((node) => node.attributes?.['aria-label'] === 'Clear search').listeners.click();
    assert.equal(model.search, '');
    assert.equal(model.parentId, 'folder');
    input.value = 'artwork'; input.listeners.input();
    const group = nodes(main.children[1]).find((node) => node.tag === 'article');
    nodes(group).find((node) => node.tag === 'button' && nodes(node).some((child) => child.textContent === 'Open Group')).listeners.click();
    assert.equal(model.groupId, 'g');
    if (!isGuest) assert.equal(model.view, 'collections');
  }
});

test('file navigation keeps the modal, respects folder order and preserves admin note drafts', async () => {
  for (const isGuest of [false, true]) {
    const ui = setup({ crypto: { randomUUID: () => 'id' } });
    const model = isGuest ? ui.guest : ui.state;
    model.collection = { id: 'c', name: 'Artwork' };
    model.items = [
      { id: 'b', type: 'file', name: 'file10.txt', parentId: null, size: 2 },
      { id: 'folder', type: 'folder', name: 'Folder', parentId: null },
      { id: 'other', type: 'file', name: 'file3.txt', parentId: 'folder', size: 2 },
      { id: 'a', type: 'file', name: 'file2.txt', parentId: null, size: 2, note: 'saved' }
    ];
    await (isGuest ? ui.openGuestViewer : ui.openViewer)(model.items[3]);
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
    const modal = ui.body.children[0].children[0];
    assert.match(text(modal), /1 of 2/);
    assert.ok(!nodes(modal).some((node) => node.attributes?.['aria-label'] === 'Previous file'));
    if (!isGuest) nodes(modal).filter((node) => node.tag === 'textarea')[0].value = 'unsaved note';
    await nodes(modal).find((node) => node.attributes?.['aria-label'] === 'Next file').listeners.click();
    assert.equal(ui.body.children.length, 1);
    assert.equal(modal.attributes['aria-label'], 'file10.txt');
    assert.match(text(modal), /2 of 2/);
    assert.ok(!nodes(modal).some((node) => node.attributes?.['aria-label'] === 'Next file'));
    let prevented = false;
    ui.document.dispatch('keydown', { key: 'ArrowLeft', target: { tagName: 'TEXTAREA' }, preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
    assert.equal(modal.attributes['aria-label'], 'file10.txt');
    ui.document.dispatch('keydown', { key: 'ArrowLeft', target: { tagName: 'BODY' }, preventDefault() { prevented = true; } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prevented, true);
    assert.equal(modal.attributes['aria-label'], 'file2.txt');
    if (!isGuest) assert.match(text(nodes(modal).filter((node) => node.tag === 'textarea')[0]), /unsaved note/);
    nodes(modal).find((node) => node.attributes?.['aria-label'] === 'Close').listeners.click();
    ui.document.dispatch('keydown', { key: 'ArrowRight', target: { tagName: 'BODY' }, preventDefault() { throw new Error('closed listener'); } });
  }
});

test('ZIP navigation skips folders and cancels the previous entry preview', async () => {
  const ui = setup({ AbortController, DOMException, WritableStream, Blob, File });
  ui.guest.collection = { id: 'c' };
  const extracted = [];
  let cancelled = false;
  const entry = (filename, pending = false) => ({
    filename, uncompressedSize: 1, compressedSize: 1,
    async getData(stream, { signal }) {
      extracted.push(filename);
      if (pending) {
        await new Promise((resolve, reject) => signal.addEventListener('abort', () => {
          cancelled = true;
          reject(new DOMException('Cancelled', 'AbortError'));
        }, { once: true }));
      }
      const writer = stream.getWriter();
      await writer.write(new Uint8Array([1]));
      await writer.close();
      writer.releaseLock();
    }
  });
  const entries = [
    entry('file10.pdf'),
    { filename: 'Folder/', directory: true },
    entry('file2.pdf', true)
  ];
  let loads = 0;
  ui.setZipLoader(async () => { loads += 1; return entries; });
  ui.setPdfPreview(async () => ({ preview: null }));
  await ui.openZipExplorer({ id: 'zip', name: 'archive.zip' }, true);
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  nodes(ui.body).find((node) => node.className?.includes('tile') && text(node).includes('file2.pdf')).listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(extracted, ['file2.pdf']);
  assert.match(text(ui.body), /1 of 2/);
  await nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'Next file').listeners.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(text(ui.body), /2 of 2/);
  assert.match(text(ui.body), /file10\.pdf/);
  assert.equal(cancelled, true);
  assert.deepEqual(extracted, ['file2.pdf', 'file10.pdf']);
  assert.equal(loads, 3);
});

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
  assert.match(text(admin), /Share Collection/);
  assert.doesNotMatch(text(visitor), /Share Collection/);
  assert.match(text(collectionSidebar(collection, () => {}, null, true)), /Share Collection/);
  assert.doesNotMatch(text(collectionSidebar(collection, () => {}, null, true)), /Edit Collection/);
  assert.doesNotMatch(text(collectionSidebar({ ...collection, status: 'draft' }, () => {}, () => {})), /Share Collection/);
});

test('access tree nests descendants and only offers delegates direct management', async () => {
  const rows = [
    { id: 'child', parentId: 'manager', email: 'child@example.com', authorizer: 'manager@example.com',
      active: true, effective: true, canDelegate: true, scope: 'full', collections: [], createdAt: 1700000000000, lastAccess: 1700000000000, manageable: true },
    { id: 'grandchild', parentId: 'child', email: 'grandchild@example.com', authorizer: 'child@example.com',
      active: true, effective: true, canDelegate: false, scope: 'full', collections: [], createdAt: 1700000000000, lastAccess: null, manageable: false }
  ];
  for (const isGuest of [true, false]) {
    const ui = setup({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ authorizations: rows }) }) });
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    ui.setMain(main);
    ui.guest.session = { scope: 'full' };
    ui.renderAccess(isGuest);
    await new Promise((resolve) => setImmediate(resolve));
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
    const branches = nodes(main).filter((node) => node.tag === 'details');
    assert.equal(branches.length, 2);
    assert.ok(nodes(branches[0]).includes(branches[1]));
    assert.equal(branches[0].attributes.open, '');
    assert.match(text(branches[0]), /Authorized:.*Last access:/);
    assert.match(text(branches[1]), /Cannot authorize others/);
    assert.match(text(branches[1]), /No recorded access/);
    assert.equal(nodes(branches[1]).filter((node) => node.tag === 'button').length, isGuest ? 0 : 2);
    assert.equal(nodes(branches[0]).filter((node) => node.tag === 'button').length, isGuest ? 2 : 4);
  }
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
  assert.ok(nodes(main).some((node) => node.attributes?.['aria-label'] === 'Download Folder'));
  nodes(main).find((node) => node.attributes?.['aria-label'] === 'List view').listeners.click();
  assert.ok(nodes(main).some((node) => node.attributes?.['aria-label'] === 'Download Folder'));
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
  assert.ok(!nodes(main).some((node) => node.className === 'upload-drop-hint'));
});

test('a slower guest collection request cannot replace a later selection', async () => {
  let release;
  const ui = setup({
    fetch: async (url, options) => {
      const { collectionId } = JSON.parse(options.body);
      if (collectionId === 'first') await new Promise((resolve) => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({
        collection: { id: collectionId, name: collectionId }, items: [], previewExpiresIn: 300
      }) };
    }
  });
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  ui.setMain(main);
  const first = ui.openGuestCollection({ id: 'first' });
  await ui.openGuestCollection({ id: 'second' });
  assert.equal(ui.guest.collection.id, 'second');
  release();
  await first;
  assert.equal(ui.guest.collection.id, 'second');
});

test('activity table combines server filters, pages and expandable technical details', async () => {
  const requests = [];
  let searchCallback;
  const ui = setup({
    setTimeout: (callback) => { searchCallback = callback; return 1; },
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      return { ok: true, status: 200, json: async () => ({
        events: [{ email: 'alex@example.com', userName: 'Alex', type: 'download_requested',
          collectionName: 'Artwork', assetName: 'file.pdf', time: 1700000000000, ip: '192.0.2.1', userAgent: 'Browser' }],
        users: [{ value: 'alex@example.com', name: 'Alex' }], activities: ['download_requested'],
        total: 60, page: request.page, pageSize: request.pageSize
      }) };
    }
  });
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  const control = (label) => nodes(main).find((node) => node.attributes?.['aria-label'] === label);
  ui.setMain(main);
  ui.state.view = 'activity';
  await ui.renderActivity();
  assert.equal(requests[0].page, 1);
  assert.equal(requests[0].pageSize, 25);
  assert.equal(requests[0].sortBy, 'date');
  assert.equal(requests[0].sortOrder, 'desc');
  assert.match(text(main), /Alex/);
  assert.match(text(main), /Download Requested/);
  const details = nodes(main).find((node) => node.className === 'activity-detail-row');
  assert.equal(details.hidden, true);
  const toggle = control('Show event details');
  toggle.listeners.click();
  assert.equal(details.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  assert.match(text(details), /192\.0\.2\.1/);
  assert.match(text(details), /Browser/);

  const user = control('Filter by user');
  user.value = 'alex@example.com';
  await user.listeners.change();
  const activity = control('Filter by activity');
  activity.value = 'download_requested';
  await activity.listeners.change();
  const search = control('Search activity');
  search.value = 'Artwork';
  search.listeners.input();
  await searchCallback();
  assert.equal(requests.at(-1).query, 'Artwork');
  const range = control('Date range');
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  for (const [value, days] of [['today', 0], ['yesterday', -1], ['7days', -6], ['30days', -29]]) {
    range.value = value;
    await range.listeners.change();
    const start = new Date(midnight);
    start.setDate(start.getDate() + days);
    const end = new Date(midnight);
    if (value !== 'yesterday') end.setDate(end.getDate() + 1);
    assert.equal(requests.at(-1).from, start.getTime());
    assert.equal(requests.at(-1).to, end.getTime());
  }
  range.value = 'custom';
  await range.listeners.change();
  const from = control('Start date');
  const to = control('End date');
  from.value = '2024-01-01';
  await from.listeners.change();
  to.value = '2024-01-03';
  await to.listeners.change();
  assert.equal(requests.at(-1).user, 'alex@example.com');
  assert.equal(requests.at(-1).activity, 'download_requested');
  assert.equal(requests.at(-1).from, new Date('2024-01-01T00:00:00').getTime());
  assert.equal(requests.at(-1).to, new Date('2024-01-04T00:00:00').getTime());
  await nodes(main).find((node) => node.tag === 'button' && text(node).trim() === 'Next').listeners.click();
  assert.equal(requests.at(-1).page, 2);
  const size = control('Results per page');
  size.value = '50';
  await size.listeners.change();
  assert.equal(requests.at(-1).pageSize, 50);
  assert.equal(requests.at(-1).page, 1);
  await nodes(main).find((node) => node.tag === 'button' && text(node).trim().startsWith('User')).listeners.click();
  assert.equal(requests.at(-1).sortBy, 'user');
  assert.equal(requests.at(-1).sortOrder, 'asc');
  await nodes(main).find((node) => node.tag === 'button' && text(node).trim() === 'Reset Filters').listeners.click();
  assert.equal(requests.at(-1).user, '');
  assert.equal(requests.at(-1).activity, '');
  assert.equal(requests.at(-1).query, '');
  assert.equal(requests.at(-1).from, undefined);
});

test('a slower activity filter response cannot replace newer results', async () => {
  let release;
  const ui = setup({
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      if (request.user === 'first@example.com') await new Promise((resolve) => { release = resolve; });
      return { ok: true, status: 200, json: async () => ({
        events: [{ email: request.user || 'initial@example.com', type: 'auth_success', time: 1700000000000 }],
        users: [{ value: 'first@example.com', name: 'First' }, { value: 'second@example.com', name: 'Second' }],
        activities: ['auth_success'], total: 1, page: 1, pageSize: 25
      }) };
    }
  });
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const tableText = () => nodes(nodes(main).find((node) => node.tag === 'tbody')).map((child) => child.textContent || '').join(' ');
  ui.setMain(main);
  ui.state.view = 'activity';
  await ui.renderActivity();
  const user = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Filter by user');
  user.value = 'first@example.com';
  const first = user.listeners.change();
  user.value = 'second@example.com';
  await user.listeners.change();
  release();
  await first;
  assert.match(tableText(), /second@example\.com/);
  assert.doesNotMatch(tableText(), /first@example\.com/);
});

test('admin and visitor select current-level items in grid and list and clear on navigation', () => {
  for (const isGuest of [false, true]) {
    const ui = setup();
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
    const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
    ui.document.getElementById = (id) => nodes(main).find((node) => node.attributes?.id === id);
    ui.setMain(main);
    const model = isGuest ? ui.guest : ui.state;
    model.collection = { id: 'c', name: 'Artwork' };
    model.items = [
      { id: 'folder', type: 'folder', name: 'Folder', parentId: null },
      { id: 'file', type: 'file', name: 'file.txt', parentId: null, size: 5 },
      { id: 'nested', type: 'file', name: 'nested.txt', parentId: 'folder', size: 3 }
    ];
    (isGuest ? ui.renderGuestExplorer : ui.renderExplorer)();
    let all = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Select all');
    all.checked = true; all.listeners.change();
    assert.deepEqual([...model.selected].sort(), ['file', 'folder']);
    assert.match(text(main), /2 selected/);
    assert.match(text(main), /Download Selected/);
    nodes(main).find((node) => node.attributes?.['aria-label'] === 'List view').listeners.click();
    assert.equal(model.selected.size, 2);
    nodes(main).find((node) => node.tag === 'button' && text(node).trim() === 'Deselect All').listeners.click();
    assert.equal(model.selected.size, 0);
    all = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Select all');
    all.checked = true; all.listeners.change();
    nodes(main).find((node) => node.tag === 'button' && node.className === 'item-name' && text(node).trim() === 'Folder').listeners.click();
    assert.equal(model.parentId, 'folder');
    assert.equal(model.selected.size, 0);
    all = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Select all');
    all.checked = true; all.listeners.change();
    assert.deepEqual([...model.selected], ['nested']);
  }
});

test('administrator upload area remains visible in lists and subfolders', () => {
  const { state, renderExplorer, setMain, document } = setup();
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  document.getElementById = (id) => nodes(main).find((node) => node.attributes?.id === id);
  setMain(main);
  state.collection = { id: 'c', name: 'Artwork' };
  state.items = [
    { id: 'folder', type: 'folder', name: 'Folder', parentId: null },
    { id: 'file', type: 'file', name: 'art.pdf', parentId: 'folder', size: 12 }
  ];
  const hint = () => nodes(main).find((node) => node.className === 'upload-drop-hint');
  renderExplorer();
  assert.equal(hint().children[0].textContent, 'Drag & drop files or folders here');
  const workspace = nodes(main).find((node) => node.className === 'explorer-workspace');
  assert.ok(workspace.listeners.dragover && workspace.listeners.drop);
  nodes(main).find((node) => node.attributes?.['aria-label'] === 'List view').listeners.click();
  assert.ok(hint());
  nodes(main).find((node) => node.tag === 'button' && node.className === 'item-name').listeners.click();
  assert.equal(state.parentId, 'folder');
  assert.ok(hint());
  assert.ok(nodes(main).some((node) => node.className === 'admin-list list' || node.className === 'list admin-list'));
});

test('dropped files and paginated nested folders retain their paths, including empty folders', async () => {
  const { collectDropped } = setup();
  const file = (name) => ({ name, size: 1 });
  const fileEntry = (name) => ({ isFile: true, name, file: (resolve) => resolve(file(name)) });
  const folder = (name, batches) => ({
    name, createReader() {
      let index = 0;
      return { readEntries(resolve) { resolve(batches[index++] || []); } };
    }
  });
  const nested = folder('Root', [[fileEntry('a.txt')], [folder('Nested', [[fileEntry('b.txt')]]), folder('Empty', [])]]);
  const result = await collectDropped({
    items: [
      { kind: 'file', webkitGetAsEntry: () => nested },
      { kind: 'file', getAsFile: () => file('loose.txt') }
    ]
  });
  assert.deepEqual(Array.from(result.files, (item) => `${item.dir}/${item.file.name}`),
    ['Root/a.txt', 'Root/Nested/b.txt', '/loose.txt']);
  assert.deepEqual(Array.from(result.dirs), ['Root', 'Root/Nested', 'Root/Empty']);
  await assert.rejects(collectDropped({ items: [{ kind: 'file', getAsFile: () => null }] }), /could not be read/);
});

test('drop retains its original collection and folder while entries are read', async () => {
  const requests = [];
  const { state, renderExplorer, setMain, setUploadBusy, jobs, document } = setup({
    crypto: { randomUUID: () => 'job' }, clearTimeout() {},
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      return { ok: true, json: async () => ({ folders: { 'Root/Nested': 'destination' } }) };
    }
  });
  const main = { children: [], replaceChildren(...children) { this.children = children; } };
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  document.getElementById = (id) => nodes(main).find((node) => node.attributes?.id === id);
  setMain(main);
  setUploadBusy();
  state.collection = { id: 'original', name: 'Artwork' };
  state.parentId = 'original-folder';
  renderExplorer();
  let release;
  const entry = { isFile: true, name: 'file.txt', file: (resolve) => { release = resolve; } };
  const folder = (name, child) => ({
    name, createReader() {
      let read = false;
      return { readEntries(resolve) { resolve(read ? [] : (read = true, [child])); } };
    }
  });
  const workspace = nodes(main).find((node) => node.className === 'explorer-workspace');
  const pending = workspace.listeners.drop({ preventDefault() {}, dataTransfer: {
    types: ['Files'], items: [{ kind: 'file', webkitGetAsEntry: () => folder('Root', folder('Nested', entry)) }]
  } });
  while (!release) await Promise.resolve();
  state.collection = { id: 'other', name: 'Other' };
  state.parentId = 'other-folder';
  release({ name: 'file.txt', size: 10, lastModified: 1 });
  await pending;
  assert.equal(requests[0].collectionId, 'original');
  assert.equal(requests[0].parentId, 'original-folder');
  assert.equal(jobs[0].collectionId, 'original');
  assert.equal(jobs[0].parentId, 'destination');
});

test('folder download streams signed files into ZIP64 and preserves paths', async () => {
  const entries = [];
  const requests = [];
  let closed = false;
  const sink = new WritableStream({ write() {}, close() { closed = true; } });
  const { downloadFolder } = setup({
    window: { addEventListener() {}, showSaveFilePicker: async () => ({ createWritable: async () => sink }) },
    AbortController, DOMException, WritableStream, TransformStream,
    fetch: async () => new Response('hello'),
    zip: { ZipWriter: class {
      constructor(output, options) { assert.equal(options.zip64, true); this.output = output.getWriter(); }
      async add(path, stream) {
        entries.push(path);
        if (stream) {
          const reader = stream.getReader();
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            await this.output.write(chunk.value);
          }
        }
      }
      async close() { await this.output.close(); }
    } }
  });
  const request = async (action, data) => {
    requests.push({ action, id: data.id });
    if (action === 'folder.download') return { name: 'Artwork', entries: [
      { type: 'folder', path: 'Artwork/' },
      { type: 'folder', path: 'Artwork/Sub/' },
      { id: 'file', type: 'file', path: 'Artwork/Sub/ñ.txt', size: 5 }
    ] };
    return { url: 'https://storage.test/signed' };
  };
  await downloadFolder({ id: 'folder', name: 'Artwork' }, 'collection', request);
  assert.deepEqual(entries, ['Artwork/', 'Artwork/Sub/', 'Artwork/Sub/ñ.txt']);
  assert.deepEqual(requests, [{ action: 'folder.download', id: 'folder' }, { action: 'asset.sign', id: 'file' }]);
  assert.equal(closed, true);
});

test('selected files and folders are combined into one ZIP using authorized manifests and signed URLs', async () => {
  const paths = [];
  const requests = [];
  const { downloadArchive } = setup({
    window: { addEventListener() {}, showSaveFilePicker: async () => ({ createWritable: async () => new WritableStream({ write() {} }) }) },
    AbortController, DOMException, WritableStream, TransformStream,
    fetch: async () => new Response('hello'),
    zip: { ZipWriter: class {
      constructor(output) { this.output = output.getWriter(); }
      async add(path, stream) {
        paths.push(path);
        if (stream) { const reader = stream.getReader(); while (!(await reader.read()).done) {} }
      }
      async close() { await this.output.close(); }
    } }
  });
  const request = async (action, data) => {
    requests.push(`${action}:${data.id}`);
    return action === 'folder.download' ? { entries: [
      { type: 'folder', path: 'Folder/' }, { type: 'folder', path: 'Folder/Empty/' },
      { type: 'file', path: 'Folder/nested.txt', id: 'nested', size: 5 }
    ] } : { url: 'https://storage.test/signed' };
  };
  await downloadArchive([{ id: 'folder', type: 'folder', name: 'Folder' },
    { id: 'file', type: 'file', name: 'file.txt', size: 5 }], 'collection', request);
  assert.deepEqual(paths, ['Folder/', 'Folder/Empty/', 'Folder/nested.txt', 'file.txt']);
  assert.deepEqual(requests, ['folder.download:folder', 'asset.sign:nested', 'asset.sign:file']);
});

test('ZIP explorer builds virtual folders, filters macOS artifacts and rejects unsafe paths', () => {
  const { zipTree } = setup();
  const nodes = zipTree([
    { filename: 'Labels/Sub/ñ.png', directory: false },
    { filename: 'Labels/Empty/', directory: true },
    { filename: '__MACOSX/._label', directory: false },
    { filename: 'Labels/.DS_Store', directory: false },
    { filename: 'Labels/._photo.png', directory: false }
  ]);
  assert.deepEqual([...nodes.keys()], ['Labels', 'Labels/Sub', 'Labels/Sub/ñ.png', 'Labels/Empty']);
  assert.equal(nodes.get('Labels/Sub/ñ.png').parent, 'Labels/Sub');
  assert.throws(() => zipTree([{ filename: '../bad.txt' }]), /unsupported file path/);
  assert.throws(() => zipTree([{ filename: 'x' }, { filename: 'x/file.txt' }]), /conflicting file paths/);
});

test('ZIP explorer selects folders and files in either view and exports their relative paths', async () => {
  const paths = [];
  const modes = [];
  const ui = setup({
    window: { addEventListener() {}, showSaveFilePicker: async () => ({ createWritable: async () => new WritableStream({ write() {} }) }) },
    AbortController, DOMException, WritableStream, TransformStream,
    zip: { ZipWriter: class {
      constructor(output) { this.output = output.getWriter(); }
      async add(path, stream) {
        paths.push(path);
        if (stream) { const reader = stream.getReader(); while (!(await reader.read()).done) {} }
      }
      async close() { await this.output.close(); }
    } }
  });
  const entry = (filename, data) => ({
    filename, compressedSize: data.length, uncompressedSize: data.length, signature: filename,
    async getData(stream) {
      const writer = stream.getWriter();
      await writer.write(new TextEncoder().encode(data));
      await writer.close();
      writer.releaseLock();
    }
  });
  const entries = [entry('Folder/Sub/file.txt', 'hello'), { filename: 'Folder/Empty/', directory: true }, entry('loose.txt', 'world')];
  ui.setZipLoader(async (item, collection, request, signal, mode) => { modes.push(mode); return entries; });
  ui.guest.collection = { id: 'c' };
  await ui.openZipExplorer({ id: 'zip', name: 'package.zip' }, true);
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  let all = nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'Select all');
  all.checked = true; all.listeners.change();
  assert.match(text(ui.body), /2 selected/);
  nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'List view').listeners.click();
  await nodes(ui.body).find((node) => node.tag === 'button' && text(node).trim() === 'Download Selected').listeners.click();
  assert.deepEqual(paths, ['Folder/', 'Folder/Sub/', 'Folder/Sub/file.txt', 'Folder/Empty/', 'loose.txt']);
  assert.deepEqual(modes, [undefined, 'download']);
  nodes(ui.body).find((node) => node.tag === 'button' && node.className === 'item-name' && text(node).trim() === 'Folder').listeners.click();
  assert.match(text(ui.body), /0 selected/);
  all = nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'Select all');
  all.checked = true; all.listeners.change();
  assert.match(text(ui.body), /2 selected/);
});

test('ZIP explorer produces a readable ZIP with original nested file contents', async () => {
  await import('../../primelinedam/vendor/zip.min.js');
  const zip = globalThis.zip;
  const chunks = [];
  const ui = setup({
    window: { addEventListener() {}, showSaveFilePicker: async () => ({
      createWritable: async () => new WritableStream({ write(chunk) { chunks.push(chunk); } })
    }) },
    AbortController, DOMException, WritableStream, TransformStream, zip
  });
  const source = new zip.ZipWriter(new zip.BlobWriter(), { useWebWorkers: false });
  await source.add('Labels/Sub/ñ.txt', new zip.TextReader('hello'));
  await source.add('Labels/Empty/', null, { directory: true });
  const original = await source.close();
  ui.setZipLoader(async () => {
    const sourceReader = new zip.ZipReader(new zip.BlobReader(original), { useWebWorkers: false });
    const entries = await sourceReader.getEntries();
    await sourceReader.close();
    return entries;
  });
  ui.guest.collection = { id: 'c' };
  await ui.openZipExplorer({ id: 'zip', name: 'package.zip' }, true);
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ').trim();
  const all = nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'Select all');
  all.checked = true; all.listeners.change();
  await nodes(ui.body).find((node) => node.tag === 'button' && text(node) === 'Download Selected').listeners.click();
  const reader = new zip.ZipReader(new zip.BlobReader(new Blob(chunks)), { useWebWorkers: false });
  const result = await reader.getEntries();
  assert.deepEqual(result.map((item) => item.filename), ['Labels/', 'Labels/Sub/', 'Labels/Sub/ñ.txt', 'Labels/Empty/']);
  assert.equal(await result[2].getData(new zip.TextWriter(), { useWebWorkers: false }), 'hello');
  await reader.close();
});

test('ZIP explorer discards incomplete output when an entry exceeds its declared size', async () => {
  await import('../../primelinedam/vendor/zip.min.js');
  let aborted = false;
  const ui = setup({
    window: { addEventListener() {}, showSaveFilePicker: async () => ({
      createWritable: async () => new WritableStream({ write() {}, abort() { aborted = true; } })
    }) },
    AbortController, DOMException, WritableStream, TransformStream, zip: globalThis.zip
  });
  const entry = {
    filename: 'Folder/bad.txt', compressedSize: 1, uncompressedSize: 1, signature: 1,
    async getData(stream) {
      const writer = stream.getWriter();
      try { await writer.write(new Uint8Array([1, 2])); await writer.close(); }
      finally { writer.releaseLock(); }
    }
  };
  ui.setZipLoader(async () => [entry]);
  ui.guest.collection = { id: 'c' };
  await ui.openZipExplorer({ id: 'zip', name: 'package.zip' }, true);
  const nodes = (node) => node ? [node, ...(node.children || []).flatMap(nodes)] : [];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ').trim();
  const all = nodes(ui.body).find((node) => node.attributes?.['aria-label'] === 'Select all');
  all.checked = true; all.listeners.change();
  await nodes(ui.body).find((node) => node.tag === 'button' && text(node) === 'Download Selected').listeners.click();
  assert.equal(aborted, true);
});

test('ZIP extraction checks actual size, CRC and output limits', async () => {
  const { extractZipEntry } = setup({ WritableStream });
  const bytes = [];
  const output = () => new WritableStream({ write(chunk) { bytes.push(...chunk); } });
  const entry = {
    compressedSize: 2, uncompressedSize: 3,
    async getData(stream, options) {
      assert.equal(options.checkCrc32, true);
      const writer = stream.getWriter();
      try { await writer.write(new Uint8Array([1, 2, 3])); await writer.close(); }
      finally { writer.releaseLock(); }
    }
  };
  await extractZipEntry(entry, output(), 3, new AbortController().signal);
  assert.deepEqual(bytes, [1, 2, 3]);
  await assert.rejects(extractZipEntry({ ...entry, uncompressedSize: 2 }, output(), 3, new AbortController().signal), /exceeds its expected size/);
  await assert.rejects(extractZipEntry(entry, output(), 2, new AbortController().signal), /too large/);
  await assert.rejects(extractZipEntry({ ...entry, encrypted: true }, output(), 3, new AbortController().signal), /Password-protected/);
});

test('ZIP reader falls back to bounded full download only for small archives', async () => {
  let downloads = 0;
  const { loadZipArchive } = setup({
    Blob, DOMException,
    fetch: async () => { downloads += 1; return new Response('1234'); },
    zip: {
      HttpRangeReader: class { async init() { throw new Error('Range unavailable'); } },
      BlobReader: class { constructor(blob) { this.blob = blob; } readUint8Array() {} },
      ZipReader: class {
        async *getEntriesGenerator() { yield { filename: 'file.txt' }; }
        async close() {}
      }
    }
  });
  const request = async () => ({ url: 'https://storage.test/signed' });
  const signal = new AbortController().signal;
  const entries = await loadZipArchive({ id: 'zip', size: 4 }, 'collection', request, signal);
  assert.equal(entries[0].filename, 'file.txt');
  await assert.rejects(loadZipArchive({ id: 'zip', size: 64 * 1024 * 1024 + 1 }, 'collection', request, signal), /too large/);
  assert.equal(downloads, 1);
});

test('ZIP reader rejects oversized directories and more than 5000 entries', async () => {
  let oversized = false;
  const { loadZipArchive } = setup({
    zip: {
      HttpRangeReader: class { async init() {} readUint8Array() {} },
      ZipReader: class {
        constructor(source) { this.source = source; }
        async *getEntriesGenerator() {
          if (oversized) this.source.readUint8Array(0, 8 * 1024 * 1024 + 1);
          for (let i = 0; i < 5001; i += 1) yield { filename: `${i}.txt` };
        }
        async close() {}
      }
    }
  });
  const request = async () => ({ url: 'https://storage.test/signed' });
  const signal = new AbortController().signal;
  await assert.rejects(loadZipArchive({ id: 'zip', size: 10 }, 'collection', request, signal), /too many entries/);
  oversized = true;
  await assert.rejects(loadZipArchive({ id: 'zip', size: 10 }, 'collection', request, signal), /directory is too large/);
});

test('font previews support custom text and size and release the FontFace', async () => {
  const fonts = new Set();
  const { createFontPreview, isFontFile, document } = setup({
    AbortController, crypto: { randomUUID: () => 'font-id' },
    FontFace: class { constructor(family) { this.family = family; } async load() { return this; } }
  });
  document.fonts = fonts;
  for (const name of ['test.ttf', 'test.OTF', 'test.woff', 'test.woff2']) assert.equal(isFontFile(name), true);
  const stage = { children: [], replaceChildren(...children) { this.children = children; } };
  const preview = createFontPreview({ type: 'file', name: 'test.ttf', size: 4 }, stage);
  await preview.show(async () => new ArrayBuffer(4));
  assert.equal(fonts.size, 1);
  const nodes = (node) => [node, ...(node.children || []).flatMap(nodes)];
  const all = nodes(stage);
  const textarea = all.find((node) => node.attributes?.['aria-label'] === 'Custom preview text');
  const size = all.find((node) => node.attributes?.['aria-label'] === 'Font size');
  const specimen = all.find((node) => node.className === 'font-specimen');
  textarea.value = 'Custom sample';
  textarea.listeners.input();
  size.value = '48';
  size.listeners.input();
  assert.equal(specimen.children[4].textContent, 'Custom sample');
  assert.equal(specimen.style.fontSize, '48px');
  preview.dispose();
  assert.equal(fonts.size, 0);
});

test('invalid, oversized or closed font previews never retain a font', async () => {
  const fonts = new Set();
  let resolveLoad;
  let markLoading;
  const loading = new Promise((resolve) => { markLoading = resolve; });
  let invalid = false;
  const { createFontPreview, document } = setup({
    AbortController, crypto: { randomUUID: () => 'font-id' }, console: { warn() {} },
    FontFace: class {
      async load() {
        if (invalid) throw new Error('Invalid font');
        await new Promise((resolve) => { resolveLoad = resolve; markLoading(); });
        return this;
      }
    }
  });
  document.fonts = fonts;
  const stage = { children: [], replaceChildren(...children) { this.children = children; } };
  const preview = createFontPreview({ type: 'file', name: 'test.woff2', size: 4 }, stage);
  const pending = preview.show(async () => new ArrayBuffer(4));
  await loading;
  preview.dispose();
  resolveLoad();
  await pending;
  assert.equal(fonts.size, 0);
  invalid = true;
  const broken = createFontPreview({ type: 'file', name: 'broken.otf', size: 4 }, stage);
  await broken.show(async () => new ArrayBuffer(4));
  assert.equal(stage.children[0].className, 'ft ');
  const tooLarge = createFontPreview({ type: 'file', name: 'big.ttf', size: 16 * 1024 * 1024 + 1 }, stage);
  await tooLarge.show(() => { throw new Error('Should not read oversized fonts'); });
  assert.equal(stage.children[0].className, 'ft ');
  assert.equal(fonts.size, 0);
});

test('automatic preview eligibility respects supported formats and size limits', () => {
  const { canGeneratePreview } = setup();
  for (const name of ['design.ai', 'design.PSD', 'design.CDR', 'document.pdf', 'photo.jpg', 'photo.png', 'photo.webp', 'art.svg']) {
    assert.equal(canGeneratePreview(name, 100), true);
    assert.equal(canGeneratePreview(name, 40 * 1024 * 1024 + 1), false);
  }
  assert.equal(canGeneratePreview('layout.indd', 100), false);
  assert.equal(canGeneratePreview('empty.pdf', 0), false);
});

test('CDR preview selects the largest page image and falls back to thumbnails', async () => {
  const objects = new Map();
  let entries = [];
  let nextUrl = 0;
  const urlApi = {
    createObjectURL(blob) { const url = `blob:${nextUrl++}`; objects.set(url, blob); return url; },
    revokeObjectURL(url) { objects.delete(url); }
  };
  const { generateCdrPreview, generatePreview, document } = setup({
    Blob, File, WritableStream, DOMException, URL: urlApi, console: { warn() {} },
    Image: class {
      set src(url) {
        objects.get(url).text().then((text) => {
          if (text === 'invalid') { this.onerror(); return; }
          [this.naturalWidth, this.naturalHeight] = text.split('x').map(Number);
          this.onload();
        });
      }
    },
    zip: {
      BlobReader: class { readUint8Array() {} },
      ZipReader: class {
        async *getEntriesGenerator() { yield* entries; }
        async close() {}
      }
    }
  });
  const originalCreate = document.createElement;
  document.createElement = (tag) => tag === 'canvas' ? {
    getContext: () => ({ drawImage() {} }),
    toBlob(callback) { callback(new Blob([`${this.width}x${this.height}`])); }
  } : originalCreate(tag);
  const entry = (filename, content, options = {}) => ({
    filename, compressedSize: content.length, uncompressedSize: content.length, ...options,
    async getData(stream, settings) {
      assert.equal(settings.checkCrc32, true);
      const writer = stream.getWriter();
      try { await writer.write(new TextEncoder().encode(content)); await writer.close(); }
      finally { writer.releaseLock(); }
    }
  });
  const cdr = new File([new Uint8Array([0x50, 0x4b, 3, 4])], 'art.CDR');
  entries = [
    entry('metadata/thumbnails/large.png', '2000x1500'),
    entry('previews/page1.png', '200x100'),
    entry('previews/page1-high.png', '1000x800'),
    entry('previews/page2.png', 'invalid'),
    entry('artwork/actual.png', '3000x3000')
  ];
  assert.equal(await (await generateCdrPreview(cdr)).text(), '1000x800');
  entries = [entry('previews/page1.png', 'invalid'), entry('metadata/thumbnails/thumb.png', '200x100')];
  assert.equal(await (await generateCdrPreview(cdr)).text(), '200x100');
  entries = [entry('previews/page1.png', 'invalid'), entry('previews/too-large.png', '200x100', { uncompressedSize: 9 * 1024 * 1024 })];
  assert.equal(await generateCdrPreview(cdr), null);
  assert.equal(await generatePreview(new File(['not a ZIP'], 'art.cdr')), null);
  assert.equal(objects.size, 0);
});

test('embedded preview custom thumbnails override in-flight work and closing aborts loading', async () => {
  let rejectRequest;
  const { createEmbeddedViewer } = setup({ AbortController, console: { warn() {} }, URL: { revokeObjectURL() {} } });
  const stage = { children: [], replaceChildren(...children) { this.children = children; } };
  const viewer = createEmbeddedViewer({ type: 'file', name: 'art.cdr', size: 10 }, stage, false);
  viewer.set(null);
  const pending = viewer.show('collection', () => new Promise((resolve, reject) => { rejectRequest = reject; }));
  viewer.set('custom.webp');
  rejectRequest(new Error('Network failed'));
  await pending;
  assert.equal(stage.children[0].attributes.src, 'custom.webp');
  let signal;
  const closing = viewer.show('collection', (action, data, requestSignal) => {
    signal = requestSignal;
    return new Promise((resolve, reject) => { rejectRequest = reject; });
  });
  viewer.dispose();
  assert.equal(signal.aborted, true);
  rejectRequest(new Error('Cancelled'));
  await closing;
  const ai = createEmbeddedViewer({ type: 'file', name: 'art.ai', size: 10 }, stage, false);
  ai.set(null);
  assert.equal(stage.children[0].className, 'preview-unavailable');
  ai.set('custom.webp');
  assert.equal(stage.children[0].attributes.src, 'custom.webp');
  ai.dispose();
});

test('AI warning detection recognizes split PDF text without rejecting ordinary artwork', () => {
  const { isIllustratorWarning } = setup();
  assert.equal(isIllustratorWarning([{ str: 'This is an Adobe Illustrator File that was saved without PDF' }, { str: 'Content.' }]), true);
  assert.equal(isIllustratorWarning([{ str: 'Archivo de Adobe Illustrator guardado sin contenido PDF' }]), true);
  assert.equal(isIllustratorWarning([{ str: 'Adobe Illustrator artwork' }, { str: 'PDF compatible' }]), false);
});

test('AI previews prefer PDF artwork and fall back to valid XMP JPEG thumbnails', async () => {
  const imageNamespace = 'http://ns.adobe.com/xap/1.0/g/img/';
  const objects = new Map();
  const { generatePreview, setPdfPreview, document } = setup({
    Blob, File, atob, console: { warn() {} },
    URL: {
      createObjectURL(blob) { objects.set('blob:test', blob); return 'blob:test'; },
      revokeObjectURL(url) { objects.delete(url); }
    },
    Image: class {
      set src(url) {
        objects.get(url).arrayBuffer().then((data) => {
          if (new Uint8Array(data)[3] !== 1) { this.onerror(); return; }
          this.naturalWidth = 100;
          this.naturalHeight = 50;
          this.onload();
        });
      }
    },
    DOMParser: class {
      parseFromString(packet) {
        const values = {
          image: /<g:image>([\s\S]*?)<\/g:image>/.exec(packet)?.[1],
          format: /<g:format>([\s\S]*?)<\/g:format>/.exec(packet)?.[1]
        };
        const fields = Object.entries(values).filter(([, value]) => value !== undefined).map(([name, value]) => ({
          namespaceURI: imageNamespace, localName: name, textContent: value, getAttributeNS: () => null
        }));
        const entry = { getAttributeNS: () => null, getElementsByTagName: () => fields };
        const thumbnails = { getElementsByTagNameNS: () => [entry] };
        return {
          getElementsByTagName: () => [],
          getElementsByTagNameNS: (namespace, name) =>
            namespace === 'http://ns.adobe.com/xap/1.0/' && name === 'Thumbnails' && packet.includes('<a:Thumbnails>')
              ? [thumbnails] : []
        };
      }
    }
  });
  const originalCreate = document.createElement;
  document.createElement = (tag) => tag === 'canvas' ? {
    getContext: () => ({ drawImage() {} }),
    toBlob(callback) { callback(new Blob([`${this.width}x${this.height}`])); }
  } : originalCreate(tag);
  const packet = (image, format = 'JPEG') =>
    `<x:xmpmeta><a:Thumbnails><g:format>${format}</g:format><g:image>\n${image}\n</g:image></a:Thumbnails></x:xmpmeta>`;
  const valid = packet('/9j/AQ==');
  const pdf = new Blob(['PDF']);
  const file = (text) => new File([text], 'design.ai');
  setPdfPreview(async () => ({ preview: pdf }));
  assert.equal(await generatePreview(file(valid)), pdf);
  setPdfPreview(async () => ({ preview: null, xmp: valid }));
  assert.equal(await (await generatePreview(file('no raw xmp'))).text(), '100x50');
  setPdfPreview(async () => { throw new Error('Invalid PDF'); });
  assert.equal(await (await generatePreview(file(valid))).text(), '100x50');
  assert.equal(await generatePreview(file(packet('not base64!'))), null);
  assert.equal(await generatePreview(file(packet('/9j/AQ==', 'PNG'))), null);
  assert.equal(await generatePreview(file(packet('bm90IGpwZWc='))), null);
  assert.equal(await generatePreview(file(packet('/9j/Ag=='))), null);
  assert.equal(await generatePreview(file(valid.replace('a:Thumbnails', 'a:Other'))), null);
  assert.equal(objects.size, 0);
});

test('AI keeps a successful PDF preview when PDF.js cleanup fails', async () => {
  let metadataCalls = 0;
  const warnings = [];
  const preview = new Blob(['rendered']);
  const { generatePreview, document } = setup({
    Blob, clearTimeout() {}, console: { warn: (...args) => warnings.push(args) },
    mockPdfJs: async () => ({
      GlobalWorkerOptions: {},
      getDocument: () => ({
        promise: Promise.resolve({
          getPage: async () => ({
            getTextContent: async () => ({ items: [] }),
            getViewport: () => ({ width: 1, height: 1 }),
            render: () => ({ promise: Promise.resolve() })
          }),
          getMetadata: async () => { metadataCalls += 1; throw new Error('Unexpected XMP read'); }
        }),
        destroy: async () => { throw new Error('Cleanup failed'); }
      })
    })
  });
  const originalCreate = document.createElement;
  document.createElement = (tag) => tag === 'canvas' ? {
    getContext: () => ({ getImageData: () => ({ data: [10, 20, 30, 255] }) }),
    toBlob(callback) { callback(preview); }
  } : originalCreate(tag);
  const file = {
    name: 'art.ai', size: 4, arrayBuffer: async () => new ArrayBuffer(4),
    text: async () => { throw new Error('Unexpected XMP read'); }
  };
  assert.equal(await generatePreview(file), preview);
  assert.equal(metadataCalls, 0);
  assert.match(warnings[0][0], /cleanup failed/);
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

test('CMYK PSD files reach the worker and oversized composites retain thumbnail extraction', async () => {
  let posted;
  const { generatePsdPreview } = setup({
    clearTimeout() {},
    Worker: class {
      postMessage(message) { posted = message; this.onmessage({ data: { preview: null } }); }
      terminate() {}
    }
  });
  const header = new ArrayBuffer(26);
  const view = new DataView(header);
  new Uint8Array(header).set([56, 66, 80, 83]);
  view.setUint16(4, 1);
  view.setUint32(14, 100);
  view.setUint32(18, 100);
  view.setUint16(24, 4);
  const file = { slice: () => ({ arrayBuffer: async () => header }), arrayBuffer: async () => new ArrayBuffer(1) };
  assert.equal(await generatePsdPreview(file), null);
  assert.equal(posted.skipComposite, false);
  view.setUint32(18, 10000);
  assert.equal(await generatePsdPreview(file), null);
  assert.equal(posted.skipComposite, true);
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
  scheduleAutomaticPreview('collection', { ...asset, id: 'cdr', name: 'art.CDR' });
  assert.equal(previewJobs.length, 3);
  assert.equal(previewJobs[1].asset.path, 'new-path');
});

async function runPsdWorker(readPsd, bitmap = null, skipComposite = false) {
  const options = [];
  let result;
  let decoded = 0;
  let closed = 0;
  const context = {
    importScripts() {},
    Blob,
    console: { debug() {} },
    async createImageBitmap() { decoded += 1; if (!bitmap) throw new Error('Invalid JPEG'); return { ...bitmap, close() { closed += 1; } }; },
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
  await context.self.onmessage({ data: { data: new ArrayBuffer(26), skipComposite } });
  return { options, result, decoded, closed };
}

const jpegHeader = (width = 1, height = 1) => new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0
]);
const workerImage = (pixels) => ({ width: pixels.length / 4, height: 1, pixels });

test('PSD worker prefers the embedded JPEG thumbnail and skips composite and layer images', async () => {
  const raw = { data: jpegHeader() };
  const { options, result, decoded, closed } = await runPsdWorker(
    () => ({ imageResources: { thumbnailRaw: raw } }), workerImage([20, 40, 60, 255]));
  assert.equal(options.length, 1);
  assert.ok(options[0].skipCompositeImageData && options[0].skipLayerImageData && options[0].skipLinkedFilesData && options[0].useRawThumbnail);
  assert.equal(options[0].totalMemoryLimit, 128 * 1024 * 1024);
  assert.equal(decoded, 1);
  assert.equal(closed, 1);
  assert.equal(result.preview.type, 'image/webp');
});

test('PSD worker falls back from an invalid or blank thumbnail to the composite with transparency', async () => {
  const raw = { data: jpegHeader() };
  const artwork = workerImage([255, 255, 255, 255, 0, 0, 0, 0]);
  const read = (settings) => settings.skipCompositeImageData ? { imageResources: { thumbnailRaw: raw } } : { canvas: artwork };
  const blank = await runPsdWorker(read, workerImage([255, 255, 255, 255]));
  assert.equal(blank.options.length, 2);
  assert.equal(blank.options[1].skipCompositeImageData, undefined);
  assert.equal(blank.result.preview.type, 'image/webp');
  assert.equal((await runPsdWorker(read)).result.preview.type, 'image/webp');
  assert.equal((await runPsdWorker(read, null, true)).result.preview, null);
});

test('PSD worker rejects oversized JPEGs and blank or transparent composites', async () => {
  const raw = { data: jpegHeader(5000, 5000) };
  const read = (pixels) => (settings) => settings.skipCompositeImageData
    ? { imageResources: { thumbnailRaw: raw } } : { canvas: workerImage(pixels) };
  const blank = await runPsdWorker(read([255, 255, 255, 255]));
  assert.equal(blank.decoded, 0);
  assert.equal(blank.result.preview, null);
  assert.equal((await runPsdWorker(read([0, 0, 0, 0]))).result.preview, null);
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

test('root ordering interleaves Groups and Collections and appends newly created cards', () => {
  const { orderedRootEntries } = setup();
  const groups = [{ id: 'g1' }, { id: 'g2' }];
  const collections = [{ id: 'c1' }, { id: 'c2' }];
  const order = [{ type: 'collection', id: 'c1' }, { type: 'group', id: 'g2' }, { type: 'group', id: 'deleted' }];
  assert.equal(Array.from(orderedRootEntries(groups, collections, order), (entry) => entry.id).join(','), 'c1,g2,g1,c2');
});

test('Group covers use normalized HEX colors and default to white', () => {
  const { groupCover, parseHexColor } = setup();
  assert.equal(parseHexColor('#AbC'), '#aabbcc');
  assert.equal(parseHexColor('a1b2c3'), '#a1b2c3');
  assert.equal(parseHexColor('red'), null);
  assert.equal(groupCover({}).attributes.style, 'background:#ffffff');
  assert.equal(groupCover({ backgroundColor: '#a1b2c3' }).attributes.style, 'background:#a1b2c3');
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


test('Collections within Groups start alphabetically for both roles and allow manual ordering', () => {
  for (const isGuest of [false, true]) {
    const ui = setup();
    const main = { children: [], replaceChildren(...children) { this.children = children; } };
    ui.setMain(main);
    const model = isGuest ? ui.guest : ui.state;
    model.groups = [{ id: 'g', name: 'Group' }];
    model.groupId = 'g';
    model.collections = ['zulu', 'ALPHA', 'Bravo'].map((name, i) => ({ id: 'c'+i, name, groupId: 'g', fileCount: 0, totalBytes: 0, status: 'published' }));
    (isGuest ? ui.showGuestCollections : ui.renderCollections)();
    const nodes = (node) => [node, ...(node.children || []).flatMap(nodes)];
    const names = () => nodes(main).filter((node) => node.tag === 'h3').map((node) => node.children[0].textContent);
    assert.deepEqual(names(), ['ALPHA', 'Bravo', 'zulu']);
    const sort = nodes(main).find((node) => node.attributes?.['aria-label'] === 'Sort Collections');
    sort.value = 'manual'; sort.listeners.change();
    assert.deepEqual(names(), ['zulu', 'ALPHA', 'Bravo']);
    assert.ok(!nodes(main).some((node) => node.textContent === 'Preview as Guest'));
  }
});


test('Collection sharing creates one direct link and sends no emails', async () => {
  const requests = [];
  const ui = setup({ URL, location: { origin: 'https://primelinedist.com' }, fetch: async (url, opts) => {
    requests.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ token: 'a'.repeat(64) }) };
  } });
  const nodes = (node) => [node, ...(node.children || []).flatMap(nodes)];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  const card = ui.collectionSidebar({ id: 'c', name: 'Artwork', status: 'published' }, () => {}, () => {});
  nodes(card).find((node) => node.tag === 'button' && text(node).includes('Share Collection')).listeners.click();
  const field = nodes(ui.body).find((node) => node.tag === 'textarea');
  field.value = 'Printer@example.com, colleague@example.com; existing@example.com\nprinter@example.com';
  const save = nodes(ui.body).find((node) => node.tag === 'button' && text(node).includes('Create link'));
  await save.listeners.click();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, 'share.create');
  assert.equal(requests[0].collectionId, 'c');
  assert.deepEqual(requests[0].emails, ['printer@example.com', 'colleague@example.com', 'existing@example.com']);
  assert.match(text(ui.body), /No email has been sent/);
  assert.ok(nodes(ui.body).some((node) => node.value === 'https://primelinedist.com/primelinedam/?collection=c#share=' + 'a'.repeat(64)));
});

test('Collection sharing displays server errors in the modal and allows retry with no emails', async () => {
  const ui = setup({ URL, location: { origin: 'https://primelinedist.com' }, fetch: async (url, opts) => {
    assert.deepEqual(JSON.parse(opts.body).emails, []);
    return { ok: false, status: 503, json: async () => ({ error: 'The service is temporarily unavailable.' }) };
  } });
  const nodes = (node) => [node, ...(node.children || []).flatMap(nodes)];
  const text = (node) => nodes(node).map((child) => child.textContent || '').join(' ');
  const card = ui.collectionSidebar({ id: 'c', name: 'Artwork', status: 'published' }, () => {}, () => {});
  nodes(card).find((node) => node.tag === 'button' && text(node).includes('Share Collection')).listeners.click();
  const save = nodes(ui.body).find((node) => node.tag === 'button' && text(node).includes('Create link'));
  await save.listeners.click();
  assert.match(text(ui.body), /The service is temporarily unavailable/);
  assert.equal(save.disabled, false);
});
