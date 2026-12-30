const ISSUU_URL = 'https://e.issuu.com/embed.html?d=florida_spring_2021_compressed&hideIssuuLogo=true&hideShareButton=true&u=primelinedist';
const accessStatus = document.querySelector('#catalogAccessStatus');
const accessRetry = document.querySelector('#catalogAccessRetry');
const viewer = document.querySelector('#catalogViewer');
const viewerStatus = document.querySelector('#catalogViewerStatus');
const viewerError = document.querySelector('#catalogViewerError');
const viewerRetry = document.querySelector('#catalogViewerRetry');
const frame = document.querySelector('#catalogFrame');
const openWeeklySpecials = document.querySelector('#openWeeklySpecials');
const catalogSpecials = document.querySelector('#catalogSpecials');
const backToMagazine = document.querySelector('#backToMagazine');
const catalogSpecialsLoading = document.querySelector('#catalogSpecialsLoading');
const catalogSpecialsError = document.querySelector('#catalogSpecialsError');
const catalogSpecialsErrorMessage = document.querySelector('#catalogSpecialsErrorMessage');
const catalogSpecialsEmpty = document.querySelector('#catalogSpecialsEmpty');
const catalogSpecialsImages = document.querySelector('#catalogSpecialsImages');
const retryWeeklySpecials = document.querySelector('#retryWeeklySpecials');
const specialsDownloadBar = document.querySelector('#specialsDownloadBar');
const downloadWeeklySpecials = document.querySelector('#downloadWeeklySpecials');
const specialsDownloadStatus = document.querySelector('#specialsDownloadStatus');
const catalogMode = document.querySelector('#catalogMode');
const staffDownloadButton = document.querySelector('#staffDownloadButton');
const shareCatalogButton = document.querySelector('#shareCatalogButton');
const staffCustomersButton = document.querySelector('#staffCustomersButton');
const shareCatalogDialog = document.querySelector('#shareCatalogDialog');
const shareCatalogForm = document.querySelector('#shareCatalogForm');
const shareCatalogFields = document.querySelector('#shareCatalogFields');
const shareCatalogSuccess = document.querySelector('#shareCatalogSuccess');
const shareCatalogSuccessMessage = document.querySelector('#shareCatalogSuccessMessage');
const shareCatalogStatus = document.querySelector('#shareCatalogStatus');
const shareCatalogEyebrow = shareCatalogForm.querySelector('.catalog-eyebrow');
const shareCatalogTitle = document.querySelector('#shareCatalogTitle');
const cancelShareCatalog = document.querySelector('#cancelShareCatalog');
const doneShareCatalog = document.querySelector('#doneShareCatalog');
const staffFullName = document.querySelector('#staffFullName');
const staffCorporateEmail = document.querySelector('#staffCorporateEmail');
const catalogView = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
const supervisorMode = catalogView?.get('view') === 'as-salesperson';
const sellerCatalogMode = catalogView?.get('view') === 'my-customers';
const staffShareEndpoint = '/api/catalog/staff/share' + (sellerCatalogMode ? '?scope=mine' : '');
const viewedSeller = (catalogView?.get('seller') || '').trim().toLowerCase();
const supervisorCustomersUrl = '/admin/?view=as-salesperson&seller=' + encodeURIComponent(viewedSeller);
let supervisionAuthorized = false;
let loadTimeout;
let specialsLoadId = 0;
let specialsPageUrls = [];
let specialsDownloadController;

const resetSpecialsDownload = () => {
  specialsDownloadController?.abort();
  specialsDownloadController = undefined;
  specialsPageUrls = [];
  if (!specialsDownloadBar) return;
  specialsDownloadBar.hidden = true;
  downloadWeeklySpecials.disabled = false;
  downloadWeeklySpecials.querySelector('span').textContent = 'DOWNLOAD SPECIALS — PDF';
  specialsDownloadStatus.hidden = true;
  specialsDownloadStatus.textContent = '';
};

downloadWeeklySpecials?.addEventListener('click', async () => {
  if (!specialsPageUrls.length || specialsDownloadController) return;
  const controller = new AbortController();
  specialsDownloadController = controller;
  downloadWeeklySpecials.disabled = true;
  downloadWeeklySpecials.querySelector('span').textContent = 'PREPARING PDF…';
  specialsDownloadStatus.hidden = true;
  try {
    const { fetchSpecialsPdf, saveSpecialsPdf } = await import('./specials-pdf.js');
    const pdf = await fetchSpecialsPdf(specialsPageUrls.slice(), controller.signal);
    if (!controller.signal.aborted) saveSpecialsPdf(pdf);
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error('Specials PDF could not be downloaded.', error);
      specialsDownloadStatus.textContent = 'Unable to download Specials. Please try again.';
      specialsDownloadStatus.hidden = false;
    }
  } finally {
    if (specialsDownloadController === controller) {
      specialsDownloadController = undefined;
      downloadWeeklySpecials.disabled = false;
      downloadWeeklySpecials.querySelector('span').textContent = 'DOWNLOAD SPECIALS — PDF';
    }
  }
});

