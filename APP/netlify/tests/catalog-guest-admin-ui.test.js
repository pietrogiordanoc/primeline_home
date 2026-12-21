import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const createElement = () => ({
  children: [],
  dataset: {},
  listeners: {},
  attributes: {},
  value: '',
  textContent: '',
  classList: {
    values: new Set(),
    toggle(name, enabled) { if (enabled) this.values.add(name); else this.values.delete(name); },
    contains(name) { return this.values.has(name); }
  },
  isConnected: true,
  append(...children) { this.children.push(...children); },
  replaceChildren(...children) { this.children = children; },
  addEventListener(type, listener) { this.listeners[type] = listener; },
  showModal() { this.open = true; },
  close() { this.open = false; },
  focus() { this.focused = true; },
  setAttribute(name, value) { this.attributes[name] = value; },
  removeAttribute(name) { delete this.attributes[name]; }
});

const menuActions = row => row.children[7].children[0].children[1].children;

const pageResponse = (url, entries) => {
  const query = new URL(url, 'https://example.com').searchParams;
  const sort = query.get('sort') || 'createdAt';
  const direction = query.get('direction') === 'ascending' ? 1 : -1;
  const search = (query.get('search') || '').toLowerCase();
  const status = query.get('status') || '';
  const rows = entries.filter(entry =>
    (!status || entry.status === status) &&
    (!search || String(entry.customerEmail || '').toLowerCase().includes(search) ||
      String(entry.sharedBy || '').toLowerCase().includes(search))
  ).sort((a, b) => {
    const left = a[sort] === null ? undefined : a[sort];
    const right = b[sort] === null ? undefined : b[sort];
    if (left === undefined && right !== undefined) return 1;
    if (right === undefined && left !== undefined) return -1;
    const comparison = left === undefined || right === undefined ? 0 :
      typeof left === 'number' ? (left < right ? -1 : left > right ? 1 : 0) : String(left).localeCompare(String(right));
    return comparison * direction || String(a.id).localeCompare(String(b.id));
  });
  return { entries: rows.slice(0, 25), total: rows.length, pages: Math.ceil(rows.length / 25) };
};

test('duplicate cleanup previews all records and retries before confirmed per-customer deletion', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let candidates = [
    { email: 'first@example.com', recordType: 'grant', id: 'first', expiresAt: 100, active: true },
    { email: 'second@example.com', recordType: 'invitation', id: 'second', expiresAt: 100, active: false }
  ];
  let pending = [{ recordType: 'grant', id: 'retry' }];
  const posts = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (options.method === 'GET' && url.includes('cleanupPreview=1')) return {
        ok: true, json: async () => ({
          candidates, pendingCleanup: pending, previewId: 'snapshot',
          customerCount: candidates.length, recordCount: candidates.length, anonymizedRevocations: 0
        })
      };
      if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [], isSuperAdmin: true }) };
      const request = JSON.parse(options.body);
      posts.push(request);
      if (request.action === 'retry-cleanup') {
        pending = [];
        return { ok: true, json: async () => ({ retried: true }) };
      }
      candidates = candidates.filter(item => item.email !== request.customerEmail);
      return { ok: true, json: async () => ({ deleted: 1 }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#cleanUpDuplicates').hidden, false);
  await element('#cleanUpDuplicates').listeners.click();
  assert.match(element('#duplicateCleanupSummary').textContent, /2 obsolete record/);
  assert.equal(element('#duplicateCleanupPreview').children.length, 3);
  assert.equal(posts.length, 0);
  element('#cancelDuplicateCleanup').listeners.click();
  assert.equal(posts.length, 0);
  await element('#cleanUpDuplicates').listeners.click();
  await element('#confirmDuplicateCleanup').listeners.click();
  assert.deepEqual(posts.map(item => item.action), ['retry-cleanup', 'cleanup-duplicates', 'cleanup-duplicates']);
  assert.deepEqual(posts.slice(1).map(item => item.customerEmail), ['first@example.com', 'second@example.com']);
  assert.match(element('#guestAccessStatus').textContent, /2 obsolete record/);
});

test('cleanup stops if the preview changes, and recovery requires a valid customer email', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let candidates = [{ email: 'first@example.com', recordType: 'grant', id: 'first', expiresAt: 100, active: true }];
  const posts = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (options.method === 'GET' && url.includes('cleanupPreview=1')) return {
        ok: true, json: async () => ({
          candidates, pendingCleanup: [], previewId: 'snapshot',
          customerCount: candidates.length, recordCount: candidates.length, anonymizedRevocations: 0
        })
      };
      if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [], isSuperAdmin: true }) };
      posts.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ recovered: true }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  await element('#cleanUpDuplicates').listeners.click();
  candidates = [...candidates, { email: 'other@example.com', recordType: 'grant', id: 'other', expiresAt: 100, active: true }];
  await element('#confirmDuplicateCleanup').listeners.click();
  assert.equal(posts.length, 0);
  assert.match(element('#duplicateCleanupProgress').textContent, /records changed/i);
  element('#cancelDuplicateCleanup').listeners.click();
  element('#recoverCustomerLock').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(posts.length, 0);
  assert.match(element('#guestActionProgress').textContent, /valid customer email/i);
  element('#recoverCustomerLockEmail').value = ' Buyer@Example.com ';
  await element('#confirmDeleteGuests').listeners.click();
  assert.deepEqual(posts[0], { action: 'recover-customer-lock', confirmed: true, customerEmail: 'buyer@example.com' });
  assert.match(element('#guestAccessStatus').textContent, /lock recovered/i);
});

