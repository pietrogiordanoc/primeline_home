import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccess, createAccessHandler, sendVisitorCode, verifyAtomicWrites } from '../shared/dam-access.js';
import { createVisitorHandler } from '../shared/dam-visitor.js';
import { createDamAdminHandler } from '../functions/dam-admin.js';

class Store {
  constructor() { this.rows = new Map(); this.version = 0; }
  async get(key) { return this.rows.has(key) ? structuredClone(this.rows.get(key).value) : null; }
  async getWithMetadata(key) {
    const row = this.rows.get(key);
    return row ? { data: structuredClone(row.value), etag: row.etag } : null;
  }
  async setJSON(key, value, options = {}) {
    const old = this.rows.get(key);
    if ((options.onlyIfNew && old) || (options.onlyIfMatch && old?.etag !== options.onlyIfMatch)) return { modified: false };
    this.rows.set(key, { value: structuredClone(value), etag: String(++this.version) });
    return { modified: true };
  }
  async set(key, value) { return this.setJSON(key, value); }
  async delete(key) { this.rows.delete(key); }
  async list({ prefix = '' } = {}) {
    return { blobs: [...this.rows.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
  }
}

const request = (action, data = {}, cookie = '') => ({
  httpMethod: 'POST',
  headers: {
    host: 'primelinedist.com', origin: 'https://primelinedist.com', cookie,
    'user-agent': 'Test browser', 'x-nf-client-connection-ip': '192.0.2.1'
  },
  body: JSON.stringify({ action, ...data })
});
const body = (result) => JSON.parse(result.body);
const cookie = (result, name) => result.multiValueHeaders['Set-Cookie'].find((c) => c.startsWith(`${name}=`)).split(';')[0];
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const F = '33333333-3333-4333-8333-333333333333';
const FOLDER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const adminCookie = 'admin=1';

const setup = (getProfile = async () => ({ fullName: '' })) => {
  const stores = Object.fromEntries(['grants', 'challenges', 'sessions', 'events', 'previews'].map((name) => [name, new Store()]));
  const codes = new Map();
  let time = 1700000000000;
  const access = createAccess({ stores, now: () => time, sendCode: async (email, code) => codes.set(email, code), getProfile });
  const handle = createAccessHandler({ access, getAdminSession: async (event) => event.headers.cookie.includes(adminCookie) });
  const call = (action, data, session) => handle(request(action, data, session));
  const grant = (email, options = {}, session = adminCookie) => call('authorizations.save', {
    email, scope: 'full', collections: [], canDelegate: false, ...options
  }, session);
  const login = async (email) => {
    const requested = await call('auth.request', { email });
    const challenge = cookie(requested, '__Host-pl-dam-code');
    const verified = await call('auth.verify', { code: codes.get(email) }, challenge);
    assert.equal(verified.statusCode, 200);
    return cookie(verified, '__Host-pl-dam-visitor');
  };
  return { stores, access, codes, call, grant, login, advance: (ms) => { time += ms; } };
};

test('access service rejects Blobs clients that do not support atomic writes', async () => {
  const store = new Store();
  await verifyAtomicWrites(store);
  assert.equal(store.rows.size, 0);
  store.setJSON = async (key, value) => { store.rows.set(key, { value }); };
  await assert.rejects(verifyAtomicWrites(store), /atomic create/);
  assert.equal(store.rows.size, 0);
});

test('delegation cannot exceed its scope and ancestor revocation invalidates descendants', async () => {
  const s = setup();
  assert.equal((await s.grant('delegate@example.com', { scope: 'selected', collections: [A], canDelegate: true })).statusCode, 200);
  const delegate = await s.login('delegate@example.com');
  assert.equal((await s.grant('child@example.com', {}, delegate)).statusCode, 403);
  assert.equal((await s.grant('child@example.com', { scope: 'selected', collections: [B] }, delegate)).statusCode, 403);
  assert.equal((await s.grant('child@example.com', { scope: 'selected', collections: [A], canDelegate: true }, delegate)).statusCode, 200);
  const child = await s.login('child@example.com');
  assert.equal((await s.grant('grandchild@example.com', { scope: 'selected', collections: [A] }, child)).statusCode, 200);
  const grandchild = await s.login('grandchild@example.com');
  assert.equal((await s.call('authorizations.revoke', { email: 'delegate@example.com' }, adminCookie)).statusCode, 200);
  assert.equal(body(await s.call('session', {}, child)).authenticated, false);
  assert.equal(body(await s.call('session', {}, grandchild)).authenticated, false);
  assert.equal((await s.grant('delegate@example.com', { scope: 'selected', collections: [A], canDelegate: true })).statusCode, 200);
  assert.equal(body(await s.call('session', {}, child)).authenticated, false);
  assert.equal(body(await s.call('session', {}, grandchild)).authenticated, false);
  const renewedDelegate = await s.login('delegate@example.com');
  assert.equal((await s.grant('child@example.com', { scope: 'selected', collections: [A], canDelegate: true }, renewedDelegate)).statusCode, 200);
  assert.equal(body(await s.call('session', {}, child)).authenticated, false);
  assert.equal(body(await s.call('session', {}, grandchild)).authenticated, false);
});

test('authorization trees expose only descendants and permit delegates to manage direct grants', async () => {
  const s = setup();
  await s.grant('delegate@example.com', { canDelegate: true });
  await s.grant('parallel@example.com', { canDelegate: true });
  const delegate = await s.login('delegate@example.com');
  await s.grant('child@example.com', { canDelegate: true }, delegate);
  await s.grant('viewer@example.com', {}, delegate);
  const child = await s.login('child@example.com');
  s.advance(1000);
  await s.grant('grandchild@example.com', {}, child);
  const viewer = await s.login('viewer@example.com');
  const parallel = await s.login('parallel@example.com');
  await s.grant('other@example.com', {}, parallel);

  const listed = body(await s.call('authorizations.list', {}, delegate)).authorizations;
  assert.deepEqual(listed.map((row) => row.email).sort(), ['child@example.com', 'grandchild@example.com', 'viewer@example.com']);
  const childRow = listed.find((row) => row.email === 'child@example.com');
  const grandchild = listed.find((row) => row.email === 'grandchild@example.com');
  assert.equal(childRow.manageable, true);
  assert.equal(grandchild.parentId, childRow.id);
  assert.equal(grandchild.manageable, false);
  assert.equal(typeof childRow.lastAccess, 'number');
  assert.equal(grandchild.lastAccess, null);
  s.advance(1000);
  await s.call('auth.request', { email: 'child@example.com' });
  const afterRequest = body(await s.call('authorizations.list', {}, delegate)).authorizations;
  assert.equal(afterRequest.find((row) => row.email === 'child@example.com').lastAccess, childRow.lastAccess);

  const adminRows = body(await s.call('authorizations.list', {}, adminCookie)).authorizations;
  assert.deepEqual(adminRows.map((row) => row.email).sort(),
    ['child@example.com', 'delegate@example.com', 'grandchild@example.com', 'other@example.com', 'parallel@example.com', 'viewer@example.com']);
  assert.ok(adminRows.every((row) => row.manageable));
  assert.equal((await s.grant('grandchild@example.com', {}, delegate)).statusCode, 409);
  assert.equal((await s.call('authorizations.revoke', { email: 'grandchild@example.com' }, delegate)).statusCode, 403);
  assert.equal((await s.grant('grandchild@example.com', { canDelegate: true }, child)).statusCode, 200);
  assert.equal((await s.call('authorizations.revoke', { email: 'other@example.com' }, parallel)).statusCode, 200);
  assert.equal((await s.grant('other@example.com', {}, delegate)).statusCode, 409);
  for (const action of ['authorizations.list', 'authorizations.save', 'authorizations.revoke', 'activity.list']) {
    assert.equal((await s.call(action, {}, viewer)).statusCode, 403);
  }
  assert.equal((await s.call('activity.list', {}, delegate)).statusCode, 403);
  assert.equal((await s.call('activity.list', {}, adminCookie)).statusCode, 200);
  assert.equal((await s.call('authorizations.revoke', { email: 'child@example.com' }, delegate)).statusCode, 200);
  const revoked = body(await s.call('authorizations.list', {}, delegate)).authorizations;
  assert.equal(revoked.find((row) => row.email === 'grandchild@example.com').effective, false);
  assert.equal((await s.grant('child@example.com', { canDelegate: true }, delegate)).statusCode, 200);
  const renewed = body(await s.call('authorizations.list', {}, delegate)).authorizations;
  assert.ok(!renewed.some((row) => row.email === 'grandchild@example.com'));
  assert.ok(body(await s.call('authorizations.list', {}, adminCookie)).authorizations
    .some((row) => row.email === 'grandchild@example.com'));
});

test('OTP expires, limits attempts and can be consumed only once', async () => {
  const s = setup();
  const unknown = await s.call('auth.request', { email: 'unknown@example.com' });
  assert.equal(unknown.statusCode, 202);
  assert.equal(s.codes.has('unknown@example.com'), false);
  await s.grant('user@example.com');
  const result = await s.call('auth.request', { email: 'user@example.com' });
  const challenge = cookie(result, '__Host-pl-dam-code');
  const code = s.codes.get('user@example.com');
  const responses = await Promise.all([
    s.call('auth.verify', { code }, challenge), s.call('auth.verify', { code }, challenge)
  ]);
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 401]);
  const expired = await s.call('auth.request', { email: 'user@example.com' });
  const expiredCookie = cookie(expired, '__Host-pl-dam-code');
  const expiredCode = s.codes.get('user@example.com');
  s.advance(30 * 60 * 1000);
  assert.equal((await s.call('auth.verify', { code: expiredCode }, expiredCookie)).statusCode, 401);
  const retries = await s.call('auth.request', { email: 'user@example.com' });
  const retriesCookie = cookie(retries, '__Host-pl-dam-code');
  const correct = s.codes.get('user@example.com');
  const wrong = correct === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await s.call('auth.verify', { code: wrong }, retriesCookie)).statusCode, 401);
  assert.equal((await s.call('auth.verify', { code: correct }, retriesCookie)).statusCode, 401);
});

