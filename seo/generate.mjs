import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(directory, '..', 'APP');
const config = JSON.parse(await readFile(path.join(directory, 'seo.config.json'), 'utf8'));

function requireText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} must be a non-empty string`);
  return value;
}

function localFile(relative) {
  requireText(relative, 'file');
  if (path.isAbsolute(relative) || relative.includes('\\')) throw new Error(`Invalid file path: ${relative}`);
  const resolved = path.resolve(app, relative);
  const within = path.relative(app, resolved);
  if (!within || within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) {
    throw new Error(`File path outside APP: ${relative}`);
  }
  return resolved;
}

function publicPath(value, name) {
  requireText(value, name);
  if (!value.startsWith('/') || value.startsWith('//') || /[\\?#\s]/.test(value)) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  const resolved = new URL(value, origin);
  if (resolved.origin !== origin || resolved.pathname !== value) throw new Error(`Invalid ${name}: ${value}`);
  return value;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function replaceBlock(source, label, content, file) {
  const start = `<!-- SEO:${label}:START -->`;
  const end = `<!-- SEO:${label}:END -->`;
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end);
  const headStart = source.indexOf('<head>');
  const headEnd = source.indexOf('</head>');
  if (headStart < 0 || headEnd < 0 || startAt < headStart || endAt <= startAt || endAt > headEnd ||
      source.indexOf(start, startAt + start.length) !== -1 || source.indexOf(end, endAt + end.length) !== -1) {
    throw new Error(`Invalid or missing ${label} markers in ${file}`);
  }
  const lineStart = source.lastIndexOf('\n', startAt) + 1;
  const indent = source.slice(lineStart, startAt);
  if (!/^[ \t]*$/.test(indent)) throw new Error(`Invalid marker indentation in ${file}`);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return source.slice(0, startAt) + start + newline +
    content.split('\n').map(line => indent + line).join(newline) + newline +
    indent + source.slice(endAt);
}

function headOf(source, file) {
  const start = source.indexOf('<head>');
  const end = source.indexOf('</head>');
  if (start < 0 || end <= start) throw new Error(`Missing HEAD in ${file}`);
  return source.slice(start, end);
}

const origin = requireText(config.site?.origin, 'site.origin');
const parsedOrigin = new URL(origin);
if (parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== origin) {
  throw new Error('site.origin must be an HTTPS origin without a trailing slash');
}
const name = requireText(config.site.name, 'site.name');
const title = requireText(config.home?.title, 'home.title');
const description = requireText(config.home.description, 'home.description');
const imageAlt = requireText(config.home.socialImageAlt, 'home.socialImageAlt');
for (const dimension of ['socialImageWidth', 'socialImageHeight']) {
  if (!Number.isInteger(config.home[dimension]) || config.home[dimension] <= 0) {
    throw new Error(`home.${dimension} must be a positive integer`);
  }
}
const logoPath = publicPath(config.site.logo, 'site.logo');
const imagePath = publicPath(config.home.socialImage, 'home.socialImage');
for (const asset of [logoPath, imagePath]) {
  if (!(await stat(localFile(asset.slice(1)))).isFile()) throw new Error(`Asset is not a file: ${asset}`);
}
if (!Array.isArray(config.publicPages) || !config.publicPages.includes('/')) {
  throw new Error('publicPages must include the Home');
}
const publicPages = config.publicPages.map(page => publicPath(page, 'public page'));
if (new Set(publicPages).size !== publicPages.length) throw new Error('Duplicate public page');
if (!Array.isArray(config.privatePages)) throw new Error('privatePages must be an array');
const privatePaths = new Set();
const privateFiles = new Set();
for (const page of config.privatePages) {
  const pagePath = publicPath(page.path, 'private page');
  const file = localFile(page.file);
  if (typeof page.managed !== 'boolean' || privatePaths.has(pagePath) || privateFiles.has(file)) {
    throw new Error(`Invalid or duplicate private page: ${pagePath}`);
  }
  if (publicPages.some(publicPage => publicPage === pagePath ||
      (pagePath.endsWith('/') && publicPage.startsWith(pagePath)))) {
    throw new Error(`Private page included in sitemap: ${pagePath}`);
  }
  privatePaths.add(pagePath);
  privateFiles.add(file);
}

const canonical = `${origin}/`;
const image = `${origin}${imagePath}`;
const graph = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': `${canonical}#organization`, name, url: canonical, logo: `${origin}${logoPath}` },
    { '@type': 'WebSite', '@id': `${canonical}#website`, name, url: canonical, inLanguage: 'en-US',
      publisher: { '@id': `${canonical}#organization` } }
  ]
};
const jsonLd = JSON.stringify(graph, null, 2).replace(/</g, '\\u003c');
const homeBlock = [
  `<title>${escapeHtml(title)}</title>`,
  `<meta name="description" content="${escapeHtml(description)}">`,
  `<link rel="canonical" href="${escapeHtml(canonical)}">`,
  '<meta property="og:type" content="website">',
  '<meta property="og:locale" content="en_US">',
  `<meta property="og:site_name" content="${escapeHtml(name)}">`,
  `<meta property="og:title" content="${escapeHtml(title)}">`,
  `<meta property="og:description" content="${escapeHtml(description)}">`,
  `<meta property="og:url" content="${escapeHtml(canonical)}">`,
  `<meta property="og:image" content="${escapeHtml(image)}">`,
  `<meta property="og:image:width" content="${config.home.socialImageWidth}">`,
  `<meta property="og:image:height" content="${config.home.socialImageHeight}">`,
  `<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">`,
  '<meta name="twitter:card" content="summary_large_image">',
  `<meta name="twitter:title" content="${escapeHtml(title)}">`,
  `<meta name="twitter:description" content="${escapeHtml(description)}">`,
  `<meta name="twitter:image" content="${escapeHtml(image)}">`,
  `<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}">`,
  '<script type="application/ld+json">',
  jsonLd,
  '</script>'
].join('\n');