test('pagination loads pages on demand, reuses cached pages, and reload invalidates the cache', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const requests = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async url => {
      requests.push(url);
      const page = Number(new URL(url, 'https://example.com').searchParams.get('page'));
      const count = page === 1 ? 25 : 1;
      const entries = Array.from({ length: count }, (_, i) => ({
        id: `${page}-${i}`, customerEmail: `buyer${page}-${i}@example.com`
      }));
      return { ok: true, json: async () => ({ entries, total: 26, pages: 2, page, asOf: 10, cacheForMs: 60_000 }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(requests.length, 1);
  assert.equal(element('#guestAccessList').children.length, 25);
  await element('#guestAccessNext').listeners.click();
  assert.equal(requests.length, 2);
  assert.equal(element('#guestAccessList').children.length, 1);
  await element('#guestAccessPrevious').listeners.click();
  assert.equal(requests.length, 2);
  assert.equal(element('#guestAccessList').children.length, 25);
  await element('#reloadGuestAccess').listeners.click();
  assert.equal(requests.length, 3);
  assert.match(requests[2], /refresh=1/);
});

test('Manage Access opens extension controls and sends the selected custom date', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const requests = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (_url, options) => {
      if (options.method === 'GET') return {
        ok: true, json: async () => ({ entries: [{ id: 'grant', customerEmail: 'buyer@example.com', canExtend: true }] })
      };
      requests.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ extended: true }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  const menu = element('#guestAccessList').children[0].children[7].children[0];
  assert.equal(menu.children[0].textContent, 'Manage Access');
  menuActions(element('#guestAccessList').children[0])[0].listeners.click();
  assert.equal(element('#extendAccessOptions').hidden, false);
  assert.equal(element('#extendNotifyCustomer').checked, true);
  element('#extendAccessDuration').value = 'custom';
  element('#extendAccessDuration').listeners.change();
  assert.equal(element('#extendAccessDate').hidden, false);
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(requests.length, 0);
  assert.match(element('#guestActionProgress').textContent, /expiration date/i);
  element('#extendAccessDate').value = '2027-01-31';
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { action: 'extend', grantId: 'grant', duration: 'custom', date: '2027-01-31', notifyCustomer: true });
});

test('reissue preselects the original duration and submits changes for Super Admin', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const entry = {
    id: 'invitation', invitationId: 'invitation', recordType: 'invitation',
    customerEmail: 'buyer@example.com', duration: '24 Hours', canReissue: true
  };
  const posts = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (_url, options) => {
      if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [entry], isSuperAdmin: true }) };
      posts.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ invited: true, cleanupFailed: true }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  menuActions(element('#guestAccessList').children[0]).find(button => button.textContent === 'Reissue invitation').listeners.click();
  assert.equal(element('#reissueDurationOptions').hidden, false);
  assert.equal(element('#reissueLegacyDuration').hidden, false);
  assert.equal(element('#reissueDuration').value, '24-hours');
  element('#reissueDuration').value = '6-months';
  await element('#confirmDeleteGuests').listeners.click();
  assert.deepEqual(posts[0], { action: 'reissue', invitationId: 'invitation', duration: '6-months' });
  assert.match(element('#guestAccessStatus').textContent, /invitation was sent.*cleanup was incomplete/i);
  assert.equal(element('#guestAccessStatus').classList.contains('is-error'), true);
});

test('extension and resend report notification failures without misreporting access changes', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const requests = [];
  let connectionLost = false;
  const entry = { id: 'grant', customerEmail: 'buyer@example.com', recordType: 'grant', status: 'active', canExtend: true, canReset: true };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (_url, options) => {
      if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [entry] }) };
      const request = JSON.parse(options.body);
      requests.push(request);
      if (connectionLost) throw new Error('Connection lost.');
      return { ok: true, json: async () => request.action === 'extend'
        ? { extended: true, emailStatus: request.notifyCustomer ? 'failed' : 'not_requested', copyStatus: 'accepted' }
        : { emailStatus: 'accepted', copyStatus: 'failed' } };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  const action = label => menuActions(element('#guestAccessList').children[0]).find(button => button.textContent === label);
  action('Extend Access').listeners.click();
  element('#extendNotifyCustomer').checked = false;
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(requests[0].notifyCustomer, false);
  assert.equal(element('#guestAccessStatus').textContent, 'Catalog access extended.');
  action('Extend Access').listeners.click();
  assert.equal(element('#extendNotifyCustomer').checked, true);
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(requests[1].notifyCustomer, true);
  assert.match(element('#guestAccessStatus').textContent, /access extended.*customer email was not sent/i);
  assert.equal(element('#guestAccessStatus').classList.contains('is-error'), true);
  action('Resend Access Link').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(requests[2].action, 'resend-access');
  assert.match(element('#guestAccessStatus').textContent, /accepted by Resend.*administrative copies could not be sent/i);
  connectionLost = true;
  action('Extend Access').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.match(element('#guestAccessStatus').textContent, /outcome could not be confirmed.*refresh before retrying/i);
});