test('visitor access code email uses the corporate HTML template and keeps its plain-text fallback', async (t) => {
  const previousKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'test-key';
  let message;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    message = JSON.parse(options.body);
    return { ok: true };
  });
  try {
    await sendVisitorCode('visitor@example.com', '004273');
    assert.equal(message.from, 'info@primelinedist.com');
    assert.deepEqual(message.to, ['visitor@example.com']);
    assert.equal(message.subject, 'Your Prime Line DAM access code');
    assert.equal(message.text, 'Your Prime Line DAM access code is 004273. It expires in 30 minutes and can only be used once.');
    assert.match(message.html, /https:\/\/primelinehome\.netlify\.app\/images\/Logo1500\.png/);
    assert.match(message.html, /Prime Line DAM — Access Code/);
    assert.match(message.html, /Digital Asset Management/);
    assert.match(message.html, /Use the following verification code to access Prime Line DAM\./);
    assert.match(message.html, /<td align="center"[^>]*font-size:34px[^>]*>004273<\/td>/);
    assert.match(message.html, /This code expires in 30 minutes and can only be used once\./);
    assert.match(message.html, /Prime Line<br>Importers of Selected Specialty Foods/);
  } finally {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
  }
});

test('scope reductions and delegation changes take effect for existing sessions', async () => {
  const s = setup();
  await s.grant('delegate@example.com', { canDelegate: true });
  const delegate = await s.login('delegate@example.com');
  await s.grant('child@example.com', { canDelegate: true }, delegate);
  const child = await s.login('child@example.com');
  await s.grant('delegate@example.com', { canDelegate: true, scope: 'selected', collections: [A] });
  const restricted = body(await s.call('session', {}, child));
  assert.equal(restricted.scope, 'selected');
  assert.deepEqual(restricted.collections, [A]);
  assert.equal((await s.grant('other@example.com', { scope: 'selected', collections: [B] }, child)).statusCode, 403);
  await s.grant('delegate@example.com', { canDelegate: false, scope: 'selected', collections: [A] });
  assert.equal(body(await s.call('session', {}, child)).authenticated, false);
  s.advance(7 * 24 * 60 * 60 * 1000);
  assert.equal(body(await s.call('session', {}, delegate)).authenticated, false);
});

