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
  const context = { document, window: { addEventListener() {} }, localStorage: { getItem: () => null }, setTimeout() {} };
  runInNewContext(`${source}\nglobalThis.ui = { collectionImages, navigationBar, collectionCard, groupCard, canGeneratePreview };`, context);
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

test('automatic preview eligibility respects supported formats and size limits', () => {
  const { canGeneratePreview } = setup();
  for (const name of ['design.ai', 'document.pdf', 'photo.jpg', 'photo.png', 'photo.webp', 'art.svg']) {
    assert.equal(canGeneratePreview(name, 100), true);
    assert.equal(canGeneratePreview(name, 40 * 1024 * 1024 + 1), false);
  }
  assert.equal(canGeneratePreview('design.psd', 100), false);
  assert.equal(canGeneratePreview('empty.pdf', 0), false);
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