test('reset history is fetched only when requested', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const requests = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async url => {
      requests.push(url);
      if (url.includes('history=')) return { ok: true, json: async () => ({
        resetHistory: [{ timestamp: 1000, administrator: 'admin@primelinedist.com', emailStatus: 'not_requested' }]
      }) };
      return { ok: true, json: async () => ({
        entries: [{ id: 'grant-1', customerEmail: 'buyer@example.com', recordType: 'grant', canViewResetHistory: true }]
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(requests.length, 1);
  await menuActions(element('#guestAccessList').children[0])
    .find(button => button.textContent === 'Reset History').listeners.click();
  assert.equal(requests.length, 2);
  assert.match(requests[1], /history=grant-1/);
  assert.match(element('#resetHistoryList').children[0].children[1].textContent, /admin@primelinedist\.com/);
});

test('delete confirmation shows the unfiltered eligible count and prevents double submission', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let entries = [
    { id: 'expired', customerEmail: 'one@example.com', status: 'expired', canDelete: true, canBulkDelete: true, recordType: 'invitation' },
    { id: 'revoked', customerEmail: 'two@example.com', status: 'revoked', canDelete: true, canBulkDelete: false, recordType: 'grant' }
  ];
  let resolveDelete;
  let posts = 0;
  const requests = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push(url);
      if (options.method === 'GET' && url.includes('expiredPreview=1')) return { ok: true, json: async () => ({
        candidates: [entries[0]],
        skipped: [{ ...entries[1], reason: 'Protected by record-safety rules.' }]
      }) };
      if (options.method === 'GET') return { ok: true, json: async () => ({
        entries, isSuperAdmin: true, asOf: 1700000000000, snapshotId: '11111111-1111-4111-8111-111111111111'
      }) };
      posts++;
      await new Promise(resolve => { resolveDelete = resolve; });
      entries = entries.filter(entry => entry.id !== 'expired');
      return { ok: true, json: async () => ({
        deleted: 1, skipped: 0, failed: 0
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  element('#guestAccessSearch').value = 'two@example.com';
  element('#guestAccessSearch').listeners.input();
  await element('#deleteExpiredGuests').listeners.click();
  assert.equal(element('#deleteGuestDialog').open, true);
  assert.match(requests.at(-1), /refresh=1/);
  assert.equal(element('#deleteGuestTitle').textContent, 'Delete Records?');
  assert.match(element('#deleteGuestCount').textContent, /1 eligible record/);
  assert.match(element('#deleteGuestCount').textContent, /regardless of filters/);
  const first = element('#confirmDeleteGuests').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts, 1);
  assert.equal(element('#confirmDeleteGuests').disabled, true);
  resolveDelete();
  await first;
  assert.equal(element('#deleteGuestDialog').open, false);
  assert.match(element('#guestAccessStatus').textContent, /1 deleted, 1 skipped, 0 failed/);
  assert.match(element('#guestBulkResults').children[1].children[0].textContent, /record-safety rules/);
  assert.match(requests.at(-1), /refresh=1/);
  assert.equal(element('#guestAccessCount').textContent, '1 matching record(s).');
  await element('#reloadGuestAccess').listeners.click({ type: 'click' });
  assert.equal(element('#guestAccessStatus').textContent, '');
  assert.equal(element('#guestAccessList').children.length, 1);
  const actions = menuActions(element('#guestAccessList').children[0]);
  assert.equal(actions[0].textContent, 'Delete Record');
  actions[0].listeners.click();
  assert.equal(element('#deleteGuestDialog').open, true);
  assert.equal(element('#deleteGuestTitle').textContent, 'Delete Invitation?');
  assert.equal(element('#deleteGuestCustomer').textContent, 'Customer: two@example.com');
  assert.match(element('#deleteGuestMessage').textContent, /immediately revokes access/);
  assert.match(element('#deleteGuestMessage').textContent, /downloaded PDFs.*Issuu URLs cannot be recalled/);
  element('#cancelDeleteGuests').listeners.click();
  assert.equal(element('#deleteGuestDialog').open, false);
  assert.equal(posts, 1);
});

test('partial bulk deletion reports cleanup failure and refreshes the listing and count', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let entries = [
    { id: 'one', status: 'expired', canBulkDelete: true, recordType: 'invitation' },
    { id: 'two', status: 'expired', canBulkDelete: true, recordType: 'invitation' },
    { id: 'three', status: 'expired', canBulkDelete: true, recordType: 'invitation' },
    { id: 'four', status: 'expired', canBulkDelete: true, recordType: 'invitation' }
  ];
  const requests = [];
  const posts = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push(url);
      if (options.method === 'GET' && url.includes('expiredPreview=1')) {
        return { ok: true, json: async () => ({ candidates: [...entries], skipped: [] }) };
      }
      if (options.method === 'GET') return { ok: true, json: async () => ({
        entries, isSuperAdmin: true, total: entries.length, asOf: 1700000000000,
        snapshotId: '11111111-1111-4111-8111-111111111111'
      }) };
      const id = JSON.parse(options.body).records[0].id;
      posts.push(id);
      if (id === 'one' || id === 'three') {
        entries = entries.filter(entry => entry.id !== id);
        return { ok: true, json: async () => ({ deleted: 1, skipped: 0, failed: 0 }) };
      }
      if (id === 'two') {
        entries = entries.filter(entry => entry.id !== id);
        return { ok: false, status: 503, json: async () => ({
          deleted: 0, skipped: 0, failed: 1,
          details: [{ reason: 'Access invalidated; Blob cleanup is incomplete. Retry using Clean Up Duplicates.' }]
        }) };
      }
      return { ok: true, json: async () => ({
        deleted: 0, skipped: 1, failed: 0, details: [{ reason: 'Customer lock requires recovery.' }]
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  await element('#deleteExpiredGuests').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.match(element('#guestAccessStatus').textContent, /2 deleted, 1 skipped, 1 failed/);
  const issues = element('#guestBulkResults').children[1].children.map(item => item.textContent);
  assert.match(issues[0], /invalidated.*cleanup is incomplete.*Clean Up Duplicates/);
  assert.match(issues[1], /lock requires recovery/);
  assert.deepEqual(posts, ['one', 'two', 'three', 'four']);
  assert.equal(element('#guestAccessStatus').classList.contains('is-error'), true);
  assert.match(requests.at(-1), /refresh=1/);
  assert.equal(element('#guestAccessCount').textContent, '1 matching record(s).');
  assert.equal(element('#guestAccessList').children.length, 1);
});

test('awaiting response uses the existing menu, amber status, date and filter', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let marked = false;
  const requests = [];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push(url);
      if (options.method === 'POST') {
        const payload = JSON.parse(options.body);
        marked = payload.action === 'mark-awaiting-response';
        return { ok: true, json: async () => ({ awaitingResponseAt: marked ? 1700000000000 : null }) };
      }
      return { ok: true, json: async () => ({
        isSuperAdmin: true, asOf: 1700000000100, snapshotId: '11111111-1111-4111-8111-111111111111',
        bulkEligibleCount: marked ? 0 : 1, bulkReviewCount: 1, entries: [{
          id: 'expired', invitationId: 'expired', customerEmail: 'buyer@example.com',
          recordType: 'invitation', status: marked ? 'awaiting-response' : 'expired',
          canDelete: true, canReissue: true, canMarkAwaiting: !marked, canClearAwaiting: marked,
          canBulkDelete: !marked, awaitingResponseAt: marked ? 1700000000000 : undefined,
          bulkBlockReason: marked ? 'Marked as Awaiting Response.' : null
        }]
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  let actions = menuActions(element('#guestAccessList').children[0]);
  actions.find(button => button.textContent === 'Mark as Awaiting Response').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  const row = element('#guestAccessList').children[0];
  assert.equal(row.children[5].textContent, 'Expired · Awaiting Response');
  assert.equal(row.children[5].className, 'guest-status-awaiting');
  assert.match(row.children[5].children[0].textContent, /^Marked /);
  assert.match(row.children[5].children[1].textContent, /Awaiting Response/);
  actions = menuActions(row);
  assert.ok(actions.some(button => button.textContent === 'Reissue invitation'));
  assert.ok(actions.some(button => button.textContent === 'Delete Record'));
  assert.ok(actions.some(button => button.textContent === 'Clear Awaiting Response'));
  assert.equal(element('#deleteExpiredGuests').disabled, false);
  element('#guestAccessStatusFilter').value = 'awaiting-response';
  await element('#guestAccessStatusFilter').listeners.change();
  assert.match(requests.at(-1), /status=awaiting-response/);
  actions = menuActions(element('#guestAccessList').children[0]);
  actions.find(button => button.textContent === 'Clear Awaiting Response').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(element('#guestAccessList').children[0].children[5].textContent, 'Expired');
});

test('bulk review explains protected records even when none can be deleted', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let posts = 0;
  let isSuperAdmin = true;
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (options.method === 'POST') posts++;
      if (url.includes('expiredPreview=1')) return { ok: true, json: async () => ({
        candidates: [], skipped: [{ id: 'expired', recordType: 'grant',
          customerEmail: 'buyer@example.com', reason: 'Marked as Awaiting Response.' }]
      }) };
      return { ok: true, json: async () => ({
        isSuperAdmin, entries: [], bulkEligibleCount: 0, bulkReviewCount: 1,
        asOf: 1700000000000, snapshotId: '11111111-1111-4111-8111-111111111111'
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#deleteExpiredGuests').disabled, false);
  await element('#deleteExpiredGuests').listeners.click();
  assert.match(element('#deleteGuestCount').textContent, /0 eligible/);
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(posts, 0);
  assert.match(element('#guestAccessStatus').textContent, /0 deleted, 1 skipped, 0 failed/);
  assert.match(element('#guestBulkResults').children[1].children[0].textContent, /buyer@example.com.*Awaiting Response/);
  isSuperAdmin = false;
  await element('#reloadGuestAccess').listeners.click();
  assert.equal(element('#guestBulkResults').hidden, true);
  assert.equal(element('#guestBulkResults').children.length, 0);
});

test('bulk review refreshes an initially empty expired count before confirming', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  let listCalls = 0;
  let previewUrl = '';
  const entry = { id: 'expired', recordType: 'invitation', status: 'expired', canBulkDelete: true };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (url.includes('expiredPreview=1')) {
        previewUrl = url;
        return { ok: true, json: async () => ({ candidates: [entry], skipped: [] }) };
      }
      if (options.method === 'POST') return { ok: true, json: async () => ({ deleted: 1, skipped: 0, failed: 0 }) };
      listCalls++;
      const expired = listCalls === 2;
      return { ok: true, json: async () => ({
        isSuperAdmin: true, entries: expired ? [entry] : [], bulkEligibleCount: expired ? 1 : 0,
        bulkReviewCount: expired ? 1 : 0, asOf: expired ? 1700000000001 : 1700000000000,
        snapshotId: expired ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111'
      }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#deleteExpiredGuests').disabled, false);
  await element('#deleteExpiredGuests').listeners.click();
  assert.match(element('#deleteGuestCount').textContent, /1 eligible/);
  await element('#confirmDeleteGuests').listeners.click();
  assert.match(previewUrl, /asOf=1700000000001/);
  assert.match(previewUrl, /snapshotId=22222222-2222-4222-8222-222222222222/);
});

test('all guest actions use accessible confirmations, preserve payloads and prevent duplicate submissions', async () => {
  const cases = [
    { label: 'Reset Customer Access', title: 'Reset Customer Access?', confirm: 'Reset Only', action: 'reset-devices', destructive: false },
    { label: 'Revoke access', title: 'Revoke Access?', confirm: 'Confirm Revoke', action: 'revoke', destructive: true },
    { label: 'Reissue invitation', title: 'Reissue Invitation?', confirm: 'Confirm Reissue', action: 'reissue', destructive: false },
    { label: 'Delete Record', title: 'Delete Invitation?', confirm: 'Confirm Delete', action: 'delete', destructive: true }
  ];
  for (const scenario of cases) {
    const elements = new Map();
    const element = selector => {
      if (!elements.has(selector)) elements.set(selector, createElement());
      return elements.get(selector);
    };
    const entry = {
      id: 'grant-1', invitationId: 'invitation-1', recordType: 'grant', customerEmail: 'buyer@example.com',
      status: 'active', duration: '3 Months', canRevoke: true, canReset: true, canReissue: true, canDelete: true
    };
    const requests = [];
    let resolvePost;
    const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
      .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
    const context = {
      document: { querySelector: element, querySelectorAll: () => [], createElement },
      crypto: { randomUUID },
      fetch: async (_url, options) => {
        if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [entry], asOf: 10, isSuperAdmin: true }) };
        requests.push(JSON.parse(options.body));
        await new Promise(resolve => { resolvePost = resolve; });
        return { ok: true, json: async () => scenario.action === 'delete' ? { deleted: 1 }
          : scenario.action === 'reset-devices' ? { devicesReset: true, emailStatus: 'not_requested' }
          : scenario.action === 'reissue' ? { invited: true } : {} };
      }
    };
    runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
    await context.initialize();
    const findAction = () => menuActions(element('#guestAccessList').children[0])
      .find(button => button.textContent === scenario.label);
    let trigger = findAction();
    trigger.listeners.click();
    assert.equal(element('#deleteGuestDialog').open, true, scenario.action);
    assert.equal(element('#deleteGuestTitle').textContent, scenario.title);
    assert.equal(element('#deleteGuestCustomer').textContent, 'Customer: buyer@example.com');
    assert.notEqual(element('#deleteGuestMessage').textContent, '');
    assert.equal(element('#confirmDeleteGuests').textContent, scenario.confirm);
    assert.equal(element('#confirmDeleteGuests').classList.contains('is-danger'), scenario.destructive);
    assert.equal(element('#cancelDeleteGuests').focused, true);
    element('#cancelDeleteGuests').listeners.click();
    assert.equal(element('#deleteGuestDialog').open, false);
    assert.equal(element('#guestAccessList').children[0].children[7].children[0].children[0].focused, true);
    assert.equal(requests.length, 0);

    trigger = findAction();
    trigger.listeners.click();
    let prevented = false;
    element('#deleteGuestDialog').listeners.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(element('#deleteGuestDialog').open, false);
    assert.equal(element('#guestAccessList').children[0].children[7].children[0].children[0].focused, true);

    findAction().listeners.click();
    const first = element('#confirmDeleteGuests').listeners.click();
    await element('#confirmDeleteGuests').listeners.click();
    element('#deleteGuestDialog').listeners.cancel({ preventDefault() {} });
    assert.equal(element('#deleteGuestDialog').open, true);
    assert.equal(element('#confirmDeleteGuests').disabled, true);
    assert.equal(element('#cancelDeleteGuests').disabled, true);
    assert.equal(element('#deleteGuestDialog').attributes['aria-busy'], 'true');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, scenario.action);
    if (scenario.action === 'reset-devices') assert.equal(requests[0].confirmed, true);
    if (scenario.action === 'reissue') {
      assert.equal(requests[0].invitationId, 'invitation-1');
      assert.equal(requests[0].duration, '3-months');
    }
    if (scenario.action === 'delete') {
      assert.equal(requests[0].recordType, 'grant');
      assert.equal(requests[0].id, 'grant-1');
    }
    resolvePost();
    await first;
    assert.equal(element('#deleteGuestDialog').open, false);
    assert.equal(element('#guestAccessStatus').focused, true);
    assert.notEqual(element('#guestAccessStatus').textContent, '');
    assert.equal(element('#confirmDeleteGuests').disabled, false);
    assert.equal(element('#deleteGuestDialog').attributes['aria-busy'], undefined);
  }
});

test('guest action failures are reported in the application and allow retry', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const entry = { id: 'grant', customerEmail: 'buyer@example.com', status: 'active', canRevoke: true };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (_url, options) => options.method === 'GET'
      ? { ok: true, json: async () => ({ entries: [entry] }) }
      : { ok: false, json: async () => ({ error: 'Access denied.' }) }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  const actions = () => menuActions(element('#guestAccessList').children[0]);
  actions().find(button => button.textContent === 'Revoke access').listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(element('#deleteGuestDialog').open, false);
  assert.equal(element('#guestAccessStatus').textContent, 'Access denied.');
  assert.equal(element('#guestAccessStatus').classList.contains('is-error'), true);
  assert.equal(element('#guestAccessStatus').focused, true);
  actions().find(button => button.textContent === 'Revoke access').listeners.click();
  assert.equal(element('#deleteGuestDialog').open, true);
});

test('reset history is sortable and shows recorded statuses without inventing legacy data', async () => {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const sort = createElement();
  sort.dataset.guestSort = 'resetCount';
  sort.parentElement = createElement();
  const indicator = createElement();
  sort.querySelector = () => indicator;
  const entries = [
    { id: 'legacy', customerEmail: 'legacy@example.com', resetCount: null, resetHistory: null },
    { id: 'one', customerEmail: 'one@example.com', resetCount: 1, resetHistory: [
      { timestamp: 1000, administrator: 'admin@primelinedist.com', previousDeviceCount: 2, emailStatus: 'unrecorded' }
    ] },
    { id: 'two', customerEmail: 'two@example.com', resetCount: 2, resetHistory: [
      { timestamp: 1000, administrator: 'admin@primelinedist.com', previousDeviceCount: 1, emailStatus: 'not_requested' },
      { timestamp: 2000, administrator: 'admin@primelinedist.com', previousDeviceCount: null, emailStatus: 'accepted' }
    ] }
  ];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [sort], createElement },
    fetch: async url => ({ ok: true, json: async () => pageResponse(url, entries) })
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  await sort.listeners.click();
  const rows = () => element('#guestAccessList').children;
  assert.deepEqual(rows().map(row => row.children[0].textContent), ['one@example.com', 'two@example.com', 'legacy@example.com']);
  menuActions(rows()[1]).find(button => button.textContent === 'Reset History').listeners.click();
  assert.equal(element('#resetHistoryDialog').open, true);
  const history = element('#resetHistoryList').children;
  assert.match(history[0].children[1].textContent, /Previous devices: Not recorded.*Accepted by Resend \(delivery not confirmed\)/);
  assert.match(history[1].children[1].textContent, /Previous devices: 1.*Email Not Requested/);
  element('#closeResetHistory').listeners.click();
  menuActions(rows()[2]).find(button => button.textContent === 'Reset History').listeners.click();
  assert.equal(element('#resetHistoryList').children[0].textContent, 'No history available.');
  element('#resetHistoryDialog').listeners.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(element('#resetHistoryDialog').open, false);
});

test('reset and send reports provider outcomes without claiming delivery', async () => {
  for (const [status, message] of [
    ['accepted', /accepted by Resend; delivery is not confirmed/i],
    ['failed', /access reset, but the access email was not sent/i],
    ['unknown', /access reset.*pending or unknown/i]
  ]) {
    const elements = new Map();
    const element = selector => {
      if (!elements.has(selector)) elements.set(selector, createElement());
      return elements.get(selector);
    };
    const entry = { id: 'grant', customerEmail: 'buyer@example.com', status: 'active', canReset: true };
    const requests = [];
    const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
      .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
    const context = {
      document: { querySelector: element, querySelectorAll: () => [], createElement },
      crypto: { randomUUID },
      fetch: async (_url, options) => {
        if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [entry] }) };
        requests.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ devicesReset: true, emailStatus: status }) };
      }
    };
    runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
    await context.initialize();
    menuActions(element('#guestAccessList').children[0]).find(button => button.textContent === 'Reset Customer Access').listeners.click();
    assert.equal(element('#sendRecoveryAfterReset').hidden, false);
    await element('#sendRecoveryAfterReset').listeners.click();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].sendLink, true);
    assert.match(requests[0].operationId, /^[0-9a-f-]{36}$/);
    assert.match(element('#guestAccessStatus').textContent, message);
  }
});