test('preview links are one-use and never permit changing authorizations', async () => {
  const s = setup();
  const created = await s.call('preview.create', { role: 'delegator' }, adminCookie);
  const previewToken = body(created).token;
  const redeemed = await s.call('preview.redeem', { token: previewToken });
  const preview = cookie(redeemed, '__Host-pl-dam-visitor');
  assert.equal((await s.call('preview.redeem', { token: previewToken })).statusCode, 401);
  assert.equal((await s.grant('preview@example.com', {}, `${preview}; ${adminCookie}`)).statusCode, 403);
  assert.equal(body(await s.call('authorizations.list', {}, preview)).preview, true);
  assert.equal((await s.call('activity.list', {}, `${preview}; ${adminCookie}`)).statusCode, 403);
  assert.equal((await s.call('preview.create', { role: 'visitor' }, `${preview}; ${adminCookie}`)).statusCode, 403);
  s.advance(15 * 60 * 1000);
  assert.equal(body(await s.call('session', {}, preview)).authenticated, false);
});

test('activity history is filtered, sorted and paginated on the server without a 200-event cutoff', async () => {
  const s = setup();
  const base = 1700000000000;
  for (let index = 0; index < 260; index += 1) {
    const time = base + index * 1000;
    await s.stores.events.setJSON(`${time}:${String(index).padStart(4, '0')}`, {
      time, email: index % 2 ? 'betty@example.com' : 'alex@example.com',
      userName: index % 2 ? 'Betty' : 'Alex', type: index % 3 ? 'collection_visit' : 'download_requested',
      collectionName: index % 4 ? 'Artwork' : 'Labels', ip: '192.0.2.1'
    });
  }
  const first = body(await s.call('activity.list', {}, adminCookie));
  assert.equal(first.total, 260);
  assert.equal(first.events.length, 25);
  assert.equal(first.events[0].time, base + 259000);
  assert.equal(first.pageSize, 25);
  assert.equal(first.users.find((user) => user.value === 'alex@example.com').name, 'Alex');
  assert.ok(first.activities.includes('download_requested'));
  const oldest = body(await s.call('activity.list', { page: 11 }, adminCookie));
  assert.equal(oldest.events.length, 10);
  assert.equal(oldest.events.at(-1).time, base);
  const filtered = body(await s.call('activity.list', {
    user: 'alex@example.com', activity: 'collection_visit', query: 'LABELS',
    from: base + 20000, to: base + 100000, pageSize: 50, sortBy: 'date', sortOrder: 'asc'
  }, adminCookie));
  const expected = Array.from({ length: 260 }, (_, index) => index)
    .filter((index) => index % 2 === 0 && index % 3 !== 0 && index % 4 === 0 && index >= 20 && index < 100);
  assert.equal(filtered.total, expected.length);
  assert.deepEqual(filtered.events.map((entry) => entry.time), expected.map((index) => base + index * 1000));
  const byUser = body(await s.call('activity.list', { sortBy: 'user', sortOrder: 'asc', pageSize: 100 }, adminCookie));
  assert.equal(byUser.events.length, 100);
  assert.ok(byUser.events.every((entry) => entry.userName === 'Alex'));
  assert.equal((await s.call('activity.list', { pageSize: 500 }, adminCookie)).statusCode, 400);
  assert.equal((await s.call('activity.list', { from: base + 1, to: base }, adminCookie)).statusCode, 400);
  assert.equal((await s.call('activity.list', {})).statusCode, 403);
});

