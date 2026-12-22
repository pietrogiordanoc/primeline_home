const ISSUU_URL = 'https://e.issuu.com/embed.html?d=florida_spring_2021_compressed&hideIssuuLogo=true&hideShareButton=true&u=primelinedist';
const linkPanel = document.querySelector('#guestLinkPanel');
const openButton = document.querySelector('#openGuestCatalog');
const retryInvitation = document.querySelector('#retryGuestInvitation');
const renewPanel = document.querySelector('#guestRenewPanel');
const requestLinkForm = document.querySelector('#requestGuestLinkForm');
const guestFormStatus = document.querySelector('#guestFormStatus');
const guestStatus = document.querySelector('#guestStatus');
const guestAccessNote = document.querySelector('#guestAccessNote');
const guestInviterNote = document.querySelector('#guestInviterNote');
const guestInviterName = document.querySelector('#guestInviterName');
const guestInviterEmail = document.querySelector('#guestInviterEmail');
const guestViewer = document.querySelector('#guestViewer');
const guestViewerStatus = document.querySelector('#guestViewerStatus');
const guestViewerError = document.querySelector('#guestViewerError');
const guestViewerRetry = document.querySelector('#guestViewerRetry');
const catalogMode = document.querySelector('#catalogMode');
const guestWebTransfer = document.querySelector('#guestWebTransfer');
const pdfFrame = document.querySelector('#guestPdfFrame');

const hashParameters = new URLSearchParams(location.hash.slice(1));
const invitationToken = hashParameters.get('invite') || '';
const verificationToken = hashParameters.get('verify') || '';
const linkPurpose = invitationToken ? 'invite' : verificationToken ? 'verify' : '';
const webCustomerMode = !linkPurpose && new URLSearchParams(location.search).get('view') === 'web-customer';
const webCustomerSessionUrl = '/.netlify/functions/catalog-web-customer-session';
let magicToken = invitationToken || verificationToken;
let viewerLoadTimeout;
let redeeming = false;

if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`);

const setStatus = (message, isError = false) => {
  guestStatus.textContent = message;
  guestStatus.classList.toggle('is-error', isError);
};

const setAccessNote = (expiresAt) => {
  guestAccessNote.textContent = expiresAt === null
    ? 'Catalog Access · No Expiration'
    : `Catalog Access · Expires ${new Date(expiresAt).toLocaleDateString(undefined, { dateStyle: 'long' })}`;
  guestAccessNote.hidden = false;
};

const setInviterDetails = (name, email) => {
  const verifiedEmail = typeof email === 'string' && /^[^\s@]+@primelinedist\.com$/i.test(email)
    ? email.trim().toLowerCase()
    : '';
  if (!verifiedEmail) {
    guestInviterNote.hidden = true;
    return;
  }
  const fullName = typeof name === 'string' &&
    name.trim().length <= 120 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(name)
    ? name.trim().replace(/\s+/g, ' ')
    : '';
  guestInviterName.textContent = fullName;
  guestInviterName.hidden = !fullName;
  guestInviterEmail.textContent = verifiedEmail;
  guestInviterEmail.href = `mailto:${verifiedEmail}`;
  guestInviterNote.hidden = false;
};

const showRenewal = (message = '') => {
  guestViewer.hidden = true;
  catalogMode.hidden = true;
  linkPanel.hidden = true;
  renewPanel.hidden = false;
  setStatus(message);
};

const showWebCustomerExpired = (message) => {
  guestViewer.hidden = true;
  linkPanel.hidden = true;
  renewPanel.hidden = true;
  catalogMode.hidden = false;
  setStatus(message, true);
};

const showViewerError = () => {
  clearTimeout(viewerLoadTimeout);
  guestViewerStatus.hidden = true;
  guestViewerError.hidden = false;
};

const loadCatalogViewer = async () => {
  catalogMode.hidden = true;
  linkPanel.hidden = true;
  renewPanel.hidden = true;
  setStatus('');
  guestViewer.hidden = false;
  guestViewerError.hidden = true;
  guestViewerStatus.hidden = false;
  clearTimeout(viewerLoadTimeout);
  guestViewerStatus.textContent = 'Verifying your catalog access...';

  try {
    const response = await fetch(webCustomerMode ? webCustomerSessionUrl : '/api/catalog/guest/pdf', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (response.status === 401) {
      if (webCustomerMode) showWebCustomerExpired('Please return to Web Catalog to reopen Magazine Mode.');
      else showRenewal('Your browser session has expired. Request a fresh verification link to continue.');
      return;
    }
    if (!response.ok) throw new Error('Catalog access could not be verified. Please try again.');
    if (webCustomerMode) {
      const session = await response.json();
      if (session.authenticated !== true || session.resource !== 'catalog-web-customer') {
        throw new Error('Catalog access could not be verified. Please try again.');
      }
    }

    catalogMode.hidden = false;
    guestViewerStatus.textContent = 'Loading the catalog...';
    pdfFrame.src = ISSUU_URL;
    viewerLoadTimeout = setTimeout(showViewerError, 20000);
  } catch (error) {
    guestViewerStatus.hidden = true;
    guestViewerError.hidden = false;
    guestViewerError.querySelector('p').textContent = error.message || 'The catalog could not be loaded.';
    if (webCustomerMode) catalogMode.hidden = false;
  }
};

pdfFrame.addEventListener('load', () => {
  clearTimeout(viewerLoadTimeout);
  guestViewerStatus.hidden = true;
});

pdfFrame.addEventListener('error', showViewerError);
guestViewerRetry.addEventListener('click', loadCatalogViewer);

guestWebTransfer.addEventListener('click', async () => {
  if (webCustomerMode) {
    window.location.assign('https://catalog.primelinedist.com/');
    return;
  }
  guestWebTransfer.disabled = true;
  setStatus('Opening the Web Catalog...');
  try {
    const response = await fetch('/api/catalog/guest/transfer', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (response.status === 401) {
      showRenewal('Your browser session has expired or your catalog access is no longer active. Request a fresh verification link to continue.');
      return;
    }
    if (!response.ok) throw new Error('Web Catalog transfer failed.');
    const result = await response.json();
    if (typeof result.credential !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(result.credential)) {
      throw new Error('The Web Catalog could not be opened. Please try again.');
    }
    window.location.assign(`https://catalog.primelinedist.com/#pdf_transfer=${result.credential}`);
  } catch {
    setStatus('The Web Catalog could not be opened. Please try again or contact your sales representative.', true);
  } finally {
    guestWebTransfer.disabled = false;
  }
});