test('created date displays and sorts invitation timestamps with missing dates last', async () => {
  const elements = new Map();
  const element = (selector) => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const sortButton = (key) => {
    const button = createElement();
    button.dataset.guestSort = key;
    button.parentElement = createElement();
    const indicator = createElement();
    button.querySelector = () => indicator;
    return button;
  };
  const created = sortButton('createdAt');
  const email = sortButton('customerEmail');
  const entries = [
    { id: 'legacy', customerEmail: 'legacy@example.com', sharedBy: 'sales@example.com', status: 'active', createdAt: null, expiresAt: null },
    { id: 'new', customerEmail: 'new@example.com', sharedBy: 'sales@example.com', status: 'active', createdAt: 1700000000000, expiresAt: 1700000000000 },
    { id: 'old', customerEmail: 'old@example.com', sharedBy: 'sales@example.com', status: 'pending', createdAt: 1600000000000, expiresAt: 1800000000000 }
  ];
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: {
      querySelector: element,
      querySelectorAll: () => [created, email],
      createElement
    },
    fetch: async url => ({ ok: true, json: async () => pageResponse(url, entries) })
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  const rows = () => element('#guestAccessList').children;
  const emails = () => rows().map(row => row.children[0].textContent);
  assert.deepEqual(emails(), ['new@example.com', 'old@example.com', 'legacy@example.com']);
  assert.equal(created.parentElement.attributes['aria-sort'], 'descending');
  assert.equal(rows()[0].children[3].dataset.label, 'Created');
  assert.equal(rows()[0].children[3].textContent, rows()[0].children[4].textContent);
  assert.equal(rows()[2].children[3].textContent, '—');

  await created.listeners.click();
  assert.deepEqual(emails(), ['old@example.com', 'new@example.com', 'legacy@example.com']);
  assert.equal(created.parentElement.attributes['aria-sort'], 'ascending');
  await created.listeners.click();
  assert.deepEqual(emails(), ['new@example.com', 'old@example.com', 'legacy@example.com']);
  element('#guestAccessStatusFilter').value = 'active';
  await element('#guestAccessStatusFilter').listeners.change();
  element('#guestAccessSearch').value = 'example.com';
  await element('#guestAccessSearch').listeners.input();
  assert.deepEqual(emails(), ['new@example.com', 'legacy@example.com']);
  await email.listeners.click();
  await created.listeners.click();
  assert.deepEqual(emails(), ['new@example.com', 'legacy@example.com']);
});