test('activity uses existing employee profiles for user names and name searches', async () => {
  const s = setup(async (email) => ({ email, fullName: 'Alex Morgan' }));
  await s.stores.events.setJSON('1700000000000:test', {
    time: 1700000000000, type: 'collection_visit', email: 'alex@primelinedist.com', collectionName: 'Artwork'
  });
  const result = body(await s.call('activity.list', { query: 'morgan' }, adminCookie));
  assert.equal(result.total, 1);
  assert.equal(result.events[0].userName, 'Alex Morgan');
  assert.equal(result.users[0].name, 'Alex Morgan');
});

test('administrator collection visits and download requests are logged; preview cannot call the admin API', async () => {
  const s = setup();
  const stores = { collections: new Store(), assets: new Store(), settings: new Store() };
  await stores.collections.setJSON(A, { id: A, name: 'Collection', status: 'published' });
  await stores.assets.setJSON(`${A}/${F}`, {
    id: F, collectionId: A, parentId: FOLDER, type: 'file', status: 'ready', name: 'file.pdf', size: 10, path: `dam/${A}/${F}/file.pdf`
  });
  await stores.assets.setJSON(`${A}/${FOLDER}`, { id: FOLDER, collectionId: A, type: 'folder', status: 'ready', name: 'Folder' });
  const admin = createDamAdminHandler({
    authorize: async () => ({ ok: true }),
    openAccessStores: async () => s.stores,
    openActivityStore: async () => s.stores.events,
    openDamStores: async () => stores,
    makeAccess: ({ stores: accessStores }) => createAccess({ stores: accessStores, now: () => 1700000000000 }),
    openStorage: async () => ({
      supabaseUrl: 'https://storage.test',
      storage: { createSignedUrl: async () => ({ data: { signedUrl: 'https://storage.test/file' } }) }
    })
  });
  assert.equal((await admin(request('asset.list', { collectionId: A }))).statusCode, 200);
  assert.equal((await admin(request('asset.list', { collectionId: A, logVisit: false }))).statusCode, 200);
  assert.equal((await admin(request('asset.list', { collectionId: A, logVisit: true }))).statusCode, 200);
  assert.equal((await admin(request('asset.sign', { collectionId: A, id: F, mode: 'download' }))).statusCode, 200);
  assert.equal((await admin(request('folder.download', { collectionId: A, id: FOLDER }))).statusCode, 200);
  const events = body(await s.call('activity.list', {}, adminCookie)).events;
  assert.equal(events.filter((event) => event.type === 'collection_visit' && event.collectionId === A).length, 2);
  assert.ok(events.some((event) => event.type === 'download_requested' && event.assetId === F));
  assert.ok(events.some((event) => event.type === 'download_requested' && event.assetId === FOLDER));
  const created = await s.call('preview.create', { role: 'visitor' }, adminCookie);
  const redeemed = await s.call('preview.redeem', { token: body(created).token });
  const preview = cookie(redeemed, '__Host-pl-dam-visitor');
  assert.equal((await admin(request('asset.list', { collectionId: A }, preview))).statusCode, 403);
  assert.equal((await admin(request('layout.reorder', { entries: [] }, preview))).statusCode, 403);
});

