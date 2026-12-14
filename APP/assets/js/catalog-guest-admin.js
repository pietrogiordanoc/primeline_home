const guestAccessList = document.querySelector('#guestAccessList');
const guestAccessStatus = document.querySelector('#guestAccessStatus');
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
const guestActionProgress = document.querySelector('#guestActionProgress');
const cancelDeleteGuests = document.querySelector('#cancelDeleteGuests');
const confirmDeleteGuests = document.querySelector('#confirmDeleteGuests');
const sendRecoveryAfterReset = document.querySelector('#sendRecoveryAfterReset');
const resetHistoryDialog = document.querySelector('#resetHistoryDialog');
const resetHistoryCustomer = document.querySelector('#resetHistoryCustomer');
const resetHistoryList = document.querySelector('#resetHistoryList');
const closeResetHistory = document.querySelector('#closeResetHistory');
const guestSortButtons = document.querySelectorAll('[data-guest-sort]');
let guestEntries = [];
let guestEntriesAsOf = null;
let guestSnapshotId = null;
let guestTotal = 0;
let guestPage = 1;
let guestPages = 0;
let bulkEligibleCount = 0;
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

const renderGuestEntries = () => {
  const entries = guestEntries;
  guestAccessCount.textContent = `${guestTotal} matching record(s).`;
  guestAccessPrevious.disabled = guestPage <= 1;
  guestAccessNext.disabled = guestPage >= guestPages;
  guestAccessPage.textContent = guestPages ? `Page ${guestPage} of ${guestPages}` : 'No pages';
  deleteExpiredGuests.disabled = submitting || guestEntriesAsOf === null || !guestSnapshotId || bulkEligibleCount === 0;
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
      ['Status', entry.status ? `${entry.status[0].toUpperCase()}${entry.status.slice(1)}` : '—']
    ];
    values.forEach(([label, value]) => {
      const cell = document.createElement('td');
      cell.dataset.label = label;
      cell.textContent = value || '—';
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
          message: 'Send a one-use access link without changing the permission or existing sessions.',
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
          confirmLabel: 'Confirm Reissue',
          successMessage: 'A new invitation was sent.'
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
      const response = await fetch(`/api/admin/catalog-guests?history=${encodeURIComponent(entry.id)}`, {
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
    let result = cached && cached.expiresAt > Date.now() ? cached.result : null;
    if (!result) {
      const response = await fetch(`/api/admin/catalog-guests?${key}${refresh ? '&refresh=1' : ''}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store'
      });
      result = await response.json();
      if (!response.ok || !Array.isArray(result.entries) || result.entries.length > 25) {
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
  deleteGuestCount.textContent = action.count ? `${action.count} eligible record(s). All eligible records are included, regardless of filters.` : '';
  confirmDeleteGuests.textContent = action.confirmLabel;
  confirmDeleteGuests.classList.toggle('is-danger', Boolean(action.destructive));
  sendRecoveryAfterReset.hidden = action.payload.action !== 'reset-devices';
  extendAccessOptions.hidden = action.payload.action !== 'extend';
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

const confirmGuestAction = async (sendLink = false) => {
  if (submitting || !pendingAction) return;
  const action = pendingAction;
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
  const isDeletion = action.payload.action === 'delete' || action.payload.action === 'delete-expired';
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
    const response = await fetch('/api/admin/catalog-guests', {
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
    if (action.payload.action === 'reset-devices') {
      if (result.devicesReset !== true) throw new Error('Reset status could not be confirmed. Refresh the history before retrying.');
      if (result.emailStatus === 'accepted') message = 'Customer access reset. Access email accepted by Resend; delivery is not confirmed.';
      else if (result.emailStatus === 'failed') {
        message = 'Customer access reset, but the access email was not sent.';
        emailError = true;
      } else if (result.emailStatus !== 'not_requested') {
        message = 'Customer access reset. Email acceptance is pending or unknown; check the reset history before retrying.';
        emailError = true;
      }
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
      if (emailError) setGuestAccessStatus(message, true);
    }
  } catch (error) {
    deleteGuestDialog.close();
    pendingAction = null;
    if (isDeletion) await loadGuestEntries('', true);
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

export const initializeCatalogGuestAdmin = async () => {
  if (!initialized) {
    deleteExpiredGuests.addEventListener('click', () => {
      if (bulkEligibleCount && guestEntriesAsOf !== null && guestSnapshotId) {
        openGuestDialog({
          payload: { action: 'delete-expired', asOf: guestEntriesAsOf, all: true, snapshotId: guestSnapshotId },
          title: 'Delete Records?',
          message: 'Are you sure you want to permanently delete these records? This action cannot be undone.',
          count: bulkEligibleCount,
          confirmLabel: 'Confirm Delete',
          destructive: true
        }, deleteExpiredGuests);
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