test('seller UI scopes requests and permits reissue duration without offering admin tools', async () => {
  const elements = new Map(), requests = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const entry = { id: 'invitation', invitationId: 'invitation', recordType: 'invitation',
    customerEmail: 'buyer@example.com', duration: '7 Days', canReissue: true, canDelete: false };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    window: { location: { search: '?view=my-customers' } }, URLSearchParams,
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => options.method === 'GET'
        ? { entries: [entry], sellerMode: true, isSuperAdmin: false }
        : { invited: true, copyStatus: 'accepted' } };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#cleanUpDuplicates').hidden, true);
  assert.equal(element('#recoverCustomerLock').hidden, true);
  assert.equal(element('#deleteExpiredGuests').disabled, true);
  const actions = menuActions(element('#guestAccessList').children[0]);
  assert.deepEqual(actions.map(button => button.textContent), ['Reissue invitation']);
  actions[0].listeners.click();
  assert.equal(element('#reissueDurationOptions').hidden, false);
  element('#reissueDuration').value = 'permanent';
  await element('#confirmDeleteGuests').listeners.click();
  assert.ok(requests.every(request => request.url.includes('scope=mine')));
  assert.deepEqual(JSON.parse(requests.find(request => request.options.method === 'POST').options.body),
    { action: 'reissue', invitationId: 'invitation', duration: 'permanent' });
});