const redeemLink = async () => {
  if (!magicToken || !linkPurpose || redeeming) return;
  redeeming = true;
  openButton.disabled = true;
  if (retryInvitation) {
    retryInvitation.hidden = true;
    retryInvitation.disabled = true;
  }
  setStatus(linkPurpose === 'invite' ? 'Verifying your invitation...' : 'Verifying your access link...');
  try {
    const redeem = () => fetch('/api/catalog/guest/redeem', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: magicToken, purpose: linkPurpose })
    });
    let response = await redeem();
    if (response.status === 428) response = await redeem();
    const result = await response.json();
    if (response.status === 428) throw new Error('Please enable browser cookies and try again.');
    if (!response.ok || result.authenticated !== true || result.resource !== 'catalog-guest') {
      throw new Error(result.error || 'This catalog link is invalid or expired.');
    }
    magicToken = '';
    setAccessNote(result.expiresAt);
    setInviterDetails(result.sharedByName, result.sharedBy);
    loadCatalogViewer();
  } catch (error) {
    setStatus(error.message || 'This catalog link could not be verified.', true);
    if (linkPurpose === 'invite' && retryInvitation) retryInvitation.hidden = false;
  } finally {
    redeeming = false;
    openButton.disabled = false;
    if (retryInvitation) retryInvitation.disabled = false;
  }
};

openButton.addEventListener('click', redeemLink);
retryInvitation?.addEventListener('click', redeemLink);

requestLinkForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!requestLinkForm.reportValidity()) return;
  const submitButton = requestLinkForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  guestFormStatus.textContent = 'Requesting a verification link...';
  try {
    const response = await fetch('/api/catalog/guest/request-link', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: document.querySelector('#guestEmail').value.trim() })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The request could not be processed.');
    guestFormStatus.textContent = result.message;
    requestLinkForm.reset();
  } catch (error) {
    guestFormStatus.textContent = error.message || 'The request could not be processed.';
  } finally {
    submitButton.disabled = false;
  }
});

const initialize = async () => {
  if (webCustomerMode) {
    setInviterDetails(null, null);
    await loadCatalogViewer();
    // Only the independently authorized viewer can display this label.
    if (!guestViewer.hidden && guestViewerError.hidden && !catalogMode.hidden) {
      guestAccessNote.textContent = 'Catalog Access · Registered Customer';
      guestAccessNote.hidden = false;
    }
    return;
  }
  if (magicToken) {
    renewPanel.hidden = true;
    if (linkPurpose === 'invite') await redeemLink();
    else linkPanel.hidden = false;
    return;
  }

  try {
    const response = await fetch('/api/catalog/guest/session', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (response.status === 401 || result.authenticated !== true || result.resource !== 'catalog-guest') {
      showRenewal('Enter the invited email address to request a fresh verification link.');
      return;
    }
    setAccessNote(result.expiresAt);
    setInviterDetails(result.sharedByName, result.sharedBy);
    loadCatalogViewer();
  } catch {
    showRenewal('We could not verify your access. Please try again or request a fresh verification link.');
  }
};

initialize();