test('visitor API filters unpublished and unauthorized collections and never exposes private fields', async () => {
  const s = setup();
  const stores = { collections: new Store(), groups: new Store(), assets: new Store(), settings: new Store() };
  const signed = [];
  const storage = { createSignedUrl: async (path) => { signed.push(path); return { data: { signedUrl: `https://storage.test/${path}` } }; } };
  const visibleGroup = '66666666-6666-4666-8666-666666666666';
  const hiddenGroup = '77777777-7777-4777-8777-777777777777';
  const emptyGroup = '88888888-8888-4888-8888-888888888888';
  await stores.groups.setJSON(visibleGroup, { id: visibleGroup, name: 'Visible', description: '', image: null, backgroundColor: '#a1b2c3', privateField: 'secret' });
  await stores.groups.setJSON(hiddenGroup, { id: hiddenGroup, name: 'Hidden', description: '', image: null });
  await stores.groups.setJSON(emptyGroup, { id: emptyGroup, name: 'Empty', description: '', image: null });
  await stores.collections.setJSON(A, { id: A, groupId: visibleGroup, name: 'Allowed', description: 'Full description', status: 'published', internalNote: 'secret', sharedNote: 'shared', logoPath: `dam/${A}/previews/logo.webp` });
  await stores.collections.setJSON(B, { id: B, groupId: hiddenGroup, name: 'Denied', status: 'published' });
  const draft = '44444444-4444-4444-8444-444444444444';
  await stores.collections.setJSON(draft, { id: draft, groupId: hiddenGroup, name: 'Draft', status: 'draft' });
  await stores.assets.setJSON(`${A}/${F}`, { id: F, collectionId: A, type: 'file', status: 'ready', name: 'test.pdf',
    parentId: FOLDER, path: `dam/${A}/${F}/test.pdf`, thumbPath: `dam/${A}/previews/test.webp`, note: 'secret', pendingPath: 'secret', size: 23, mime: 'application/pdf' });
  await stores.assets.setJSON(`${A}/${FOLDER}`, { id: FOLDER, collectionId: A, type: 'folder', status: 'ready', name: 'Folder' });
  const zip = '55555555-5555-4555-8555-555555555555';
  await stores.assets.setJSON(`${A}/${zip}`, { id: zip, collectionId: A, type: 'file', status: 'ready', name: 'artwork.zip',
    path: `dam/${A}/${zip}/artwork.zip`, completeArtworkPackage: true, size: 10 });
  await stores.assets.setJSON(`${A}/folder`, { collectionId: A, type: 'folder', status: 'ready', size: 100 });
  await stores.assets.setJSON(`${A}/pending`, { collectionId: A, type: 'file', status: 'pending', size: 200 });
  await stores.assets.setJSON(`${A}/foreign`, { collectionId: B, type: 'file', status: 'ready', size: 300 });
  await stores.settings.setJSON('root-order', [{ type: 'group', id: hiddenGroup }, { type: 'group', id: visibleGroup },
    { type: 'collection', id: B }]);
  const assetLists = [];
  const listAssets = stores.assets.list.bind(stores.assets);
  stores.assets.list = async (options) => { assetLists.push(options.prefix); return listAssets(options); };
  await s.grant('reader@example.com', { scope: 'selected', collections: [A, draft] });
  const session = await s.login('reader@example.com');
  const handle = createVisitorHandler({ access: s.access, stores, storage });
  const call = (action, input = {}) => handle(request(action, input, session));
  assert.equal((await call('layout.reorder', { entries: [] })).statusCode, 404);
  const list = body(await call('collections.list'));
  assert.deepEqual(list.collections.map((c) => c.id), [A]);
  assert.equal(list.collections[0].groupId, visibleGroup);
  assert.equal(list.collections[0].description, 'Full description');
  assert.equal(list.collections[0].fileCount, 2);
  assert.equal(list.collections[0].totalBytes, 33);
  assert.deepEqual(assetLists, [`${A}/`]);
  assert.deepEqual(list.groups.map((group) => group.id), [visibleGroup]);
  assert.deepEqual(list.rootOrder, [{ type: 'group', id: visibleGroup }]);
  assert.equal(list.groups[0].privateField, undefined);
  assert.equal(list.groups[0].backgroundColor, '#a1b2c3');
  assert.equal(list.collections[0].internalNote, undefined);
  assert.equal((await call('asset.list', { collectionId: B })).statusCode, 404);
  assert.equal((await call('asset.list', { collectionId: draft })).statusCode, 404);
  const psd = '99999999-9999-4999-8999-999999999999';
  await stores.assets.setJSON(`${A}/${psd}`, { id: psd, collectionId: A, type: 'file', status: 'ready',
    name: 'art.PSD', path: `dam/${A}/${psd}/art.PSD`, size: 10, mime: 'image/png' });
  const ai = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await stores.assets.setJSON(`${A}/${ai}`, { id: ai, collectionId: A, type: 'file', status: 'ready',
    name: 'art.AI', path: `dam/${A}/${ai}/art.AI`, size: 10, mime: 'image/png' });
  const cdr = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  await stores.assets.setJSON(`${A}/${cdr}`, { id: cdr, collectionId: A, type: 'file', status: 'ready',
    name: 'art.CDR', path: `dam/${A}/${cdr}/art.CDR`, size: 10, mime: 'image/png' });
  const files = body(await call('asset.list', { collectionId: A }));
  assert.equal(files.items[0].note, undefined);
  assert.equal(files.items[0].path, undefined);
  assert.equal(files.items[0].pendingPath, undefined);
  assert.equal(files.items[0].thumbUrl, `https://storage.test/dam/${A}/previews/test.webp`);
  assert.equal(files.items.find((item) => item.id === zip).completeArtworkPackage, true);
  assert.equal(files.items.find((item) => item.id === psd).thumbUrl, null);
  assert.equal(files.items.find((item) => item.id === ai).thumbUrl, null);
  assert.equal(files.items.find((item) => item.id === cdr).thumbUrl, null);
  const signedBefore = signed.length;
  const deferredCollections = body(await call('collections.list', { deferPreviews: true }));
  const visitsBeforeRefresh = [...s.stores.events.rows.values()].filter(({ value }) => value.type === 'collection_visit').length;
  await call('asset.list', { collectionId: A, logVisit: false, deferPreviews: true });
  assert.equal([...s.stores.events.rows.values()].filter(({ value }) => value.type === 'collection_visit').length, visitsBeforeRefresh);
  const deferredItems = body(await call('asset.list', { collectionId: A, deferPreviews: true }));
  assert.equal(deferredItems.previewExpiresIn, 300);
  assert.equal(signed.length, signedBefore);
  assert.equal(deferredCollections.collections[0].logoAvailable, true);
  assert.equal(deferredCollections.collections[0].logoUrl, null);
  assert.equal(deferredItems.items.find((item) => item.id === F).thumbAvailable, true);
  assert.equal(deferredItems.items.find((item) => item.id === F).thumbUrl, null);
  assert.equal(body(await call('preview.sign', { collectionId: A, kind: 'logo' })).expiresIn, 300);
  const visitsBeforeSigning = [...s.stores.events.rows.values()].filter(({ value }) => value.type === 'collection_visit').length;
  assert.equal(body(await call('preview.sign', { collectionId: A, kind: 'thumb', assetId: F })).url,
    `https://storage.test/dam/${A}/previews/test.webp`);
  assert.equal([...s.stores.events.rows.values()].filter(({ value }) => value.type === 'collection_visit').length, visitsBeforeSigning);
  assert.equal((await call('preview.sign', { collectionId: B, kind: 'logo' })).statusCode, 404);
  assert.equal((await call('preview.sign', { collectionId: A, kind: 'thumb', assetId: psd })).statusCode, 404);
  assert.equal((await call('asset.sign', { collectionId: B, id: F, mode: 'download' })).statusCode, 404);
  assert.equal((await call('folder.download', { collectionId: B, id: FOLDER })).statusCode, 404);
  const manifest = await call('folder.download', { collectionId: A, id: FOLDER });
  assert.equal(manifest.statusCode, 200);
  assert.deepEqual(body(manifest).entries.map((item) => item.path), ['Folder/', 'Folder/test.pdf']);
  assert.equal((await call('folder.download', { collectionId: A, id: F })).statusCode, 404);
  assert.equal((await call('asset.sign', { collectionId: A, id: F, mode: 'download' })).statusCode, 200);
  assert.ok(signed.every((path) => path.startsWith(`dam/${A}/`)));
  const events = body(await s.call('activity.list', {}, adminCookie)).events;
  assert.ok(events.some((event) => event.type === 'auth_success' && event.email === 'reader@example.com' &&
    event.ip === '192.0.2.1' && event.userAgent === 'Test browser' && Number.isFinite(event.time)));
  assert.ok(events.some((event) => event.type === 'authorization_granted' &&
    event.targetEmail === 'reader@example.com' && event.scope === 'selected'));
  assert.ok(events.some((event) => event.type === 'collection_visit' && event.email === 'reader@example.com'));
  assert.ok(events.some((event) => event.type === 'download_requested' && event.assetId === F));
  assert.ok(events.some((event) => event.type === 'download_requested' && event.assetId === FOLDER));
  assert.equal((await s.call('activity.list', {}, session)).statusCode, 403);
});