test('Super Admin can transfer a customer through the existing dialog', async () => {
  const elements = new Map(), posts = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const entry = { id: 'grant', recordType: 'grant', customerEmail: 'buyer@example.com',
    sharedBy: 'sales@primelinedist.com', status: 'active', canDelete: true };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (options.method === 'GET') return { ok: true, json: async () => ({ entries: [entry], isSuperAdmin: true }) };
      posts.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ transferred: true, changed: 2, copyStatus: 'accepted' }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  menuActions(element('#guestAccessList').children[0]).find(button => button.textContent === 'Transfer Customer').listeners.click();
  assert.equal(element('#transferCustomerOptions').hidden, false);
  element('#transferCustomerEmail').value = 'outside@example.com';
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(posts.length, 0);
  element('#transferCustomerEmail').value = 'New@primelinedist.com';
  await element('#confirmDeleteGuests').listeners.click();
  assert.deepEqual(posts, [{ action: 'transfer-customer', customerEmail: 'buyer@example.com', confirmed: true, newSellerEmail: 'new@primelinedist.com' }]);
  assert.match(element('#guestAccessStatus').textContent, /Customer transferred/);
});

test('Super Admin previews and confirms bulk transfer, processes all customers and shows summary outcome', async () => {
  const elements = new Map(), posts = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  let processed = 0;
  const context = {
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      if (options.method === 'GET') return { ok: true, json: async () => url.includes('bulkTransferPreview=1')
        ? { total: 2, skipped: [], fingerprint: 'preview' }
        : { entries: [], isSuperAdmin: true, salespeople: ['sales@primelinedist.com'] } };
      const body = JSON.parse(options.body); posts.push(body);
      if (body.action === 'bulk-transfer-step') processed++;
      return { ok: true, json: async () => ({ id: 'job', total: 2, processed: Math.min(2, processed),
        transferred: Math.min(2, processed), issues: [], done: processed === 3 }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#bulkTransferCustomers').hidden, false);
  element('#bulkTransferCustomers').listeners.click();
  element('#bulkTransferSource').value = 'sales@primelinedist.com';
  element('#bulkTransferTarget').value = 'new@primelinedist.com';
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(posts.length, 0);
  assert.match(element('#deleteGuestCount').textContent, /2 customer/);
  await element('#confirmDeleteGuests').listeners.click();
  assert.deepEqual(posts.map(p => p.action), ['bulk-transfer-start', 'bulk-transfer-step', 'bulk-transfer-step', 'bulk-transfer-step']);
  assert.match(element('#guestAccessStatus').textContent, /2 customer\(s\) transferred/);
});

test('View as Salesperson opens selected scope and does not issue a mutation or use seller authentication', async () => {
  const elements = new Map(), requests = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = { window: { location: { search: '' } }, URLSearchParams,
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => ({ entries: [], isSuperAdmin: true, salespeople: ['sales@primelinedist.com', 'other@primelinedist.com'] }) };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#viewAsSalesperson').hidden, false);
  element('#viewAsSalesperson').listeners.click();
  assert.equal(element('#viewAsSalespersonOptions').hidden, false);
  element('#viewAsSalespersonEmail').value = 'sales@primelinedist.com';
  await element('#confirmDeleteGuests').listeners.click();
  assert.equal(context.window.location.href, '/admin/?view=as-salesperson&seller=sales%40primelinedist.com');
  assert.ok(requests.every(request => request.options.method === 'GET'));
});

test('supervision UI uses explicit selected seller scope and hides all Super Admin tools', async () => {
  const elements = new Map(), requests = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, createElement());
    return elements.get(selector);
  };
  const entry = { id: 'grant', recordType: 'grant', customerEmail: 'buyer@example.com', sharedBy: 'sales@primelinedist.com',
    status: 'active', canRevoke: true, canExtend: true };
  const script = readFileSync(new URL('../../assets/js/catalog-guest-admin.js', import.meta.url), 'utf8')
    .replace('export const initializeCatalogGuestAdmin', 'const initializeCatalogGuestAdmin');
  const context = { window: { location: { search: '?view=as-salesperson&seller=sales%40primelinedist.com' } }, URLSearchParams,
    document: { querySelector: element, querySelectorAll: () => [], createElement },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => options.method === 'GET'
        ? { entries: [entry], isSuperAdmin: false, sellerMode: true, supervisorMode: true, viewedSeller: entry.sharedBy }
        : { extended: true, emailStatus: 'accepted', copyStatus: 'accepted' } };
    }
  };
  runInNewContext(`${script}\nglobalThis.initialize = initializeCatalogGuestAdmin;`, context);
  await context.initialize();
  assert.equal(element('#viewAsSalesperson').hidden, true);
  assert.equal(element('#bulkTransferCustomers').hidden, true);
  assert.equal(element('#cleanUpDuplicates').hidden, true);
  const actions = menuActions(element('#guestAccessList').children[0]);
  assert.deepEqual(actions.map(button => button.textContent), ['Extend Access', 'Revoke access']);
  actions[0].listeners.click();
  await element('#confirmDeleteGuests').listeners.click();
  assert.ok(requests.every(request => request.url.includes('scope=supervise&seller=sales%40primelinedist.com')));
  assert.equal(JSON.parse(requests.find(request => request.options.method === 'POST').options.body).action, 'extend');
});