const setAccessStatus = (message, isError = false) => {
  accessStatus.textContent = message;
  accessStatus.classList.toggle('is-error', isError);
  accessStatus.hidden = !message;
};

const showViewerError = () => {
  clearTimeout(loadTimeout);
  viewerStatus.hidden = true;
  viewerError.hidden = false;
};

const loadViewer = () => {
  viewer.hidden = false;
  openWeeklySpecials.hidden = false;
  viewerError.hidden = true;
  viewerStatus.hidden = false;
  frame.src = ISSUU_URL;
  clearTimeout(loadTimeout);
  loadTimeout = setTimeout(showViewerError, 20000);
};

frame.addEventListener('load', () => {
  clearTimeout(loadTimeout);
  viewerStatus.hidden = true;
});
frame.addEventListener('error', showViewerError);

const loadWeeklySpecials = async () => {
  const loadId = ++specialsLoadId;
  resetSpecialsDownload();
  catalogSpecialsLoading.hidden = false;
  catalogSpecialsError.hidden = true;
  catalogSpecialsEmpty.hidden = true;
  catalogSpecialsImages.hidden = true;
  catalogSpecialsImages.replaceChildren();

  try {
    const { fetchWeeklySpecialFiles, getWeeklySpecialUrl } = await import('./weekly-specials.js');
    const files = await fetchWeeklySpecialFiles();
    if (loadId !== specialsLoadId) return;

    if (files.length === 0) {
      catalogSpecialsEmpty.hidden = false;
      return;
    }

    specialsPageUrls = files.map(file => getWeeklySpecialUrl(file.name));
    files.forEach((file, index) => {
      const image = document.createElement('img');
      image.src = specialsPageUrls[index];
      image.alt = `Weekly special ${Number(file.name.match(/\d+/)[0])}`;
      image.loading = index < 2 ? 'eager' : 'lazy';
      image.decoding = 'async';
      if (index < 2) image.fetchPriority = 'high';
      catalogSpecialsImages.append(image);
    });
    catalogSpecialsImages.hidden = false;
    if (specialsDownloadBar) specialsDownloadBar.hidden = false;
  } catch (error) {
    if (loadId !== specialsLoadId) return;
    console.error('Weekly specials could not be loaded.', error);
    catalogSpecialsErrorMessage.textContent = 'Weekly specials could not be loaded. Please try again.';
    catalogSpecialsError.hidden = false;
  } finally {
    if (loadId === specialsLoadId) catalogSpecialsLoading.hidden = true;
  }
};

openWeeklySpecials.addEventListener('click', () => {
  viewer.hidden = true;
  openWeeklySpecials.hidden = true;
  catalogSpecials.hidden = false;
  backToMagazine.hidden = false;
  window.scrollTo(0, 0);
  loadWeeklySpecials();
});

const returnToMagazine = () => {
  ++specialsLoadId;
  resetSpecialsDownload();
  catalogSpecials.hidden = true;
  backToMagazine.hidden = true;
  viewer.hidden = false;
  openWeeklySpecials.hidden = false;
  window.scrollTo(0, 0);
  openWeeklySpecials.focus();
};

backToMagazine.addEventListener('click', returnToMagazine);
retryWeeklySpecials.addEventListener('click', loadWeeklySpecials);

