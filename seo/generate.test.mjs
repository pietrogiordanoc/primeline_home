import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'APP/index.html',
  'APP/admin/index.html',
  'APP/careers/admin/index.html',
  'APP/careers/apply.html',
  'APP/catalog-pdf/index.html',
  'APP/catalog-pdf/guest/index.html',
  'APP/images/Logo1500.png',
  'APP/images/spots/condiments01.jpg',
  'seo/generate.mjs',
  'seo/seo.config.json'
];

function fixture(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'prime-line-seo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const file of files) {
    const destination = path.join(directory, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(path.join(root, file), destination);
  }
  return directory;
}

function run(directory) {
  return spawnSync(process.execPath, [path.join(directory, 'seo/generate.mjs')], { encoding: 'utf8' });
}

function read(directory, file) {
  return readFileSync(path.join(directory, file), 'utf8');
}

function afterHead(source) {
  return source.slice(source.indexOf('</head>') + '</head>'.length);
}

test('generates stable public metadata and private noindex without changing page bodies', t => {
  const directory = fixture(t);
  const htmlFiles = files.filter(file => file.endsWith('.html'));
  const bodies = new Map(htmlFiles.map(file => [file, afterHead(read(directory, file))]));
  const first = run(directory);
  assert.equal(first.status, 0, first.stderr);

  const home = read(directory, 'APP/index.html');
  assert.match(home, /<title>Prime Line \| Specialty Food Importer &amp; Distributor<\/title>/);
  assert.match(home, /<link rel="canonical" href="https:\/\/primelinedist\.com\/">/);
  assert.match(home, /<meta property="og:image" content="https:\/\/primelinedist\.com\/images\/spots\/condiments01\.jpg">/);
  assert.match(home, /<meta name="twitter:card" content="summary_large_image">/);
  const schema = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(schema['@graph'].map(item => item['@type']), ['Organization', 'WebSite']);
  assert.equal(schema['@graph'][0].legalName, undefined);
  assert.equal(schema['@graph'][0].foundingDate, undefined);
  for (const [file, body] of bodies) {
    const html = read(directory, file);
    assert.equal(afterHead(html), body, file);
    if (file !== 'APP/index.html') assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  }
  assert.equal(read(directory, 'APP/robots.txt'), 'User-agent: *\nSitemap: https://primelinedist.com/sitemap.xml\n');
  assert.deepEqual([...read(directory, 'APP/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]),
    ['https://primelinedist.com/']);

  const outputFiles = [...htmlFiles, 'APP/robots.txt', 'APP/sitemap.xml'];
  const firstOutput = new Map(outputFiles.map(file => [file, read(directory, file)]));
  const second = run(directory);
  assert.equal(second.status, 0, second.stderr);
  for (const [file, content] of firstOutput) assert.equal(read(directory, file), content, file);
});

test('rejects private sitemap URLs before writing output', t => {
  const directory = fixture(t);
  const configPath = path.join(directory, 'seo/seo.config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.publicPages.push('/catalog-pdf/guest/');
  writeFileSync(configPath, JSON.stringify(config));
  const before = read(directory, 'APP/index.html');
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Private page included in sitemap/);
  assert.equal(read(directory, 'APP/index.html'), before);
  assert.equal(existsSync(path.join(directory, 'APP/sitemap.xml')), false);
});

test('rejects missing managed markers before writing output', t => {
  const directory = fixture(t);
  const file = path.join(directory, 'APP/catalog-pdf/guest/index.html');
  writeFileSync(file, readFileSync(file, 'utf8').replace('<!-- SEO:ROBOTS:END -->', ''));
  const before = read(directory, 'APP/index.html');
  const result = run(directory);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid or missing ROBOTS markers/);
  assert.equal(read(directory, 'APP/index.html'), before);
  assert.equal(existsSync(path.join(directory, 'APP/robots.txt')), false);
});