test('single Collection sharing preserves existing authorizations and creates scoped access', async () => {
  const s = setup();
  const options = { scope: 'selected', collections: [A], singleCollectionShare: true };
  assert.equal((await s.grant('printer@example.com', options)).statusCode, 200);
  assert.equal((await s.grant('printer@example.com', options)).statusCode, 200);
  assert.equal((await s.grant('printer@example.com', { ...options, collections: [B] })).statusCode, 409);
  assert.equal((await s.grant('printer@example.com', { ...options, canDelegate: true })).statusCode, 409);
  assert.equal((await s.grant('existing@example.com')).statusCode, 200);
  assert.equal((await s.grant('existing@example.com', options)).statusCode, 409);
  const printer = await s.login('printer@example.com');
  const session = body(await s.call('session', {}, printer));
  assert.equal(session.scope, 'selected');
  assert.deepEqual(session.collections, [A]);
  assert.equal(session.canDelegate, false);
  assert.equal(body(await s.call('session', {}, await s.login('existing@example.com'))).scope, 'full');
});

test('scoped preview links grant only the selected Collection and remain read-only', async () => {
  const s = setup();
  assert.equal((await s.call('preview.create', { role: 'visitor', collectionId: 'invalid' }, adminCookie)).statusCode, 400);
  const created = await s.call('preview.create', { role: 'visitor', collectionId: A }, adminCookie);
  assert.equal(created.statusCode, 200);
  const redeemed = await s.call('preview.redeem', { token: body(created).token });
  const preview = cookie(redeemed, '__Host-pl-dam-visitor');
  const session = body(await s.call('session', {}, preview));
  assert.equal(session.scope, 'selected');
  assert.deepEqual(session.collections, [A]);
  assert.equal(session.canDelegate, false);
  assert.equal((await s.grant('preview@example.com', {}, preview)).statusCode, 403);
  const stores = Object.fromEntries(['collections', 'assets', 'groups', 'settings'].map((name) => [name, new Store()]));
  await stores.collections.setJSON(A, { id: A, name: 'Allowed', status: 'published' });
  await stores.collections.setJSON(B, { id: B, name: 'Hidden', status: 'published' });
  const visitor = createVisitorHandler({ access: s.access, stores, storage: {} });
  const list = await visitor(request('collections.list', {}, preview));
  assert.deepEqual(body(list).collections.map((c) => c.id), [A]);
  assert.equal((await visitor(request('asset.list', { collectionId: B }, preview))).statusCode, 404);
});