const validateSupervisorSession = async () => {
  supervisionAuthorized = false;
  shareCatalogButton.hidden = true;
  staffDownloadButton.hidden = true;
  staffCustomersButton.hidden = true;
  catalogMode.hidden = true;
  viewer.hidden = true;
  document.querySelector('#catalogSupervisionBanner').hidden = true;
  accessRetry.hidden = true;
  setAccessStatus('Verifying your Super Admin access...');
  try {
    const response = await fetch('/api/admin/session', {
      method: 'GET', credentials: 'same-origin', cache: 'no-store'
    });
    if (!response.ok) throw new Error('supervision-session-unavailable');
    const result = await response.json();
    if (result.authenticated !== true || !/^[^\s@]+@primelinedist\.com$/.test(viewedSeller)) {
      setAccessStatus('Super Admin access and a valid salesperson are required.', true);
      return;
    }
    supervisionAuthorized = true;
    const banner = document.querySelector('#catalogSupervisionBanner');
    document.querySelector('#catalogSupervisionLabel').textContent = 'Viewing as: ' + viewedSeller;
    banner.hidden = false;
    staffDownloadButton.removeAttribute('href');
    staffDownloadButton.setAttribute('aria-disabled', 'true');
    staffDownloadButton.title = 'Download is disabled in Super Admin preview.';
    staffDownloadButton.hidden = false;
    shareCatalogButton.hidden = false;
    staffCustomersButton.href = supervisorCustomersUrl;
    staffCustomersButton.hidden = false;
    document.querySelector('#shareManageCustomers').href = supervisorCustomersUrl;
    catalogMode.hidden = false;
    setAccessStatus('');
    loadViewer();
    if (catalogView.get('open') === 'share' && !shareCatalogDialog.open) shareCatalogButton.click();
  } catch {
    setAccessStatus('We could not verify your Super Admin access. Please try again.', true);
    accessRetry.hidden = false;
  }
};

