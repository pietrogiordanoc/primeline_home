const catalogView = typeof window !== 'undefined' ? new URLSearchParams(window.location?.search || '') : null;
const supervisorMode = catalogView?.get('view') === 'as-salesperson';
const viewedSeller = supervisorMode ? (catalogView.get('seller') || '').trim().toLowerCase() : '';
const sellerMode = catalogView?.get('view') === 'my-customers' || supervisorMode;
const guestApiUrl = (query = '') => '/api/admin/catalog-guests' + (supervisorMode
  ? '?scope=supervise&seller=' + encodeURIComponent(viewedSeller) + (query ? '&' + query : '')
  : sellerMode ? '?scope=mine' + (query ? '&' + query : '') : query ? '?' + query : '');
const guestAccessList = document.querySelector('#guestAccessList');
const guestAccessStatus = document.querySelector('#guestAccessStatus');
const guestBulkResults = document.querySelector('#guestBulkResults');
const emptyGuestAccess = document.querySelector('#emptyGuestAccess');
const reloadGuestAccess = document.querySelector('#reloadGuestAccess');
const guestAccessSearch = document.querySelector('#guestAccessSearch');
const guestAccessStatusFilter = document.querySelector('#guestAccessStatusFilter');
const guestAccessSharedByFilter = document.querySelector('#guestAccessSharedByFilter');
const clearGuestAccessFilters = document.querySelector('#clearGuestAccessFilters');
const guestAccessCount = document.querySelector('#guestAccessCount');
const guestAccessPrevious = document.querySelector('#guestAccessPrevious');
const guestAccessNext = document.querySelector('#guestAccessNext');
const guestAccessPage = document.querySelector('#guestAccessPage');
const deleteExpiredGuests = document.querySelector('#deleteExpiredGuests');
const viewAsSalesperson = document.querySelector('#viewAsSalesperson');
const viewAsSalespersonOptions = document.querySelector('#viewAsSalespersonOptions');
const viewAsSalespersonEmail = document.querySelector('#viewAsSalespersonEmail');
const bulkTransferCustomers = document.querySelector('#bulkTransferCustomers');
const bulkTransferOptions = document.querySelector('#bulkTransferOptions');
const bulkTransferSource = document.querySelector('#bulkTransferSource');
const bulkTransferTarget = document.querySelector('#bulkTransferTarget');
const bulkTransferSuggestions = document.querySelector('#bulkTransferSuggestions');
let bulkSalespeople = [];
const cleanUpDuplicates = document.querySelector('#cleanUpDuplicates');
const recoverCustomerLock = document.querySelector('#recoverCustomerLock');
const deleteGuestDialog = document.querySelector('#deleteGuestDialog');
const deleteGuestTitle = document.querySelector('#deleteGuestTitle');
const deleteGuestCustomer = document.querySelector('#deleteGuestCustomer');
const deleteGuestMessage = document.querySelector('#deleteGuestMessage');
const deleteGuestCount = document.querySelector('#deleteGuestCount');
const extendAccessOptions = document.querySelector('#extendAccessOptions');
const extendAccessDuration = document.querySelector('#extendAccessDuration');
const extendAccessDate = document.querySelector('#extendAccessDate');
const extendAccessDateLabel = document.querySelector('#extendAccessDateLabel');
const extendNotifyCustomer = document.querySelector('#extendNotifyCustomer');
const reissueDurationOptions = document.querySelector('#reissueDurationOptions');
const reissueDuration = document.querySelector('#reissueDuration');
const reissueLegacyDuration = document.querySelector('#reissueLegacyDuration');
const recoverCustomerLockOptions = document.querySelector('#recoverCustomerLockOptions');
const recoverCustomerLockEmail = document.querySelector('#recoverCustomerLockEmail');
const transferCustomerOptions = document.querySelector('#transferCustomerOptions');
const transferCustomerEmail = document.querySelector('#transferCustomerEmail');
const guestActionProgress = document.querySelector('#guestActionProgress');
const cancelDeleteGuests = document.querySelector('#cancelDeleteGuests');
const confirmDeleteGuests = document.querySelector('#confirmDeleteGuests');
const sendRecoveryAfterReset = document.querySelector('#sendRecoveryAfterReset');
const resetHistoryDialog = document.querySelector('#resetHistoryDialog');
const resetHistoryCustomer = document.querySelector('#resetHistoryCustomer');
const resetHistoryList = document.querySelector('#resetHistoryList');
const closeResetHistory = document.querySelector('#closeResetHistory');
const duplicateCleanupDialog = document.querySelector('#duplicateCleanupDialog');
const duplicateCleanupSummary = document.querySelector('#duplicateCleanupSummary');
const duplicateCleanupPreview = document.querySelector('#duplicateCleanupPreview');
const duplicateCleanupProgress = document.querySelector('#duplicateCleanupProgress');
const cancelDuplicateCleanup = document.querySelector('#cancelDuplicateCleanup');
const confirmDuplicateCleanup = document.querySelector('#confirmDuplicateCleanup');
const guestSortButtons = document.querySelectorAll('[data-guest-sort]');
let guestEntries = [];
let guestEntriesAsOf = null;
let guestSnapshotId = null;
let guestTotal = 0;
let guestPage = 1;
let guestPages = 0;
let bulkEligibleCount = 0;
let bulkReviewCount = 0;
let loadSequence = 0;
const pageCache = new Map();
let sortKey = 'createdAt';
let sortDirection = 'descending';
let initialized = false;
let pendingAction = null;
let actionTrigger = null;
let historyTrigger = null;
let historySequence = 0;
let submitting = false;
let preparingBulkReview = false;
let cleanupSubmitting = false;
let cleanupSequence = 0;
let cleanupPlan = null;
let isSuperAdmin = false;

const setGuestAccessStatus = (message, isError = false) => {
  guestAccessStatus.textContent = message;
  guestAccessStatus.classList.toggle('is-error', isError);
};

const formatExpiration = (value) => {
  if (value === null) return 'No expiration';
  if (!Number.isFinite(value)) return '—';
  return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
};

const actionButton = (label, action) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'admin-text-button';
  button.textContent = label;
  button.addEventListener('click', () => action(button));
  return button;
};

const normalizeEmail = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';

const refreshSharedByOptions = (values) => {
  const selected = guestAccessSharedByFilter.value;
  const salespeople = new Map();
  values.forEach((value) => {
    const key = normalizeEmail(value);
    if (key && !salespeople.has(key)) salespeople.set(key, value.trim());
  });
  const allOption = document.createElement('option');
  allOption.value = '';
  allOption.textContent = 'All salespeople';
  guestAccessSharedByFilter.replaceChildren(allOption);
  [...salespeople].sort((a, b) => a[1].localeCompare(b[1])).forEach(([key, label]) => {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = label;
    guestAccessSharedByFilter.append(option);
  });
  guestAccessSharedByFilter.value = salespeople.has(selected) ? selected : '';
};