test('supervisor staff catalog and share preview require admin session and cannot send invitations', async () => {
  const script = readFileSync(new URL('../../catalog-pdf/catalog-pdf.js', import.meta.url), 'utf8');
  for (const [authenticated, seller, permitted] of [
    [true, 'sales@primelinedist.com', true],
    [false, 'sales@primelinedist.com', false],
    [true, 'outside@example.com', false]
  ]) {
    const elements = new Map(), requests = [];
    const element = selector => {
      if (!elements.has(selector)) {
        const node = createElement();
        node.hidden = true;
        node.classList.add = node.classList.remove = () => {};
        node.querySelector = child => element(selector + ' ' + child);
        node.click = () => node.listeners.click?.();
        elements.set(selector, node);
      }
      return elements.get(selector);
    };
    const search = '?view=as-salesperson&seller=' + encodeURIComponent(seller) + '&open=share';
    runInNewContext(script, {
      window: { location: { search } }, URLSearchParams, document: { querySelector: element },
      fetch: async (url, options) => {
        requests.push({ url, method: options.method });
        return { ok: true, json: async () => ({ authenticated }) };
      },
      setTimeout: () => 1, clearTimeout() {}
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(element('#catalogViewer').hidden, !permitted);
    assert.equal(element('#shareCatalogButton').hidden, !permitted);
    assert.equal(element('#catalogSupervisionBanner').hidden, !permitted);
    if (permitted) {
      assert.equal(element('#staffCustomersButton').href, '/admin/?view=as-salesperson&seller=sales%40primelinedist.com');
      assert.equal(element('#shareManageCustomers').href, element('#staffCustomersButton').href);
      assert.equal(element('#staffDownloadButton').attributes['aria-disabled'], 'true');
      assert.equal(element('#staffCorporateEmail').value, seller);
      assert.equal(element('#shareCatalogDialog').open, true);
    }
    await element('#shareCatalogForm').listeners.submit({ preventDefault() {} });
    if (permitted) assert.match(element('#shareCatalogStatus').textContent, /No invitation was sent/);
    assert.deepEqual(requests, [{ url: '/api/admin/session', method: 'GET' }]);
  }
});

test('seller catalog uses seller scope for navigation and sharing without another sign-in', async () => {
  const elements = new Map(), requests = [];
  const element = selector => {
    if (!elements.has(selector)) {
      const node = createElement();
      node.hidden = true;
      node.classList.add = node.classList.remove = () => {};
      node.querySelector = child => element(selector + ' ' + child);
      node.reportValidity = () => true;
      elements.set(selector, node);
    }
    return elements.get(selector);
  };
  const script = readFileSync(new URL('../../catalog-pdf/catalog-pdf.js', import.meta.url), 'utf8');
  runInNewContext(script, {
    window: { location: { search: '?view=my-customers' } }, URLSearchParams,
    document: { querySelector: element },
    fetch: async (url, options) => {
      requests.push({ url, method: options.method });
      return { ok: true, json: async () => url.includes('session')
        ? { authenticated: true, resource: 'catalog-seller' }
        : { email: 'sales@primelinedist.com', fullName: 'Seller' } };
    },
    setTimeout: () => 1, clearTimeout() {}
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('#catalogViewer').hidden, false);
  assert.equal(element('#staffCustomersButton').href, '/admin/?view=my-customers');
  assert.equal(element('#staffDownloadButton').href, '/api/catalog/staff/download?scope=mine');
  element('#shareCatalogButton').listeners.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('#staffCorporateEmail').value, 'sales@primelinedist.com');
  assert.deepEqual(requests, [
    { url: '/api/admin/session?scope=mine', method: 'GET' },
    { url: '/api/catalog/staff/share?scope=mine', method: 'GET' }
  ]);
});

test('personal seller link automatically redeems without confirmation screen', async () => {
  const script = readFileSync(new URL('../../assets/js/admin.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../admin/index.html', import.meta.url), 'utf8');
  const initialize = script.slice(script.indexOf('const initializeAdminSession = async () =>'), script.indexOf('initializeAdminSession().catch'));
  const calls = [];
  const token = 'a'.repeat(64) + '.123.secret';
  const context = {
    sellerMagicToken: token, sellerFromStaff: false,
    loadSession: async hash => { calls.push(['check', hash]); return false; },
    openSellerBridge: async (body, hash) => { calls.push(['redeem', body.sellerToken, hash]); return true; },
    showSignedOut: () => assert.fail('No confirmation or login should appear'),
    showStatus: () => assert.fail('No confirmation or login should appear')
  };
  await runInNewContext(initialize + '\ninitializeAdminSession();', context);
  assert.deepEqual(calls, [['check', 'a'.repeat(64)], ['redeem', token, 'a'.repeat(64)]]);
  assert.doesNotMatch(html, /id="continueSellerMagic"/);
  assert.match(html, /id="staffCatalogMenu"/);
});