const validateCatalogSession = async () => {
  if (supervisorMode) return validateSupervisorSession();
  accessRetry.hidden = true;
  openWeeklySpecials.hidden = true;
  catalogMode.hidden = true;
  setAccessStatus('Verifying your Catalog PDF access...');

  try {
    const response = await fetch(sellerCatalogMode ? '/api/admin/session?scope=mine' : '/api/access/catalog-session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });

    if (response.status === 401) {
      if (sellerCatalogMode) { window.location.replace('/admin/?view=my-customers'); return; }
      setAccessStatus('Your Catalog PDF session is missing or expired. Please return home and request a new access code.', true);
      return;
    }
    if (!response.ok) throw new Error('session-validation-failed');

    const result = await response.json();
    if (sellerCatalogMode && (result.authenticated !== true || result.resource !== 'catalog-seller')) {
      window.location.replace('/admin/?view=my-customers');
      return;
    }
    if (!sellerCatalogMode && (result.authenticated !== true || result.resource !== 'catalog-pdf' || result.role !== 'staff')) {
      setAccessStatus('This catalog is available only to authorized Prime Line employees.', true);
      return;
    }

    if (sellerCatalogMode) {
      staffDownloadButton.href = '/api/catalog/staff/download?scope=mine';
      staffCustomersButton.href = '/admin/?view=my-customers';
      document.querySelector('#shareManageCustomers').href = '/admin/?view=my-customers';
    }
    staffDownloadButton.hidden = false;
    shareCatalogButton.hidden = false;
    if (staffCustomersButton) staffCustomersButton.hidden = false;
    catalogMode.hidden = false;
    setAccessStatus('');
    loadViewer();
  } catch {
    setAccessStatus('We could not verify your access right now. Please try again.', true);
    accessRetry.hidden = false;
  }
};

const loadStaffProfile = async () => {
  const submitButton = shareCatalogForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  staffFullName.disabled = true;
  staffCorporateEmail.value = '';
  shareCatalogStatus.textContent = 'Loading verified staff details...';
  shareCatalogStatus.classList.remove('is-error');
  try {
    const response = await fetch(staffShareEndpoint, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok || !/^[^\s@]+@primelinedist\.com$/i.test(result.email || '')) {
      throw new Error(result.error || 'Verified staff details could not be loaded. Close and reopen this dialog to try again.');
    }
    staffCorporateEmail.value = result.email;
    staffFullName.value = result.fullName || '';
    staffFullName.disabled = false;
    shareCatalogStatus.textContent = result.fullName
      ? ''
      : 'Enter your full name. It will be saved for future invitations.';
    staffFullName.focus();
  } catch (error) {
    staffFullName.disabled = true;
    shareCatalogStatus.textContent = error.message || 'Verified staff details could not be loaded.';
    shareCatalogStatus.classList.add('is-error');
  } finally {
    submitButton.disabled = !staffCorporateEmail.value;
  }
};

shareCatalogButton.addEventListener('click', () => {
  if (supervisorMode && !supervisionAuthorized) return;
  shareCatalogFields.hidden = false;
  shareCatalogSuccess.hidden = true;
  shareCatalogEyebrow.textContent = 'EMPLOYEE ACCESS';
  shareCatalogTitle.textContent = 'Share the private catalog';
  cancelShareCatalog.hidden = false;
  shareCatalogForm.querySelector('button[type="submit"]').hidden = false;
  doneShareCatalog.hidden = true;
  shareCatalogStatus.textContent = '';
  shareCatalogStatus.classList.remove('is-error');
  shareCatalogStatus.hidden = false;
  shareCatalogSuccess.classList.remove('is-warning');
  shareCatalogDialog.showModal();
  if (supervisorMode) {
    staffCorporateEmail.value = viewedSeller;
    staffFullName.value = '';
    staffFullName.disabled = false;
    staffFullName.placeholder = 'Staff name (preview only)';
    shareCatalogForm.querySelector('button[type="submit"]').disabled = false;
    shareCatalogStatus.textContent = 'Super Admin preview only. No invitation will be sent.';
  } else {
    loadStaffProfile();
  }
});

cancelShareCatalog.addEventListener('click', () => shareCatalogDialog.close());
doneShareCatalog.addEventListener('click', () => shareCatalogDialog.close());

shareCatalogForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (supervisorMode) {
    if (supervisionAuthorized) shareCatalogStatus.textContent = 'Preview only. No invitation was sent.';
    return;
  }
  if (!shareCatalogForm.reportValidity()) return;

  const submitButton = shareCatalogForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  shareCatalogStatus.textContent = 'Sending private invitation...';
  shareCatalogStatus.classList.remove('is-error');
  try {
    const response = await fetch(staffShareEndpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffFullName: staffFullName.value.trim(),
        customerEmail: document.querySelector('#customerEmail').value.trim(),
        duration: document.querySelector('#guestDuration').value
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The invitation could not be sent.');
    if (result.existingAccess && !result.invited) {
      throw new Error(result.emailStatus === 'failed'
        ? 'Access was preserved or extended, but the access email was not sent.'
        : 'Access was preserved or extended, but the access email outcome is unknown. Contact Super Admin before retrying.');
    }
    const customerEmail = document.querySelector('#customerEmail').value.trim();
    const duration = document.querySelector('#guestDuration').selectedOptions[0].textContent;
    document.querySelector('#customerEmail').value = '';
    document.querySelector('#guestDuration').value = '7-days';
    shareCatalogFields.hidden = true;
    shareCatalogSuccess.hidden = false;
    shareCatalogEyebrow.textContent = 'SHARING COMPLETE';
    shareCatalogTitle.textContent = 'Invitation sent';
    cancelShareCatalog.hidden = true;
    submitButton.hidden = true;
    doneShareCatalog.hidden = false;
    const sentMessage = result.existingAccess
      ? `An access link was sent to ${customerEmail}. ${result.expiresAt === null ? 'Access is permanent.' : `Access expires ${new Date(result.expiresAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}.`}`
      : `The catalog invitation was sent to ${customerEmail} with ${result.durationLabel || duration} access.`;
    const copiesFailed = result.notificationsSent === false ||
      (result.existingAccess && result.copyStatus !== 'accepted');
    shareCatalogSuccessMessage.textContent = sentMessage +
      (copiesFailed ? ' One or more internal notifications could not be sent.' : '') +
      (result.cleanupFailed ? ' Some obsolete invitations could not be removed; contact Super Admin.' : '');
    shareCatalogSuccess.classList.toggle('is-warning', copiesFailed || result.cleanupFailed);
    shareCatalogStatus.textContent = '';
    shareCatalogStatus.hidden = true;
    doneShareCatalog.focus();
  } catch (error) {
    shareCatalogStatus.textContent = error.message || 'The invitation could not be sent.';
    shareCatalogStatus.classList.add('is-error');
  } finally {
    submitButton.disabled = false;
  }
});

accessRetry.addEventListener('click', validateCatalogSession);
viewerRetry.addEventListener('click', validateCatalogSession);
const initialize = async () => {
  if (supervisorMode || sellerCatalogMode) return validateCatalogSession();
  const transfer = typeof window !== 'undefined' ? window.catalogWebTransfer : null;
  if (!transfer) return validateCatalogSession();
  delete window.catalogWebTransfer;
  setAccessStatus('Checking your catalog access...');
  const result = await transfer;
  if (result.ok && result.data?.resource === 'catalog-web-customer') {
    window.location.replace('/catalog-pdf/guest/?view=web-customer');
    return;
  }
  if (result.ok && result.data?.resource === 'catalog-guest') {
    window.location.replace('/catalog-pdf/guest/');
    return;
  }
  if (result.ok && result.data?.resource === 'catalog-pdf') return validateCatalogSession();
  if (result.status === 403) {
    setAccessStatus('Catalog access could not be authorized. Please contact Customer Service.', true);
  } else if (result.status === 401 || result.status === 409) {
    setAccessStatus('This catalog transfer is invalid, expired, or already used. Please return to Web Catalog and try again.', true);
  } else {
    setAccessStatus('Catalog access is temporarily unavailable. Please try again later.', true);
  }
};
initialize();