const updates = new Map();
const homeFile = localFile('index.html');
const homeSource = await readFile(homeFile, 'utf8');
const homeOutput = replaceBlock(homeSource, 'HOME', homeBlock, 'index.html');
const homeHead = headOf(homeOutput, 'index.html');
for (const [label, pattern] of [
  ['title', /<title\b/gi],
  ['description', /<meta\s+name=["']description["']/gi],
  ['canonical', /<link\s+rel=["']canonical["']/gi]
]) {
  if ((homeHead.match(pattern) || []).length !== 1) throw new Error(`Home must have exactly one ${label}`);
}
updates.set(homeFile, homeOutput);
for (const page of config.privatePages) {
  const file = localFile(page.file);
  const source = await readFile(file, 'utf8');
  const output = page.managed
    ? replaceBlock(source, 'ROBOTS', '<meta name="robots" content="noindex, nofollow">', page.file)
    : source;
  const head = headOf(output, page.file);
  const robots = head.match(/<meta\s+name=["']robots["'][^>]*>/gi) || [];
  if (robots.length !== 1 || !/^<meta\s+name=["']robots["']\s+content=["']noindex,\s*nofollow["']\s*\/?>$/i.test(robots[0])) {
    throw new Error(`Expected one noindex, nofollow directive in ${page.file}`);
  }
  if (page.managed) updates.set(file, output);
}
updates.set(path.join(app, 'robots.txt'), `User-agent: *\nSitemap: ${origin}/sitemap.xml\n`);
const urls = publicPages.map(page => `  <url>\n    <loc>${escapeHtml(origin + page)}</loc>\n  </url>`).join('\n');
updates.set(path.join(app, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);

for (const [file, contents] of updates) {
  let existing;
  try {
    existing = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (existing !== contents) await writeFile(file, contents, 'utf8');
}
console.log(`Generated SEO metadata and files from ${path.relative(path.resolve(directory, '..'), path.join(directory, 'seo.config.json'))}`);