const renderSellerExpirationNotice = notice => {
  const labels = {
    sent: 'Seller notified', 'legacy-sent': 'Notice sent · recipient unrecorded',
    'previous-seller': 'Previous seller notified', failed: 'Notice failed',
    unknown: 'Notice unconfirmed', sending: 'Notice in progress / unconfirmed',
    unrecorded: 'No notice recorded', unavailable: 'Notice status unavailable',
    'no-seller': 'No seller assigned', 'admin-owner': 'Super Admin is owner'
  };
  const details = document.createElement('details');
  details.className = `guest-expiration-notice is-${notice.status === 'sent' ? 'sent' : notice.status === 'failed' ? 'failed' : 'review'}`;
  const summary = document.createElement('summary');
  summary.textContent = labels[notice.status] || labels.unavailable;
  details.append(summary);
  const info = document.createElement('small');
  const date = notice.sentAt ?? notice.updatedAt;
  info.textContent = [
    notice.recipient ? `To: ${notice.recipient}` : '',
    Number.isFinite(date) ? new Date(date).toLocaleString() : '',
    ['sent', 'legacy-sent', 'previous-seller'].includes(notice.status)
      ? 'Accepted by email provider; delivery not verified here.' : '',
    notice.status === 'unrecorded' ? 'No matching seller notification record for this expiration.' : ''
  ].filter(Boolean).join(' · ');
  if (info.textContent) details.append(info);
  if (notice.messageId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(notice.messageId)) {
    const link = document.createElement('a');
    link.href = `https://resend.com/emails/${notice.messageId}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'View email in Resend';
    details.append(link);
  }
  return details;
};

const renderGuestEntries = () => {
  const entries = guestEntries;
  guestAccessCount.textContent = `${guestTotal} matching record(s).`;
  guestAccessPrevious.disabled = guestPage <= 1;
  guestAccessNext.disabled = guestPage >= guestPages;
  guestAccessPage.textContent = guestPages ? `Page ${guestPage} of ${guestPages}` : 'No pages';
  deleteExpiredGuests.disabled = submitting || preparingBulkReview ||
    guestEntriesAsOf === null || !guestSnapshotId || !isSuperAdmin;
  guestSortButtons.forEach((button) => {
    const active = button.dataset.guestSort === sortKey;
    if (active) button.parentElement.setAttribute('aria-sort', sortDirection);
    else button.parentElement.removeAttribute('aria-sort');
    button.querySelector('span').textContent = active ? (sortDirection === 'ascending' ? '▲' : '▼') : '';
  });
  guestAccessList.replaceChildren();
  emptyGuestAccess.hidden = entries.length > 0;
  emptyGuestAccess.textContent = guestAccessSearch.value.trim() || guestAccessStatusFilter.value || guestAccessSharedByFilter.value
    ? 'No matching catalog access records.' : 'No catalog guest access records yet.';
  entries.forEach((entry) => {
    const row = document.createElement('tr');
    const values = [
      ['Customer Email', entry.customerEmail],
      ['Shared By', entry.sharedBy],
      ['Access Duration', entry.duration],
      ['Created', Number.isFinite(entry.createdAt) ? formatExpiration(entry.createdAt) : '—'],
      ['Expiration', formatExpiration(entry.expiresAt)],
      ['Status', entry.status === 'awaiting-response' ? 'Expired · Awaiting Response' :
        entry.status ? `${entry.status[0].toUpperCase()}${entry.status.slice(1)}` : '—']
    ];
    values.forEach(([label, value]) => {
      const cell = document.createElement('td');
      cell.dataset.label = label;
      cell.textContent = value || '—';
      if (label === 'Customer Email' && (entry.customerName || entry.customerCompany)) {
        const detail = document.createElement('small');
        detail.className = 'guest-status-detail';
        detail.textContent = [entry.customerName, entry.customerCompany].filter(Boolean).join(' · ');
        cell.append(detail);
      }
      if (label === 'Status' && entry.status === 'awaiting-response') cell.className = 'guest-status-awaiting';
      if (label === 'Status' && entry.status === 'awaiting-response' && Number.isFinite(entry.awaitingResponseAt)) {
        const detail = document.createElement('small');
        detail.className = 'guest-status-detail';
        detail.textContent = `Marked ${formatExpiration(entry.awaitingResponseAt)}`;
        cell.append(detail);
      }
      if (label === 'Status' && ['expired', 'awaiting-response'].includes(entry.status) &&
          !entry.canBulkDelete && entry.bulkBlockReason) {
        const detail = document.createElement('small');
        detail.className = 'guest-status-detail';
        detail.textContent = `Bulk deletion: ${entry.bulkBlockReason}`;
        cell.append(detail);
      }
      if (label === 'Status' && isSuperAdmin && entry.sellerExpirationNotice) cell.append(renderSellerExpirationNotice(entry.sellerExpirationNotice));
      row.append(cell);
    });

    const resetCell = document.createElement('td');
    resetCell.dataset.label = 'Resets';
    resetCell.textContent = Number.isSafeInteger(entry.resetCount) ? String(entry.resetCount) : '—';
    row.append(resetCell);

    const actions = document.createElement('td');
    actions.dataset.label = 'Actions';
    const menu = document.createElement('details');
    menu.className = 'guest-access-menu';
    const summary = document.createElement('summary');
    summary.className = 'admin-secondary-button';
    summary.textContent = 'Manage Access';
    summary.setAttribute('role', 'button');
    summary.setAttribute('aria-label', `Manage access for ${entry.customerEmail || 'invitation'}`);
    summary.setAttribute('aria-expanded', 'false');
    menu.addEventListener('toggle', () => summary.setAttribute('aria-expanded', String(menu.open)));
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && menu.open) {
        event.preventDefault();
        menu.open = false;
        summary.focus();
      }
    });
    const actionGroup = document.createElement('div');
    actionGroup.className = 'guest-access-menu-items';
    const menuButton = (label, action) => actionButton(label, () => {
      menu.open = false;
      return action(summary);
    });
    if (entry.canExtend) {
      actionGroup.append(menuButton('Extend Access', (trigger) => {
        openGuestDialog({
          payload: { action: 'extend', grantId: entry.id },
          title: 'Extend Access',
          message: 'Active access is extended from its current expiration. Expired access starts again now.',
          customerEmail: entry.customerEmail,
          confirmLabel: 'Extend Access',
          successMessage: 'Catalog access extended.'
        }, trigger);
      }));
    }
    if (entry.canReset) {
      actionGroup.append(menuButton('Reset Customer Access', (trigger) => {
        openGuestDialog({
          payload: { action: 'reset-devices', grantId: entry.id, confirmed: true, operationId: crypto.randomUUID() },
          title: 'Reset Customer Access?',
          message: 'This closes existing browser sessions without revoking access or changing the customer’s permission or expiration. You may also email an access link.',
          customerEmail: entry.customerEmail,
          confirmLabel: 'Reset Only',
          successMessage: 'Customer access reset.'
        }, trigger);
      }));
      actionGroup.append(menuButton('Resend Access Link', (trigger) => {
        openGuestDialog({
          payload: { action: 'resend-access', grantId: entry.id },
          title: 'Resend Access Link?',
          message: 'Send a reusable access link without changing the permission or existing sessions.',
          customerEmail: entry.customerEmail,
          confirmLabel: 'Send Access Link',
          successMessage: 'Access link sent.'
        }, trigger);
      }));
    }
    if (entry.canRevoke) {
      actionGroup.append(menuButton('Revoke access', (trigger) => {
        openGuestDialog({
          payload: { action: 'revoke', grantId: entry.id },
          title: 'Revoke Access?',
          message: 'This immediately revokes catalog access and invalidates existing guest sessions.',
          customerEmail: entry.customerEmail,
          confirmLabel: 'Confirm Revoke',
          successMessage: 'Access revoked.',
          destructive: true
        }, trigger);
      }));
    }
    if (entry.canReissue) {
      actionGroup.append(menuButton('Reissue invitation', (trigger) => {
        openGuestDialog({
          payload: { action: 'reissue', invitationId: entry.invitationId },
          title: 'Reissue Invitation?',
          message: 'This sends a new private invitation and invalidates the previous invitation link.',
          customerEmail: entry.customerEmail,
          originalDuration: entry.duration,
          allowDurationChange: isSuperAdmin || sellerMode,
          confirmLabel: 'Confirm Reissue',
          successMessage: 'A new invitation was sent.'
        }, trigger);
      }));
    }
    if (entry.canMarkAwaiting || entry.canClearAwaiting) {
      const marking = entry.canMarkAwaiting;
      actionGroup.append(menuButton(marking ? 'Mark as Awaiting Response' : 'Clear Awaiting Response', trigger => {
        openGuestDialog({
          payload: { action: marking ? 'mark-awaiting-response' : 'clear-awaiting-response',
            recordType: entry.recordType, id: entry.id },
          title: marking ? 'Mark as Awaiting Response?' : 'Clear Awaiting Response?',
          message: marking
            ? 'The access remains expired. Bulk deletion and expiration reminders are paused for this record.'
            : 'This removes the consultation flag without renewing access.',
          customerEmail: entry.customerEmail,
          confirmLabel: marking ? 'Mark Awaiting Response' : 'Clear Awaiting Response',
          successMessage: marking ? 'Marked as awaiting response.' : 'Awaiting Response cleared.'
        }, trigger);
      }));
    }
    if (entry.canDelete) {
      actionGroup.append(menuButton('Delete Record', (trigger) => {
        openGuestDialog({
          payload: { action: 'delete', recordType: entry.recordType, id: entry.id },
          title: 'Delete Invitation?',
          message: 'This permanently deletes the invitation and immediately revokes access through Prime Line Home. This action cannot be undone. Previously downloaded PDFs and publicly accessible Issuu URLs cannot be recalled.',
          customerEmail: entry.customerEmail,
          confirmLabel: 'Confirm Delete',
          destructive: true
        }, trigger);
      }));
    }
    if (entry.canViewResetHistory || Object.hasOwn(entry, 'resetHistory')) {
      actionGroup.append(menuButton('Reset History', trigger => openResetHistory(entry, trigger)));
    }
    if (isSuperAdmin && entry.customerEmail) {
      actionGroup.append(menuButton('Transfer Customer', trigger => {
        openGuestDialog({
          payload: { action: 'transfer-customer', customerEmail: entry.customerEmail, confirmed: true },
          title: 'Transfer Customer?',
          message: `Current salesperson: ${entry.sharedBy || 'Not recorded'}. All existing catalog records for this email will move to the new salesperson. Customer access, links and expiration will not change.`,
          customerEmail: entry.customerEmail,
          confirmLabel: 'Confirm Transfer',
          successMessage: 'Customer transferred.'
        }, trigger);
      }));
    }
    if (actionGroup.children.length) {
      menu.append(summary, actionGroup);
      actions.append(menu);
    }
    row.append(actions);
    guestAccessList.append(row);
  });
};

const openResetHistory = async (entry, trigger) => {
  const sequence = ++historySequence;
  historyTrigger = trigger;
  resetHistoryCustomer.textContent = entry.customerEmail ? `Customer: ${entry.customerEmail}` : '';
  resetHistoryList.replaceChildren();
  resetHistoryDialog.showModal();
  closeResetHistory.focus();
  let history = entry.resetHistory;
  if (entry.recordType === 'grant' && !Object.hasOwn(entry, 'resetHistory')) {
    const loading = document.createElement('p');
    loading.textContent = 'Loading reset history...';
    resetHistoryList.append(loading);
    try {
      const response = await fetch(guestApiUrl(`history=${encodeURIComponent(entry.id)}`), {
        method: 'GET', credentials: 'same-origin', cache: 'no-store'
      });
      const result = await response.json();
      if (!response.ok || !(result.resetHistory === null || Array.isArray(result.resetHistory))) {
        throw new Error(result.error || 'Reset history could not be loaded.');
      }
      if (!resetHistoryDialog.open || historySequence !== sequence) return;
      history = result.resetHistory;
      resetHistoryList.replaceChildren();
    } catch (error) {
      if (!resetHistoryDialog.open || historySequence !== sequence) return;
      loading.textContent = error.message || 'Reset history could not be loaded.';
      return;
    }
  }
  if (!Array.isArray(history) || history.length === 0) {
    const empty = document.createElement('p');
    empty.textContent = Array.isArray(history) ? 'No resets recorded.' : 'No history available.';
    resetHistoryList.append(empty);
  } else {
    const statuses = {
      not_requested: 'Email Not Requested',
      accepted: 'Accepted by Resend (delivery not confirmed)',
      failed: 'Email Failed',
      pending: 'Email status pending or unknown',
      unknown: 'Email status unknown',
      unrecorded: 'Email status not recorded'
    };
    history.map((event, index) => ({ event, index }))
      .sort((a, b) => (b.event.timestamp || 0) - (a.event.timestamp || 0) || b.index - a.index)
      .forEach(({ event }) => {
        const item = document.createElement('div');
        item.className = 'guest-reset-event';
        const date = document.createElement('strong');
        date.textContent = Number.isFinite(event.timestamp) ? new Date(event.timestamp).toLocaleString() : 'Date unavailable';
        const detail = document.createElement('div');
        const count = Number.isSafeInteger(event.previousDeviceCount) ? event.previousDeviceCount : 'Not recorded';
        const emailTime = Number.isFinite(event.emailStatusAt) ? ` (${new Date(event.emailStatusAt).toLocaleString()})` : '';
        detail.textContent = `Administrator: ${event.administrator || 'Unknown'} · Previous devices: ${count} · ${statuses[event.emailStatus] || statuses.unrecorded}${emailTime}`;
        item.append(date, detail);
        resetHistoryList.append(item);
      });
  }
};

const dismissResetHistory = () => {
  historySequence++;
  resetHistoryDialog.close();
  if (historyTrigger?.isConnected) historyTrigger.focus();
  else guestAccessStatus.focus();
  historyTrigger = null;
};

const loadGuestEntries = async (successMessage = '', refresh = false) => {
  const sequence = ++loadSequence;
  if (refresh) pageCache.clear();
  const params = {
    page: guestPage,
    search: guestAccessSearch.value.trim(),
    status: guestAccessStatusFilter.value,
    sharedBy: guestAccessSharedByFilter.value,
    sort: sortKey,
    direction: sortDirection
  };
  const key = Object.entries(params).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
  reloadGuestAccess.disabled = true;
  setGuestAccessStatus('Loading catalog guest access...');
  try {
    const cached = pageCache.get(key);
    let result = !sellerMode && cached && cached.expiresAt > Date.now() ? cached.result : null;
    if (!result) {
      const response = await fetch(guestApiUrl(`${key}${refresh ? '&refresh=1' : ''}`), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (response.status === 401 || response.status === 403) {
        guestBulkResults.replaceChildren();
        guestBulkResults.hidden = true;
        if (sellerMode && response.status === 401) throw new Error('Your sign-in has expired. Reload this page to sign in again.');
      }
      result = await response.json();
      if (!response.ok || (sellerMode && result.sellerMode !== true) || (supervisorMode && (result.supervisorMode !== true || result.viewedSeller !== viewedSeller)) || !Array.isArray(result.entries) || result.entries.length > 25) {
        throw new Error(result.error || 'Catalog guest access could not be loaded.');
      }
      const cacheForMs = Number.isFinite(result.cacheForMs) ? Math.max(0, Math.min(60_000, result.cacheForMs)) : 60_000;
      if (sequence === loadSequence) pageCache.set(key, { result, expiresAt: Date.now() + cacheForMs });
    }
    if (sequence !== loadSequence) return;
    if (Number.isSafeInteger(result.pages) && result.pages > 0 && guestPage > result.pages) {
      guestPage = result.pages;
      return await loadGuestEntries(successMessage);
    }
    guestEntries = result.entries;
    guestEntriesAsOf = Number.isFinite(result.asOf) ? result.asOf : null;
    guestSnapshotId = typeof result.snapshotId === 'string' ? result.snapshotId : null;
    guestTotal = Number.isSafeInteger(result.total) ? result.total : result.entries.length;
    guestPages = Number.isSafeInteger(result.pages) ? result.pages : Math.ceil(guestTotal / 25);
    bulkEligibleCount = Number.isSafeInteger(result.bulkEligibleCount) ? result.bulkEligibleCount
      : result.entries.filter(entry => entry.canBulkDelete).length;
    bulkReviewCount = Number.isSafeInteger(result.bulkReviewCount) ? result.bulkReviewCount : bulkEligibleCount;
    viewAsSalesperson.hidden = result.isSuperAdmin !== true;
    bulkTransferCustomers.hidden = result.isSuperAdmin !== true;
    bulkSalespeople = Array.isArray(result.salespeople) ? result.salespeople : result.entries.map(entry => entry.sharedBy);
    cleanUpDuplicates.hidden = result.isSuperAdmin !== true;
    recoverCustomerLock.hidden = result.isSuperAdmin !== true;
    isSuperAdmin = result.isSuperAdmin === true;
    if (!isSuperAdmin) {
      guestBulkResults.replaceChildren();
      guestBulkResults.hidden = true;
    }
    refreshSharedByOptions(Array.isArray(result.salespeople) ? result.salespeople : result.entries.map(entry => entry.sharedBy));
    renderGuestEntries();
    setGuestAccessStatus(successMessage);
  } catch (error) {
    if (sequence !== loadSequence) return;
    guestEntries = [];
    guestEntriesAsOf = null;
    guestSnapshotId = null;
    guestTotal = 0;
    guestPages = 0;
    bulkEligibleCount = 0;
    bulkReviewCount = 0;
    viewAsSalesperson.hidden = true;
    bulkTransferCustomers.hidden = true;
    cleanUpDuplicates.hidden = true;
    recoverCustomerLock.hidden = true;
    isSuperAdmin = false;
    renderGuestEntries();
    setGuestAccessStatus(`${successMessage ? `${successMessage} ` : ''}${error.message || 'Catalog guest access could not be loaded.'}`, true);
  } finally {
    if (sequence === loadSequence) reloadGuestAccess.disabled = false;
  }
};

const openGuestDialog = (action, trigger) => {
  if (submitting || deleteGuestDialog.open) return;
  pendingAction = action;
  actionTrigger = trigger;
  deleteGuestTitle.textContent = action.title;
  deleteGuestCustomer.textContent = action.customerEmail ? `Customer: ${action.customerEmail}` : '';
  deleteGuestMessage.textContent = action.message;
  deleteGuestCount.textContent = action.count !== undefined ? `${action.count} eligible record(s). All eligible records are included, regardless of filters.` : '';
  confirmDeleteGuests.textContent = action.confirmLabel;
  confirmDeleteGuests.classList.toggle('is-danger', Boolean(action.destructive));
  sendRecoveryAfterReset.hidden = action.payload.action !== 'reset-devices';
  extendAccessOptions.hidden = action.payload.action !== 'extend';
  reissueDurationOptions.hidden = action.payload.action !== 'reissue' || !action.allowDurationChange;
  const durations = {
    '24 Hours': '24-hours', '7 Days': '7-days', '1 Month': '1-month',
    '3 Months': '3-months', '6 Months': '6-months', Permanent: 'permanent'
  };
  reissueLegacyDuration.hidden = action.originalDuration !== '24 Hours';
  reissueDuration.value = durations[action.originalDuration] || '';
  recoverCustomerLockOptions.hidden = action.payload.action !== 'recover-customer-lock';
  recoverCustomerLockEmail.value = '';
  transferCustomerOptions.hidden = action.payload.action !== 'transfer-customer';
  transferCustomerEmail.value = '';
  viewAsSalespersonOptions.hidden = action.payload.action !== 'view-as-salesperson';
  if (!viewAsSalespersonOptions.hidden) {
    const entries = [...new Set(bulkSalespeople.map(normalizeEmail).filter(email => /^[^\s@]+@primelinedist\.com$/i.test(email)))].sort();
    const prompt = document.createElement('option');
    prompt.value = '';
    prompt.textContent = 'Select salesperson';
    viewAsSalespersonEmail.replaceChildren(prompt);
    for (const email of entries) {
      const option = document.createElement('option');
      option.value = email;
      option.textContent = email;
      viewAsSalespersonEmail.append(option);
    }
    viewAsSalespersonEmail.value = entries.includes(guestAccessSharedByFilter.value) ? guestAccessSharedByFilter.value : '';
  }
  bulkTransferOptions.hidden = action.payload.action !== 'bulk-transfer';
  if (!bulkTransferOptions.hidden) {
    // Free-text source remains available to resume a transfer after the former seller has no records.
    bulkTransferSuggestions.replaceChildren();
    for (const email of [...new Set(bulkSalespeople)].filter(email => typeof email === 'string' && email.endsWith('@primelinedist.com'))) {
      const option = document.createElement('option');
      option.value = email;
      bulkTransferSuggestions.append(option);
    }
    bulkTransferSource.value = guestAccessSharedByFilter.value || '';
    bulkTransferTarget.value = '';
  }
  extendAccessDuration.value = '7-days';
  extendNotifyCustomer.checked = true;
  extendAccessDate.value = '';
  extendAccessDate.hidden = true;
  extendAccessDateLabel.hidden = true;
  guestActionProgress.textContent = '';
  deleteGuestDialog.showModal();
  cancelDeleteGuests.focus();
};

const cancelGuestDialog = () => {
  if (submitting) return;
  pendingAction = null;
  deleteGuestDialog.close();
  if (actionTrigger?.isConnected) actionTrigger.focus();
  else guestAccessStatus.focus();
  actionTrigger = null;
};

const showBulkDetails = (issues) => {
  guestBulkResults.replaceChildren();
  guestBulkResults.hidden = issues.length === 0;
  if (!issues.length) return;
  const heading = document.createElement('p');
  heading.textContent = 'Records requiring review:';
  const list = document.createElement('ul');
  issues.forEach(({ customerEmail, recordType, id, reason }) => {
    const item = document.createElement('li');
    item.textContent = `${customerEmail || 'Email unavailable'} · ${recordType} ${id}: ${reason}`;
    list.append(item);
  });
  guestBulkResults.append(heading, list);
};

const deleteExpiredIndividually = async (payload) => {
  showBulkDetails([]);
  const query = `expiredPreview=1&snapshotId=${encodeURIComponent(payload.snapshotId)}&asOf=${encodeURIComponent(payload.asOf)}`;
  const response = await fetch(guestApiUrl(query), {
    method: 'GET', credentials: 'same-origin', cache: 'no-store'
  });
  const preview = await response.json();
  if (!response.ok || !Array.isArray(preview.candidates) || !Array.isArray(preview.skipped) ||
      [...preview.candidates, ...preview.skipped].some(item => !item ||
        typeof item.id !== 'string' || !['grant', 'invitation'].includes(item.recordType)) ||
      preview.skipped.some(item => typeof item.reason !== 'string')) {
    throw new Error(preview.error || 'Expired records could not be reviewed.');
  }
  const issues = [...preview.skipped];
  let deleted = 0;
  let skipped = preview.skipped.length;
  let failed = 0;
  for (const [index, item] of preview.candidates.entries()) {
    guestActionProgress.textContent = `Processing ${index + 1} of ${preview.candidates.length}... Keep this page open.`;
    try {
      const request = await fetch(guestApiUrl(), {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-expired', asOf: payload.asOf,
          records: [{ recordType: item.recordType, id: item.id }] })
      });
      if (request.status === 401 || request.status === 403) {
        failed++;
        issues.push({ ...item, reason: 'Administrator authorization is unavailable; refresh and sign in again.' });
        for (const remaining of preview.candidates.slice(index + 1)) {
          skipped++;
          issues.push({ ...remaining, reason: 'Not processed because administrator authorization is unavailable.' });
        }
        break;
      }
      const result = await request.json();
      if (request.ok && result.deleted === 1 && result.skipped === 0 && result.failed === 0) {
        deleted++;
      } else {
        const reason = result.details?.[0]?.reason || result.error ||
          'The deletion outcome could not be confirmed. Refresh and check Clean Up Duplicates.';
        if (result.skipped === 1 && result.failed === 0) skipped++;
        else failed++;
        issues.push({ ...item, reason });
      }
    } catch (error) {
      failed++;
      issues.push({ ...item, reason: 'The deletion outcome could not be confirmed. Refresh and check Clean Up Duplicates before retrying.' });
    }
  }
  showBulkDetails(issues);
  return { deleted, skipped, failed };
};

const bulkTransferRequest = async (payload) => {
  const response = await fetch(guestApiUrl(), { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Transfer could not be completed.');
  return result;
};

const confirmBulkTransferAction = async (action) => {
  if (submitting) return;
  const source = normalizeEmail(bulkTransferSource.value), target = normalizeEmail(bulkTransferTarget.value);
  if (!/^[^\s@]+@primelinedist\.com$/i.test(source) || !/^[^\s@]+@primelinedist\.com$/i.test(target) || source === target || source.length > 254 || target.length > 254) {
    guestActionProgress.textContent = 'Enter two different Prime Line salesperson emails.';
    return;
  }
  submitting = true;
  bulkTransferSource.disabled = true;
  bulkTransferTarget.disabled = true;
  confirmDeleteGuests.disabled = true;
  cancelDeleteGuests.disabled = true;
  guestActionProgress.textContent = 'Processing...';
  deleteGuestDialog.setAttribute('aria-busy', 'true');
  try {
    if (!action.plan || action.plan.source !== source || action.plan.target !== target) {
      const response = await fetch(guestApiUrl(`bulkTransferPreview=1&source=${encodeURIComponent(source)}&target=${encodeURIComponent(target)}`),
        { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
      const plan = await response.json();
      if (!response.ok) throw new Error(plan.error || 'Transfer preview failed.');
      const total = plan.resume?.total ?? plan.total;
      if (!Number.isInteger(total)) throw new Error('Transfer preview failed.');
      action.plan = { ...plan, source, target };
      showBulkDetails(plan.resume?.issues?.map(issue => ({ ...issue, recordType: 'customer', id: '' })) ||
        (plan.skipped || []).map(customerEmail => ({ customerEmail, recordType: 'customer', id: '', reason: 'Multiple owners or customer email matches the destination.' })));
      deleteGuestCount.textContent = plan.resume
        ? `Resume transfer: ${plan.resume.processed} of ${total} customers processed.`
        : `${total} customer(s) to transfer. ${plan.skipped?.length || 0} require individual review.`;
      confirmDeleteGuests.textContent = plan.resume ? 'Resume Transfer' : 'Confirm Transfer';
      guestActionProgress.textContent = total ? 'Review and confirm. Keep this page open until the summary is sent.' : 'No customers eligible for transfer.';
      if (!total) action.plan = null;
      return;
    }
    const plan = action.plan;
    let result = await bulkTransferRequest({ action: 'bulk-transfer-start', source, target, confirmed: true,
      fingerprint: plan.fingerprint, resumeId: plan.resume?.id });
    if (!result.id || !Number.isInteger(result.total)) throw new Error('Transfer could not be confirmed.');
    bulkTransferSource.disabled = true;
    bulkTransferTarget.disabled = true;
    while (result.processed < result.total) {
      guestActionProgress.textContent = `Processing customer ${result.processed + 1} of ${result.total}...`;
      const previous = result.processed;
      result = await bulkTransferRequest({ action: 'bulk-transfer-step', source, target, id: result.id });
      if (result.processed !== previous + 1) throw new Error('Transfer progress could not be confirmed.');
    }
    guestActionProgress.textContent = 'Sending transfer summary...';
    if (!result.done) result = await bulkTransferRequest({ action: 'bulk-transfer-step', source, target, id: result.id });
    if (!result.done) throw new Error('Customers processed, but one or more summary emails could not be sent. Review the same pair to retry the summary.');
    deleteGuestDialog.close();
    pendingAction = null;
    guestPage = 1;
    showBulkDetails((result.issues || []).map(issue => ({ ...issue, recordType: 'customer', id: '', reason: issue.reason })));
    await loadGuestEntries(`${result.transferred} customer(s) transferred. ${result.issues?.length || 0} require review. Summary emails accepted by Resend.`, true);
  } catch (error) {
    action.plan = null;
    confirmDeleteGuests.textContent = 'Review / Resume';
    guestActionProgress.textContent = `${error.message} Review the same salesperson pair to resume; completed customer transfers are retained.`;
    await loadGuestEntries('', true);
  } finally {
    submitting = false;
    confirmDeleteGuests.disabled = false;
    cancelDeleteGuests.disabled = false;
    bulkTransferSource.disabled = false;
    bulkTransferTarget.disabled = false;
    deleteGuestDialog.removeAttribute('aria-busy');
  }
};

const confirmGuestAction = async (sendLink = false) => {
  if (submitting || !pendingAction) return;
  const action = pendingAction;
  if (action.payload.action === 'view-as-salesperson') {
    const email = normalizeEmail(viewAsSalespersonEmail.value);
    if (!isSuperAdmin || !/^[^\s@]+@primelinedist\.com$/i.test(email) || !bulkSalespeople.some(value => normalizeEmail(value) === email)) {
      guestActionProgress.textContent = 'Select a Prime Line salesperson.';
      return;
    }
    window.location.href = '/admin/?view=as-salesperson&seller=' + encodeURIComponent(email);
    return;
  }
  if (action.payload.action === 'bulk-transfer') return confirmBulkTransferAction(action);
  if (action.payload.action === 'reset-devices') action.payload.sendLink = sendLink;
  if (action.payload.action === 'extend') {
    action.payload.duration = extendAccessDuration.value;
    action.payload.notifyCustomer = extendNotifyCustomer.checked;
    if (action.payload.duration === 'custom') {
      if (!extendAccessDate.value) {
        guestActionProgress.textContent = 'Enter an expiration date.';
        extendAccessDate.focus();
        return;
      }
      action.payload.date = extendAccessDate.value;
    }
  }
  if (action.payload.action === 'recover-customer-lock') {
    const email = normalizeEmail(recoverCustomerLockEmail.value);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      guestActionProgress.textContent = 'Enter a valid customer email.';
      recoverCustomerLockEmail.focus();
      return;
    }
    action.payload.customerEmail = email;
  }
  if (action.payload.action === 'transfer-customer') {
    const email = normalizeEmail(transferCustomerEmail.value);
    if (!/^[^\s@]+@primelinedist\.com$/i.test(email) || email.length > 254 || email === normalizeEmail(action.customerEmail)) {
      guestActionProgress.textContent = 'Enter a valid Prime Line salesperson email.';
      transferCustomerEmail.focus();
      return;
    }
    action.payload.newSellerEmail = email;
  }
  if (action.payload.action === 'reissue' && action.allowDurationChange) {
    if (!reissueDuration.value) {
      guestActionProgress.textContent = 'Select an access duration.';
      reissueDuration.focus();
      return;
    }
    action.payload.duration = reissueDuration.value;
  }
  const isDeletion = action.payload.action === 'delete' || action.payload.action === 'delete-expired';
  const isBulkDeletion = action.payload.action === 'delete-expired';
  submitting = true;
  confirmDeleteGuests.disabled = true;
  sendRecoveryAfterReset.disabled = true;
  cancelDeleteGuests.disabled = true;
  deleteExpiredGuests.disabled = true;
  guestActionProgress.textContent = 'Processing...';
  deleteGuestDialog.setAttribute('aria-busy', 'true');
  deleteGuestDialog.focus();
  let responseReceived = false;
  try {
    if (isBulkDeletion) {
      const result = await deleteExpiredIndividually(action.payload);
      deleteGuestDialog.close();
      pendingAction = null;
      guestPage = 1;
      await loadGuestEntries(`${result.deleted} deleted, ${result.skipped} skipped, ${result.failed} failed.`, true);
      if (result.failed) guestAccessStatus.classList.toggle('is-error', true);
      return;
    }
    const response = await fetch(guestApiUrl(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action.payload)
    });
    const result = await response.json();
    responseReceived = true;
    if (!response.ok || (isDeletion && !Number.isInteger(result.deleted))) {
      const count = Number.isInteger(result.deleted) ? `${result.deleted} record(s) deleted. ` : '';
      throw new Error(`${count}${result.error || (isDeletion ? 'Records could not be deleted.' : 'Catalog access could not be updated.')}`);
    }
    deleteGuestDialog.close();
    pendingAction = null;
    let message = isDeletion ? `${result.deleted} record(s) deleted.` : action.successMessage;
    let emailError = false;
    if (action.payload.action === 'mark-awaiting-response' && !Number.isFinite(result.awaitingResponseAt)) {
      throw new Error('Consultation status could not be confirmed. Refresh before retrying.');
    }
    if (action.payload.action === 'clear-awaiting-response' && result.awaitingResponseAt !== null) {
      throw new Error('Consultation status could not be confirmed. Refresh before retrying.');
    }
    if (action.payload.action === 'reissue') {
      if (result.invited !== true) throw new Error('Invitation status could not be confirmed. Refresh before retrying.');
      if (result.cleanupFailed) {
        message = sellerMode ? 'A new invitation was sent, but previous invitation cleanup was incomplete. Contact Super Admin.' : 'A new invitation was sent, but previous invitation cleanup was incomplete. Review the records or Clean Up Duplicates.';
        emailError = true;
      }
    }
    if (action.payload.action === 'transfer-customer') {
      if (result.transferred !== true || !Number.isInteger(result.changed)) throw new Error('Transfer outcome could not be confirmed. Refresh before retrying.');
      message = result.changed ? 'Customer transferred. Existing access is unchanged.' : 'Customer is already assigned to this salesperson.';
      if (result.copyStatus === 'failed') {
        message += ' One or more internal notifications could not be sent.';
        emailError = true;
      }
    }
    if (action.payload.action === 'recover-customer-lock') {
      if (typeof result.recovered !== 'boolean') throw new Error('Lock recovery status could not be confirmed.');
      message = result.recovered ? 'Interrupted customer lock recovered.' : 'No interrupted customer lock was found.';
    }
    if (action.payload.action === 'reset-devices') {
      if (result.devicesReset !== true) throw new Error('Reset status could not be confirmed. Refresh the history before retrying.');
      if (result.emailStatus === 'accepted') message = 'Customer access reset. Access email accepted by Resend; delivery is not confirmed.';
      else if (result.emailStatus === 'failed') {
        message = 'Customer access reset, but the access email was not sent.';
        emailError = true;
      } else if (result.emailStatus !== 'not_requested') {
        message = sellerMode ? 'Customer access reset. Email acceptance is pending or unknown; contact Super Admin before retrying.' : 'Customer access reset. Email acceptance is pending or unknown; check the reset history before retrying.';
        emailError = true;
      }
    }
    if (sellerMode && result.copyStatus && result.copyStatus !== 'accepted' && !(action.payload.action === 'resend-access' || (action.payload.action === 'extend' && action.payload.notifyCustomer))) {
      message += ' One or more internal notifications could not be sent; contact Super Admin.';
      emailError = true;
    }
    if (action.payload.action === 'extend' || action.payload.action === 'resend-access') {
      const extended = action.payload.action === 'extend';
      if (extended && result.extended !== true) throw new Error('Extension status could not be confirmed. Refresh before retrying.');
      if (!extended || action.payload.notifyCustomer) {
        const prefix = extended ? 'Catalog access extended.' : 'Access link request completed.';
        if (result.emailStatus === 'accepted') {
          message = `${prefix} Customer email accepted by Resend; delivery is not confirmed.`;
        } else {
          message = `${prefix} Customer email ${result.emailStatus === 'failed' ? 'was not sent' : 'status is unknown'}.`;
          emailError = true;
        }
        if (result.copyStatus !== 'accepted') {
          message += ` ${result.copyStatus === 'failed' ? 'One or more administrative copies could not be sent' : 'Administrative copy status is unknown'}.`;
          emailError = true;
        }
      }
    }
    if (action.payload.action === 'resend-access') {
      setGuestAccessStatus(message, emailError);
    } else {
      guestPage = 1;
      await loadGuestEntries(message, true);
      if (emailError) guestAccessStatus.classList.toggle('is-error', true);
    }
  } catch (error) {
    deleteGuestDialog.close();
    pendingAction = null;
    if (isDeletion || action.payload.action === 'transfer-customer') await loadGuestEntries('', true);
    if (action.payload.action === 'reset-devices') {
      setGuestAccessStatus(`Reset outcome could not be confirmed. Refresh the history before retrying.${error.message ? ` ${error.message}` : ''}`, true);
    } else if (action.payload.action === 'extend' && !responseReceived) {
      setGuestAccessStatus('Extension outcome could not be confirmed. Refresh before retrying.', true);
    } else {
      setGuestAccessStatus(error.message || (isDeletion ? 'Records could not be deleted.' : 'Catalog access could not be updated.'), true);
    }
  } finally {
    submitting = false;
    actionTrigger = null;
    guestActionProgress.textContent = '';
    deleteGuestDialog.removeAttribute('aria-busy');
    confirmDeleteGuests.disabled = false;
    sendRecoveryAfterReset.disabled = false;
    cancelDeleteGuests.disabled = false;
    renderGuestEntries();
    guestAccessStatus.focus();
  }
};

const getDuplicateCleanupPreview = async () => {
  const response = await fetch(guestApiUrl('cleanupPreview=1'), {
    method: 'GET', credentials: 'same-origin', cache: 'no-store'
  });
  const result = await response.json();
  if (!response.ok || !Array.isArray(result.candidates) || !Array.isArray(result.pendingCleanup) ||
      typeof result.previewId !== 'string') {
    throw new Error(result.error || 'Cleanup preview could not be loaded.');
  }
  return result;
};

const openDuplicateCleanup = async () => {
  if (cleanupSubmitting || duplicateCleanupDialog.open) return;
  const sequence = ++cleanupSequence;
  cleanupPlan = null;
  duplicateCleanupSummary.textContent = 'Loading cleanup preview...';
  duplicateCleanupPreview.replaceChildren();
  duplicateCleanupProgress.textContent = '';
  cancelDuplicateCleanup.textContent = 'Cancel';
  confirmDuplicateCleanup.disabled = true;
  duplicateCleanupDialog.showModal();
  cancelDuplicateCleanup.focus();
  try {
    const plan = await getDuplicateCleanupPreview();
    if (!duplicateCleanupDialog.open || sequence !== cleanupSequence) return;
    cleanupPlan = plan;
    duplicateCleanupSummary.textContent = `${plan.customerCount} customer(s), ${plan.recordCount} obsolete record(s), and ${plan.pendingCleanup.length} incomplete cleanup marker(s). ${plan.anonymizedRevocations} anonymous revocation marker(s) require manual review. Active access and valid pending links are preserved.`;
    plan.candidates.forEach((candidate) => {
      const item = document.createElement('div');
      item.className = 'guest-cleanup-item';
      item.textContent = `${candidate.email} · ${candidate.recordType} · expired ${formatExpiration(candidate.expiresAt)} · ${candidate.id}`;
      duplicateCleanupPreview.append(item);
    });
    plan.pendingCleanup.forEach((candidate) => {
      const item = document.createElement('div');
      item.className = 'guest-cleanup-item';
      item.textContent = `Incomplete cleanup: ${candidate.recordType} · ${candidate.id}`;
      duplicateCleanupPreview.append(item);
    });
    confirmDuplicateCleanup.disabled = !plan.candidates.length && !plan.pendingCleanup.length;
  } catch (error) {
    if (duplicateCleanupDialog.open && sequence === cleanupSequence) {
      duplicateCleanupSummary.textContent = error.message || 'Cleanup preview could not be loaded.';
    }
  }
};

const closeDuplicateCleanup = () => {
  if (cleanupSubmitting) return;
  cleanupSequence++;
  cleanupPlan = null;
  duplicateCleanupDialog.close();
  cleanUpDuplicates.focus();
};

const confirmDuplicateCleanupAction = async () => {
  if (cleanupSubmitting || !cleanupPlan) return;
  const plan = cleanupPlan;
  cleanupSubmitting = true;
  confirmDuplicateCleanup.disabled = true;
  cancelDuplicateCleanup.disabled = true;
  duplicateCleanupDialog.setAttribute('aria-busy', 'true');
  let deleted = 0;
  let retried = 0;
  const post = async payload => {
    const response = await fetch(guestApiUrl(), {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) {
      if (Number.isInteger(result.deleted)) deleted += result.deleted;
      throw new Error(result.error || 'Cleanup could not be completed.');
    }
    return result;
  };
  try {
    for (const marker of plan.pendingCleanup) {
      duplicateCleanupProgress.textContent = 'Retrying incomplete cleanup...';
      const result = await post({ action: 'retry-cleanup', ...marker });
      if (result.retried === true) retried++;
      else if (result.retried !== false) throw new Error('Cleanup retry status could not be confirmed.');
    }
    const customers = [...new Set(plan.candidates.map(candidate => candidate.email))];
    const processed = new Set();
    for (const email of customers) {
      duplicateCleanupProgress.textContent = `Cleaning ${email}...`;
      const current = await getDuplicateCleanupPreview();
      const remaining = plan.candidates.filter(candidate => !processed.has(candidate.email));
      if (JSON.stringify(current.candidates) !== JSON.stringify(remaining)) {
        throw new Error('Records changed. Review a new preview before continuing.');
      }
      const result = await post({ action: 'cleanup-duplicates', previewId: current.previewId, customerEmail: email });
      if (!Number.isInteger(result.deleted)) throw new Error('Cleanup result could not be confirmed.');
      deleted += result.deleted;
      processed.add(email);
    }
    cleanupSubmitting = false;
    closeDuplicateCleanup();
    guestPage = 1;
    await loadGuestEntries(`${deleted} obsolete record(s) deleted; ${retried} incomplete cleanup(s) retried.`, true);
  } catch (error) {
    cleanupPlan = null;
    duplicateCleanupProgress.textContent = `At least ${deleted} record(s) deleted; ${retried} cleanup(s) confirmed. The last outcome may be unknown. ${error.message || 'Cleanup was incomplete.'} Close and review a new preview before retrying.`;
    cancelDuplicateCleanup.textContent = 'Close';
    await loadGuestEntries('', true);
  } finally {
    cleanupSubmitting = false;
    cancelDuplicateCleanup.disabled = false;
    duplicateCleanupDialog.removeAttribute('aria-busy');
  }
};

export const initializeCatalogGuestAdmin = async () => {
  if (!initialized) {
    viewAsSalesperson.addEventListener('click', () => {
      if (!isSuperAdmin) return;
      openGuestDialog({
        payload: { action: 'view-as-salesperson' },
        title: 'View as Salesperson',
        message: 'Open the selected salesperson’s customer panel using your Super Admin session. All actions are recorded under your identity.',
        confirmLabel: 'Open Salesperson Panel'
      }, viewAsSalesperson);
    });
    bulkTransferCustomers.addEventListener('click', () => {
      if (!isSuperAdmin) return;
      openGuestDialog({
        payload: { action: 'bulk-transfer' },
        title: 'Bulk Transfer Customers',
        message: 'Transfer all customers from one salesperson to another. Access, expiration dates and existing links remain unchanged. A summary is sent to both salespeople and Super Admin.',
        confirmLabel: 'Review Transfer'
      }, bulkTransferCustomers);
    });
    cleanUpDuplicates.addEventListener('click', openDuplicateCleanup);
    recoverCustomerLock.addEventListener('click', () => openGuestDialog({
      payload: { action: 'recover-customer-lock', confirmed: true },
      title: 'Recover Customer Lock?',
      message: 'Recover a lock left by an interrupted request. Only verifiably bounded Netlify function locks older than 10 minutes can be recovered. Older unverified locks require support.',
      confirmLabel: 'Recover Lock',
      successMessage: 'Customer lock checked.'
    }, recoverCustomerLock));
    cancelDuplicateCleanup.addEventListener('click', closeDuplicateCleanup);
    confirmDuplicateCleanup.addEventListener('click', confirmDuplicateCleanupAction);
    duplicateCleanupDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeDuplicateCleanup();
    });
    deleteExpiredGuests.addEventListener('click', async () => {
      if (submitting || preparingBulkReview || !isSuperAdmin) return;
      preparingBulkReview = true;
      deleteExpiredGuests.disabled = true;
      try {
        await loadGuestEntries('', true);
        if (guestEntriesAsOf === null || !guestSnapshotId) return;
        if (!bulkReviewCount) {
          setGuestAccessStatus('No expired records remain to review.');
          return;
        }
        openGuestDialog({
          payload: { action: 'delete-expired', asOf: guestEntriesAsOf, all: true, snapshotId: guestSnapshotId },
          title: 'Delete Records?',
          message: 'Delete eligible expired records one at a time. Keep this page open until processing finishes. This action cannot be undone.',
          count: bulkEligibleCount,
          confirmLabel: 'Confirm Delete',
          destructive: true
        }, deleteExpiredGuests);
      } finally {
        preparingBulkReview = false;
        renderGuestEntries();
      }
    });
    cancelDeleteGuests.addEventListener('click', cancelGuestDialog);
    closeResetHistory.addEventListener('click', dismissResetHistory);
    resetHistoryDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      dismissResetHistory();
    });
    resetHistoryDialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      dismissResetHistory();
    });
    deleteGuestDialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cancelGuestDialog();
    });
    deleteGuestDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      cancelGuestDialog();
    });
    confirmDeleteGuests.addEventListener('click', () => confirmGuestAction(false));
    sendRecoveryAfterReset.addEventListener('click', () => confirmGuestAction(true));
    extendAccessDuration.addEventListener('change', () => {
      const custom = extendAccessDuration.value === 'custom';
      extendAccessDate.hidden = !custom;
      extendAccessDateLabel.hidden = !custom;
    });
    reloadGuestAccess.addEventListener('click', () => loadGuestEntries('', true));
    guestAccessSearch.addEventListener('input', () => { guestPage = 1; return loadGuestEntries(); });
    guestAccessStatusFilter.addEventListener('change', () => { guestPage = 1; return loadGuestEntries(); });
    guestAccessSharedByFilter.addEventListener('change', () => { guestPage = 1; return loadGuestEntries(); });
    guestAccessPrevious.addEventListener('click', () => { if (guestPage > 1) { guestPage--; return loadGuestEntries(); } });
    guestAccessNext.addEventListener('click', () => { if (guestPage < guestPages) { guestPage++; return loadGuestEntries(); } });
    clearGuestAccessFilters.addEventListener('click', () => {
      guestAccessSearch.value = '';
      guestAccessStatusFilter.value = '';
      guestAccessSharedByFilter.value = '';
      guestPage = 1;
      return loadGuestEntries();
    });
    guestSortButtons.forEach((button) => button.addEventListener('click', () => {
      const key = button.dataset.guestSort;
      sortDirection = sortKey === key && sortDirection === 'ascending' ? 'descending' : 'ascending';
      sortKey = key;
      guestPage = 1;
      return loadGuestEntries();
    }));
    initialized = true;
  }
  pageCache.clear();
  guestPage = 1;
  await loadGuestEntries();
};