test('delegators can share only a Collection inside their scope and cannot claim another grant', async () => {
  const s = setup();
  const options = { scope: 'selected', collections: [A], singleCollectionShare: true };
  await s.grant('delegate@example.com', { scope: 'selected', collections: [A], canDelegate: true });
  await s.grant('other@example.com', options);
  const delegate = await s.login('delegate@example.com');
  assert.equal((await s.grant('printer@example.com', options, delegate)).statusCode, 200);
  assert.equal((await s.grant('printer@example.com', options, delegate)).statusCode, 200);
  assert.equal((await s.grant('outside@example.com', { ...options, collections: [B] }, delegate)).statusCode, 403);
  assert.equal((await s.grant('other@example.com', options, delegate)).statusCode, 409);
  const printer = await s.login('printer@example.com');
  assert.deepEqual(body(await s.call('session', {}, printer)).collections, [A]);
  assert.equal((await s.grant('child@example.com', options, printer)).statusCode, 403);
  await s.call('authorizations.revoke', { email: 'delegate@example.com' }, adminCookie);
  assert.equal(body(await s.call('session', {}, printer)).authenticated, false);
});

test('direct share links require no OTP, are scoped and can be revoked', async () => {
  const s = setup();
  const create = await s.call('share.create', { collectionId: A, collectionName: 'Artwork', emails: ['printer@example.com'] }, adminCookie);
  assert.equal(create.statusCode, 200);
  const { token } = body(create);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(s.codes.size, 0);
  assert.equal(s.stores.grants.rows.size, 0);
  const redeem = await s.call('share.redeem', { token });
  assert.equal(redeem.statusCode, 200);
  const session = cookie(redeem, '__Host-pl-dam-visitor');
  const current = body(await s.call('session', {}, session));
  assert.deepEqual(current.collections, [A]);
  assert.equal(current.canDelegate, false);
  assert.equal((await s.call('share.list', {}, session)).statusCode, 403);
  assert.equal((await s.call('share.create', { collectionId: A }, session)).statusCode, 403);
  const stores = Object.fromEntries(['collections', 'assets', 'groups', 'settings'].map((name) => [name, new Store()]));
  await stores.collections.setJSON(A, { id: A, groupId: F, name: 'Allowed', status: 'published' });
  await stores.collections.setJSON(B, { id: B, name: 'Hidden', status: 'published' });
  await stores.groups.setJSON(F, { id: F, name: 'Private group' });
  const visitor = createVisitorHandler({ access: s.access, stores, storage: {} });
  const list = body(await visitor(request('collections.list', {}, session)));
  assert.deepEqual(list.collections.map((c) => c.id), [A]);
  assert.deepEqual(list.groups, []);
  assert.equal((await visitor(request('asset.list', { collectionId: B }, session))).statusCode, 404);
  assert.equal((await visitor(request('asset.list', { collectionId: A }, session))).statusCode, 200);
  s.advance(8 * 86400000);
  const renewed = cookie(await s.call('share.redeem', { token }), '__Host-pl-dam-visitor');
  const { links } = body(await s.call('share.list', {}, adminCookie));
  assert.equal(links.length, 1);
  assert.equal(links[0].effective, true);
  assert.equal((await s.call('share.revoke', { id: links[0].id }, adminCookie)).statusCode, 200);
  assert.equal(body(await s.call('session', {}, renewed)).authenticated, false);
  assert.equal((await s.call('share.redeem', { token })).statusCode, 401);
});

test('a direct share created by a delegate cannot exceed scope and stops when delegation is revoked', async () => {
  const s = setup();
  await s.grant('delegate@example.com', { scope: 'selected', collections: [A], canDelegate: true });
  const session = await s.login('delegate@example.com');
  assert.equal((await s.call('share.create', { collectionId: B }, session)).statusCode, 403);
  const { token } = body(await s.call('share.create', { collectionId: A }, session));
  const shared = cookie(await s.call('share.redeem', { token }), '__Host-pl-dam-visitor');
  assert.equal(body(await s.call('session', {}, shared)).authenticated, true);
  await s.call('authorizations.revoke', { email: 'delegate@example.com' }, adminCookie);
  assert.equal(body(await s.call('session', {}, shared)).authenticated, false);
  assert.equal((await s.call('share.redeem', { token })).statusCode, 401);
});

test('a saved share still returns a working link if activity recording fails', async () => {
  const s = setup();
  s.stores.events.setJSON = async () => { throw new Error('Events unavailable'); };
  const created = await s.call('share.create', { collectionId: A }, adminCookie);
  assert.equal(created.statusCode, 200);
  assert.equal((await s.call('share.redeem', { token: body(created).token })).statusCode, 200);
});
