const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.700 9.700 0 0 0 4-.9"/>',
  move: '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.500" cy="8.500" r="1.500"/><path d="m21 15-5-5L5 21"/>',
  folderplus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v6M9 14h6"/>',
  swap: '<path d="M17 3l4 4-4 4M3 7h18M7 21l-4-4 4-4M21 17H3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  retry: '<path d="M21 12a9 9 0 1 1-3-6.700L21 8M21 3v5h-5"/>',
  clip: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>'
};

const icon = (name) => {
  const span = document.createElement('span');
  span.style.display = 'contents';
  span.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span.firstChild;
};

const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'checked' || key === 'value' || key === 'disabled' || key === 'hidden') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
};

const fmtBytes = (bytes = 0) => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};
const fmtDate = (ms) => ms ? new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';

const toast = (message, isError = false) => {
  const el = h('div', { class: `toast${isError ? ' err' : ''}` }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), isError ? 6000 : 3200);
};

class AuthError extends Error {}

const api = async (action, data = {}, signal) => {
  const response = await fetch('/api/dam/admin', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }), signal
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { showLogin(); throw new AuthError('Session expired.'); }
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  if (body.activityWarning) toast(body.activityWarning, true);
  return body;
};

const post = async (url, data, signal) => {
  const response = await fetch(url, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}), signal, signal
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
};

const accessApi = async (action, data = {}) => {
  const result = await post('/api/dam/access', { action, ...data });
  if (!result.ok) throw new Error(result.body.error || 'Request failed.');
  return result.body;
};

const visitorApi = async (action, data = {}, signal) => {
  const result = await post('/api/dam/visitor', { action, ...data }, signal);
  if (result.status === 401) { showLogin(); throw new AuthError('Session expired.'); }
  if (!result.ok) throw new Error(result.body.error || 'Request failed.');
  return result.body;
};

const guard = (fn) => async (...args) => {
  try { return await fn(...args); } catch (error) {
    if (!(error instanceof AuthError)) toast(error.message || 'Something went wrong.', true);
    return undefined;
  }
};

const previewUrls = new Map();
const previewLists = new Map();
let previewGeneration = 0;
const clearPreviewUrls = () => { previewGeneration += 1; previewUrls.clear(); previewLists.clear(); };
const previewKey = (isGuest, collectionId, kind, item) => {
  const revision = kind === 'thumb' ? (item.thumbPath || item.updatedAt || '') :
    (item[`${kind}Path`] || item.updatedAt || '');
  return revision ? JSON.stringify([isGuest, collectionId, kind, kind === 'thumb' ? item.id : '', revision]) : null;
};
async function signedPreview(isGuest, collectionId, kind, item, force = false) {
  const revisionKey = previewKey(isGuest, collectionId, kind, item);
  const key = revisionKey ||
    JSON.stringify([isGuest, collectionId, kind, kind === 'thumb' ? item.id : '', '']);
  const cached = previewUrls.get(key);
  if (cached?.pending) return cached.pending;
  if (!force && cached && cached.expiresAt > Date.now()) return cached.url;
  const started = Date.now();
  const generation = previewGeneration;
  const pending = (async () => {
    const request = isGuest ? visitorApi : api;
    const result = await request('preview.sign', { collectionId, kind, ...(kind === 'thumb' ? { assetId: item.id } : {}) });
    if (!result.url || !Number.isFinite(result.expiresIn) || result.expiresIn <= 0) throw new Error('Invalid preview link.');
    if (revisionKey && generation === previewGeneration) {
      previewUrls.set(key, { url: result.url, expiresAt: started + Math.max(0, result.expiresIn - 30) * 1000 });
    }
    return result.url;
  })();
  previewUrls.set(key, { pending });
  try { return await pending; }
  finally { if (previewUrls.get(key)?.pending === pending) previewUrls.delete(key); }
}

async function collectionAssets(isGuest, collectionId, logVisit = false) {
  const listKey = JSON.stringify([isGuest, collectionId]);
  const deferPreviews = (previewLists.get(listKey) || 0) > Date.now();
  const started = Date.now();
  const generation = previewGeneration;
  const request = isGuest ? visitorApi : api;
  const data = await request('asset.list', { collectionId, logVisit, ...(deferPreviews ? { deferPreviews: true } : {}) });
  if (generation !== previewGeneration) throw new AuthError('Session changed.');
  const expiresAt = started + (data.previewExpiresIn - 30) * 1000;
  const update = (kind, item, field, available) => {
    const key = previewKey(isGuest, collectionId, kind, item);
    if (!key || !item[available]) return;
    if (!deferPreviews && item[field] && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
      previewUrls.set(key, { url: item[field], expiresAt });
    } else if (deferPreviews) {
      const cached = previewUrls.get(key);
      if (cached?.url && cached.expiresAt > Date.now()) item[field] = cached.url;
    }
  };
  for (const item of data.items) update('thumb', item, 'thumbUrl', 'thumbAvailable');
  for (const kind of ['cover', 'logo']) update(kind, data.collection, `${kind}Url`, `${kind}Available`);
  if (!deferPreviews && Number.isFinite(expiresAt) && expiresAt > Date.now()) previewLists.set(listKey, expiresAt);
  return data;
}

function thumbnailImage(container, resolve, initialUrl = null, fallback = 'image') {
  const placeholder = h('span', { class: 'thumbnail-placeholder', 'aria-hidden': 'true' }, icon(fallback));
  const image = h('img', { src: initialUrl, alt: '', loading: 'eager', hidden: !initialUrl });
  let retried = false;
  image.addEventListener('load', () => { image.hidden = false; placeholder.hidden = true; });
  const load = async (force = false) => {
    try {
      const url = await resolve(force);
      if (!url) throw new Error('Preview is unavailable.');
      image.src = url;
    } catch (error) {
      if (!retried && !force) { retried = true; await load(true); return; }
      console.warn('Thumbnail could not be loaded:', error.message);
      image.hidden = true;
      placeholder.hidden = false;
    }
  };
  image.addEventListener('error', () => {
    image.hidden = true;
    placeholder.hidden = false;
    if (!retried) { retried = true; load(true); }
    else console.warn('Thumbnail could not be displayed after retry.');
  });
  container.append(placeholder, image);
  if (initialUrl && image.complete && image.naturalWidth) placeholder.hidden = true;
  if (!initialUrl) {
    if (typeof IntersectionObserver === 'function') {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load(); }
        else if (entries.every((entry) => !entry.target.isConnected)) observer.disconnect();
      }, { rootMargin: '150px' });
      observer.observe(container);
    } else load();
  }
  return image;
}

/* ---------- File helpers ---------- */
const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');
const FILE_KINDS = {
  ai: 'ai', psd: 'psd', psb: 'psd', indd: 'indd', idml: 'indd', eps: 'eps', svg: 'svg', pdf: 'pdf',
  zip: 'zip', rar: 'zip', '7z': 'zip', gz: 'zip',
  png: 'img', jpg: 'img', jpeg: 'img', gif: 'img', webp: 'img', tif: 'img', tiff: 'img', bmp: 'img', heic: 'img', avif: 'img',
  mp4: 'vid', mov: 'vid', avi: 'vid', mkv: 'vid', webm: 'vid',
  doc: 'doc', docx: 'doc', txt: 'doc', rtf: 'doc', xls: 'xls', xlsx: 'xls', csv: 'xls'
};
const fileBadge = (asset, small = false) => {
  if (asset.type === 'folder') {
    const wrap = h('span', { class: `ft folder${small ? ' sm' : ''}` });
    wrap.append(icon('folder'));
    return wrap;
  }
  const ext = extOf(asset.name);
  return h('span', { class: `ft ${FILE_KINDS[ext] || ''}${small ? ' sm' : ''}` }, (ext || 'file').slice(0, ext === 'woff2' ? 5 : 4).toUpperCase());
};
const BROWSER_IMAGES = /^image\/(png|jpe?g|webp|gif|svg\+xml|avif)$/i;

const loadImage = (blob) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image format cannot be read by the browser.')); };
  img.src = url;
});

const imageToWebp = async (img, maxDimension, maxPixels = Infinity) => {
  const width = img.naturalWidth || 800;
  const height = img.naturalHeight || 600;
  if (width * height > maxPixels) throw new Error('Image dimensions exceed the preview limit.');
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  const result = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
  if (!result) throw new Error('Image could not be optimized.');
  return result;
};

const optimizeImage = async (blob, maxDimension, maxPixels = Infinity) =>
  imageToWebp(await loadImage(blob), maxDimension, maxPixels);

/* ---------- TUS ---------- */
const runTus = (file, ticket, { onProgress, fingerprint } = {}) => {
  let upload;
  let aborted = false;
  let rejectUpload;
  const promise = new Promise((resolve, reject) => {
    rejectUpload = reject;
    upload = new tus.Upload(file, {
      endpoint: ticket.endpoint,
      retryDelays: [0, 2000, 5000, 10000, 20000, 30000],
      headers: { 'x-signature': ticket.token },
      chunkSize: 6 * 1024 * 1024,
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      storeFingerprintForResuming: Boolean(fingerprint),
      ...(fingerprint ? { fingerprint: async () => fingerprint } : {}),
      metadata: {
        bucketName: ticket.bucket,
        objectName: ticket.path,
        contentType: file.type || 'application/octet-stream',
        cacheControl: '3600'
      },
      onError: reject,
      onProgress: (loaded, total) => onProgress?.(loaded, total),
      onSuccess: () => resolve()
    });
    if (fingerprint) {
      upload.findPreviousUploads().then((previous) => {
        if (aborted) return;
        if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
        upload.start();
      }).catch(() => { if (!aborted) upload.start(); });
    } else {
      upload.start();
    }
  });
  return {
    promise,
    abort: async (terminate) => {
      aborted = true;
      try {
        await upload.abort(terminate);
      } finally {
        rejectUpload(new Error('Upload canceled.'));
      }
    }
  };
};

const uploadPreview = async (blob, collectionId, kind, assetId, uploadId = crypto.randomUUID(), options = {}) => {
  const ticket = await api('preview.init', { collectionId, kind, uploadId });
  const upload = runTus(blob, ticket);
  let uploaded = false;
  try {
    await upload.promise;
    uploaded = true;
    const result = await api('preview.commit', { collectionId, kind, assetId, path: ticket.path, ...options });
    if (result.skipped) await api('preview.discard', { collectionId, path: ticket.path });
    return result;
  } catch (error) {
    const cleanupErrors = [];
    if (!uploaded) {
      try { await upload.abort(true); } catch (cleanupError) { cleanupErrors.push(cleanupError.message); }
    }
    try { await api('preview.discard', { collectionId, path: ticket.path }); }
    catch (cleanupError) { cleanupErrors.push(cleanupError.message); }
    if (cleanupErrors.length) throw new Error(`${error.message} Cleanup failed: ${cleanupErrors.join('; ')}`);
    throw error;
  }
};

const PREVIEW_MAX_BYTES = 40 * 1024 * 1024;
const FONT_PREVIEW_MAX_BYTES = 16 * 1024 * 1024;
const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const isFontFile = (name) => FONT_EXTENSIONS.has(extOf(name));
const PREVIEW_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'svg']);
const canGeneratePreview = (name, size) => size > 0 && size <= PREVIEW_MAX_BYTES &&
  (PREVIEW_IMAGE_EXTENSIONS.has(extOf(name)) || ['pdf', 'ai', 'psd', 'cdr'].includes(extOf(name)));

function isIllustratorWarning(items) {
  const content = items.map((item) => item.str || '').join(' ').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  return content.includes('illustrator') && (
    /savedwithout(?:any)?pdfcontent/.test(content) ||
    /guardad[oa]sincontenidopdf/.test(content)
  );
}

function hasPreviewContent(canvas) {
  if (!canvas.width || !canvas.height) return false;
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  if (pixels.length !== canvas.width * canvas.height * 4) return false;
  let visible = false;
  let allWhite = true;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]) visible = true;
    if (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255 || pixels[i + 3] !== 255) allWhite = false;
    if (visible && !allWhite) return true;
  }
  return false;
}

async function generatePsdPreview(file) {
  const header = await file.slice(0, 26).arrayBuffer();
  if (header.byteLength < 26) return null;
  const bytes = new Uint8Array(header);
  const view = new DataView(header);
  const width = view.getUint32(18);
  const height = view.getUint32(14);
  if (String.fromCharCode(...bytes.slice(0, 4)) !== '8BPS' || view.getUint16(4) !== 1 ||
      !width || !height || width > 30000 || height > 30000) return null;
  const skipComposite = width > 8192 || height > 8192 || width * height > 16 * 1000 * 1000;
  const data = await file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const worker = new Worker('/primelinedam/psd-preview-worker.js');
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('Preview timed out.')); }, 20000);
    worker.onmessage = ({ data: result }) => {
      clearTimeout(timer);
      worker.terminate();
      if (result.error) reject(new Error(result.error));
      else resolve(result.preview);
    };
    worker.onerror = (error) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(error.message || 'PSD preview is unavailable.'));
    };
    worker.postMessage({ data, skipComposite }, [data]);
  });
}

async function generatePdfPreview(file, ext) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/primelinedam/vendor/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, maxImageSize: 16 * 1000 * 1000 });
  let timer;
  let pdf;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Preview timed out.')), 20000);
  });
  try {
    let preview;
    try {
      preview = await Promise.race([(async () => {
        pdf = await task.promise;
        const page = await pdf.getPage(1);
        if (ext === 'ai' && isIllustratorWarning((await page.getTextContent()).items)) return null;
        const original = page.getViewport({ scale: 1 });
        if (ext === 'ai' && (!Number.isFinite(original.width) || !Number.isFinite(original.height) ||
            original.width <= 0 || original.height <= 0)) return null;
        const viewport = page.getViewport({ scale: Math.min(1, 1200 / Math.max(original.width, original.height)) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport }).promise;
        if (ext === 'ai' && !hasPreviewContent(canvas)) return null;
        const result = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
        if (!result) throw new Error('Preview image could not be created.');
        return result;
      })(), timeout]);
    } catch (error) {
      if (ext !== 'ai') throw error;
      console.warn('AI PDF preview unavailable:', error.message);
    }
    if (preview || ext !== 'ai' || !pdf) return { preview, xmp: null };
    try {
      const metadata = await Promise.race([pdf.getMetadata(), timeout]);
      return { preview: null, xmp: metadata.metadata?.getRaw() || null };
    } catch (error) {
      console.warn('AI PDF metadata unavailable:', error.message);
      return { preview: null, xmp: null };
    }
  } finally {
    clearTimeout(timer);
    if (ext === 'ai') {
      try { await task.destroy(); }
      catch (error) { console.warn('AI PDF preview cleanup failed:', error.message); }
    } else await task.destroy();
  }
}

const XMP_NAMESPACE = 'http://ns.adobe.com/xap/1.0/';
const XMP_IMAGE_NAMESPACE = 'http://ns.adobe.com/xap/1.0/g/img/';
const RDF_NAMESPACE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const XMP_PACKET_LIMIT = 4 * 1024 * 1024;
const XMP_IMAGE_LIMIT = 2 * 1024 * 1024;

async function xmpThumbnail(text) {
  const rootPattern = /<((?:[A-Za-z_][\w.-]*:)?(?:xmpmeta|RDF))(?=[\s>])/g;
  let match;
  while ((match = rootPattern.exec(text))) {
    const close = `</${match[1]}>`;
    const end = text.indexOf(close, match.index);
    if (end < 0 || end + close.length - match.index > XMP_PACKET_LIMIT) continue;
    rootPattern.lastIndex = end + close.length;
    const packet = text.slice(match.index, rootPattern.lastIndex);
    if (/<!DOCTYPE/i.test(packet)) continue;
    const xml = new DOMParser().parseFromString(packet, 'application/xml');
    if (xml.getElementsByTagName('parsererror').length) continue;
    for (const thumbnails of xml.getElementsByTagNameNS(XMP_NAMESPACE, 'Thumbnails')) {
      for (const entry of thumbnails.getElementsByTagNameNS(RDF_NAMESPACE, 'li')) {
        const nodes = [entry, ...entry.getElementsByTagName('*')];
        const field = (name) => {
          for (const node of nodes) {
            if (node.namespaceURI === XMP_IMAGE_NAMESPACE && node.localName === name) return node.textContent;
            const value = node.getAttributeNS(XMP_IMAGE_NAMESPACE, name);
            if (value !== null) return value;
          }
          return null;
        };
        const format = field('format');
        const encoded = field('image');
        if ((format && format.trim().toUpperCase() !== 'JPEG') || !encoded || encoded.length > XMP_IMAGE_LIMIT * 2) continue;
        const base64 = encoded.replace(/[\t\n\r ]/g, '');
        if (!base64 || base64.length > Math.ceil(XMP_IMAGE_LIMIT / 3) * 4 ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) continue;
        try {
          const binary = atob(base64);
          if (binary.length < 4 || binary.length > XMP_IMAGE_LIMIT ||
              binary.charCodeAt(0) !== 0xff || binary.charCodeAt(1) !== 0xd8 || binary.charCodeAt(2) !== 0xff) continue;
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          const image = await loadImage(new Blob([bytes], { type: 'image/jpeg' }));
          if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 16 * 1000 * 1000) continue;
          return await imageToWebp(image, 1200, 16 * 1000 * 1000);
        } catch (error) {
          console.warn('AI XMP thumbnail unavailable:', error.message);
        }
      }
    }
  }
  return null;
}

async function generatePreview(file, signal) {
  const ext = extOf(file.name);
  if (!canGeneratePreview(file.name, file.size)) return null;
  try {
    if (PREVIEW_IMAGE_EXTENSIONS.has(ext)) return await optimizeImage(file, 1200, 40 * 1000 * 1000);
    if (ext === 'psd') return await generatePsdPreview(file);
    if (ext === 'cdr') return await generateCdrPreview(file, signal);
    let pdfResult;
    try { pdfResult = await generatePdfPreview(file, ext); }
    catch (error) {
      if (ext !== 'ai') throw error;
      console.warn('AI PDF preview unavailable:', error.message);
    }
    if (pdfResult?.preview || ext !== 'ai') return pdfResult?.preview || null;
    if (signal?.aborted) return null;
    const fromPdf = pdfResult?.xmp ? await xmpThumbnail(pdfResult.xmp) : null;
    if (fromPdf || signal?.aborted) return fromPdf;
    return await xmpThumbnail(await file.text());
  } catch (error) {
    console.warn(`Preview unavailable for ${ext.toUpperCase()} file:`, error.message);
    return null;
  }
}

/* ---------- State ---------- */
const state = {
  view: 'collections',
  collections: [],
  groups: [],
  rootOrder: [],
  groupId: null,
  groupSort: 'name',
  settings: { planCapacityGb: 100, categories: [] },
  usage: { files: 0, bytes: 0 },
  query: '',
  collection: null,
  items: [],
  parentId: null,
  mode: localStorage.getItem('dam-mode') || 'grid',
  selected: new Set(),
  search: ''
};

const app = document.getElementById('app');
let mainEl;
let sideUsageEl;

/* ---------- Auth ---------- */
function showLogin(step = 'email', loginEmail = localStorage.getItem('dam-email') || '') {
  clearPreviewUrls();
  document.body.classList.remove('has-shell');
  let email = loginEmail;
  const error = h('div', { class: 'err' });
  const input = h('input', { type: 'email', placeholder: 'Email address', autocomplete: 'email', value: email });
  const code = h('input', { type: 'text', class: 'code-input', inputmode: 'numeric', maxlength: '6', placeholder: '••••••', autocomplete: 'one-time-code' });
  const button = h('button', { class: 'btn primary', style: 'justify-content:center' }, step === 'email' ? 'Send access code' : 'Verify and continue');
  const form = h('form', { class: 'auth-card' },
    h('img', { src: '/images/Logo1500.png', alt: 'Prime Line' }),
    h('h1', {}, 'Prime Line DAM', h('small', {}, 'Digital Asset Management')),
    h('p', {}, step === 'email' ? 'Sign in with your authorized email to receive an access code.' : 'If your email is authorized, a code has been sent. Enter it below.'),
    step === 'email' ? input : code,
    error,
    button,
    step === 'code' ? h('button', { type: 'button', class: 'btn', style: 'justify-content:center', onClick: () => showLogin('email', email) }, 'Use another email') : null
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      if (step === 'email') {
        email = input.value.trim();
        const result = await post('/api/dam/access', { action: 'login.request', email });
        if (!result.ok) throw new Error('The code could not be requested. Please try again.');
        localStorage.setItem('dam-email', email);
        showLogin('code', email);
      } else {
        const result = await post('/api/dam/access', { action: 'login.verify', email, code: code.value.trim() });
        if (!result.ok) throw new Error(result.body.error || 'The code is invalid or expired.');
        if (result.body.role === 'admin') {
          try { await accessApi('activity.admin_auth'); }
          catch (logError) {
            console.error('DAM administrator authentication could not be logged.', logError);
            toast('Activity Log is unavailable; your administrator session is active.', true);
          }
          await start();
        } else if (result.body.role === 'visitor') await startVisitor(true);
        else throw new Error('Authentication response is invalid. Please try again.');
      }
    } catch (caught) {
      error.textContent = caught.message;
      button.disabled = false;
    }
  });
  app.replaceChildren(h('div', { class: 'auth' }, form));
  (step === 'email' ? input : code).focus();
}

/* ---------- Shell ---------- */
const NAV = [
  ['collections', 'Collections', 'grid'],
  ['explorer', 'Files Explorer', 'folder'],
  ['access', 'Access & Sharing', 'share'],
  ['activity', 'Activity Log', 'activity'],
  ['settings', 'Settings', 'settings']
];


function renderShell() {
  const nav = h('nav', { class: 'nav' }, NAV.map(([id, label, ic]) => {
    const button = h('button', {
      class: state.view === id || (id === 'explorer' && state.view === 'explorer') ? 'on' : '',
      'data-view': id,
      onClick: () => { if (id === 'collections') { state.groupId = null; state.query = ''; } go(id); }
    }, icon(ic), label);
    return button;
  }));
  sideUsageEl = h('div', { class: 'usage' });
  mainEl = h('main', { class: 'main' });
  app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' },
        h('div', { class: 'brand-logo' }, h('img', { src: '/images/Logo1500.png', alt: 'Prime Line' }))),
      nav, sideUsageEl),
    mainEl));
  renderUsage();
}

function renderUsage() {
  if (!sideUsageEl) return;
  const capacity = state.settings.planCapacityGb * 1024 ** 3;
  const percent = Math.min(100, (state.usage.bytes / capacity) * 100);
  sideUsageEl.replaceChildren(
    h('div', { class: 'usage-row' }, h('b', {}, 'Digital Assets Storage'), h('span', {}, `${percent < 1 && state.usage.bytes ? '<1' : Math.round(percent)}%`)),
    h('span', {}, `${fmtBytes(state.usage.bytes)} of ${state.settings.planCapacityGb} GB · ${state.usage.files} files`),
    h('div', { class: 'bar' }, h('i', { style: `width:${percent.toFixed(2)}%` })),
    h('span', { class: 'usage-note' }, 'This section only. The Supabase plan is shared across projects.')
  );
}

function setActiveNav() {
  document.querySelectorAll('.nav button').forEach((button) => {
    button.classList.toggle('on', button.dataset.view === state.view);
  });
}

function go(view) {
  state.view = view;
  setActiveNav();
  if (view === 'explorer' && !state.collection) {
    renderCollections('Files Explorer', 'Choose a Collection to browse its files.');
  } else if (view === 'explorer') renderExplorer();
  else if (view === 'access') renderAccess();
  else if (view === 'activity') renderActivity();
  else if (view === 'settings') renderSettings();
  else renderCollections();
  window.scrollTo(0, 0);
}

const refreshCollections = async () => {
  const data = await api('bootstrap');
  state.collections = data.collections;
  state.groups = data.groups;
  state.rootOrder = data.rootOrder || [];
  if (state.groupId && !state.groups.some((group) => group.id === state.groupId)) state.groupId = null;
  state.settings = data.settings;
  state.usage = data.usage;
  if (state.collection) {
    state.collection = data.collections.find((c) => c.id === state.collection.id) || null;
  }
  renderUsage();
};

/* ---------- Modals ---------- */
function openModal({ title, body, footer, wide = false, onClose }) {
  const overlay = h('div', { class: 'overlay' });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); activeZone = null; onClose?.(); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) close(); });
  const modal = h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': title },
    h('div', { class: 'modal-h' }, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onClick: close }, icon('close'))),
    body, footer || null);
  overlay.append(modal);
  document.body.append(overlay);
  return {
    close, modal,
    update(title, body, footer) {
      modal.setAttribute('aria-label', title);
      modal.replaceChildren(
        h('div', { class: 'modal-h' }, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onClick: close }, icon('close'))),
        body, footer || h('div'));
    }
  };
}

function previewNavigation(files, current, onMove) {
  let index = files.indexOf(current);
  let busy = false;
  let closed = false;
  const move = async (offset) => {
    const next = index + offset;
    if (busy || closed || next < 0 || next >= files.length) return;
    busy = true;
    try {
      const moved = await onMove(files[next]);
      if (!closed && moved !== false) index = next;
    } finally { busy = false; }
  };
  const onKey = (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.target?.isContentEditable) return;
    const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (offset && !busy && index + offset >= 0 && index + offset < files.length) {
      event.preventDefault();
      move(offset);
    }
  };
  document.addEventListener('keydown', onKey);
  return {
    frame(stage, item) {
      const position = files.indexOf(item);
      return h('div', { class: 'preview-navigation' },
        position > 0 ? h('button', { type: 'button', class: 'preview-arrow previous', 'aria-label': 'Previous file', onClick: () => move(-1) }, '‹') : null,
        stage,
        position < files.length - 1 ? h('button', { type: 'button', class: 'preview-arrow next', 'aria-label': 'Next file', onClick: () => move(1) }, '›') : null,
        h('span', { class: 'preview-counter', 'aria-live': 'polite' }, `${position + 1} of ${files.length}`));
    },
    close() { closed = true; document.removeEventListener('keydown', onKey); }
  };
}

function viewerSession(item, isGuest) {
  const model = isGuest ? guest : state;
  const query = model.search.trim().toLowerCase();
  const files = model.items.filter((entry) => entry.type === 'file' &&
    (entry.parentId || null) === (item.parentId || null) && (!query || entry.name.toLowerCase().includes(query)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.includes(item)) files.push(item);
  const session = { dialog: null, cleanup: null, closed: false, drafts: new Map() };
  session.navigation = previewNavigation(files, item, async (next) => {
    if (session.canMove && !session.canMove()) return false;
    session.cleanup?.();
    session.cleanup = null;
    activeZone = null;
    return Boolean(isGuest ? await openGuestViewer(next, session) : await openViewer(next, true, session));
  });
  session.close = () => {
    session.closed = true;
    session.cleanup?.();
    session.navigation.close();
  };
  session.display = (title, body, footer, cleanup) => {
    if (session.closed) { cleanup(); return null; }
    session.cleanup = cleanup;
    if (session.dialog) session.dialog.update(title, body, footer);
    else session.dialog = openModal({ title, wide: true, body, footer, onClose: session.close });
    return session.dialog;
  };
  return session;
}

const confirmBox = ({ title, message, okLabel = 'Delete', danger = true }) => new Promise((resolve) => {
  let done = false;
  const finish = (value) => { if (!done) { done = true; resolve(value); } };
  const dialog = openModal({
    title,
    onClose: () => finish(false),
    body: h('div', { class: 'modal-b' }, h('p', { style: 'margin:0' }, message)),
    footer: h('div', { class: 'modal-f' },
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'),
      h('button', { class: `btn primary${danger ? ' danger' : ''}`, style: danger ? 'background:var(--danger);border-color:var(--danger);color:#fff' : '', onClick: () => { finish(true); dialog.close(); } }, okLabel))
  });
});

const promptBox = ({ title, label, value = '', okLabel = 'Save' }) => new Promise((resolve) => {
  let done = false;
  const finish = (result) => { if (!done) { done = true; resolve(result); } };
  const input = h('input', { type: 'text', value, maxlength: '200' });
  const submit = () => { if (input.value.trim()) { finish(input.value.trim()); dialog.close(); } };
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
  const dialog = openModal({
    title,
    onClose: () => finish(null),
    body: h('div', { class: 'modal-b' }, h('label', { class: 'field' }, h('span', {}, label), input)),
    footer: h('div', { class: 'modal-f' },
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'),
      h('button', { class: 'btn primary', onClick: submit }, okLabel))
  });
  input.focus();
  input.select();
});

/* ---------- Paste zone ---------- */
let activeZone = null;

function createPasteZone({ label, maxDimension, existingUrl, onChange, draft }) {
  let blob = draft?.blob || null;
  let cleared = draft?.cleared || false;
  let objectUrl = blob ? URL.createObjectURL(blob) : null;
  let previewUrl = objectUrl || (cleared ? null : existingUrl || null);
  let disposed = false;
  const el = h('div', { class: 'paste', tabindex: '0' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const draw = () => {
    const children = [];
    if (previewUrl) children.push(h('img', { src: previewUrl, alt: '' }));
    children.push(h('b', {}, label), h('span', {}, 'Paste with Ctrl + V or drag and drop an image'));
    children.push(h('div', { class: 'row' },
      h('button', { class: 'btn small', type: 'button', onClick: () => fileInput.click() }, 'Browse files'),
      previewUrl ? h('button', { class: 'btn small', type: 'button', onClick: () => {
        blob = null; cleared = true; previewUrl = null; draw(); onChange?.(null);
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      } }, 'Remove') : null));
    el.replaceChildren(...children, fileInput);
  };
  const set = async (file) => {
    if (!file || !file.type.startsWith('image/')) { toast('Please provide an image.', true); return; }
    try {
      const optimized = await optimizeImage(file, maxDimension);
      if (disposed) return;
      blob = optimized;
      cleared = false;
      const previousUrl = objectUrl;
      objectUrl = URL.createObjectURL(blob);
      previewUrl = objectUrl;
      draw();
      onChange?.(previewUrl);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
    } catch (error) { toast(error.message, true); }
  };
  fileInput.addEventListener('change', () => { set(fileInput.files[0]); fileInput.value = ''; });
  el.addEventListener('focus', () => { activeZone = zone; });
  el.addEventListener('mouseenter', () => { activeZone = zone; });
  el.addEventListener('dragover', (event) => { event.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    el.classList.remove('over');
    set([...event.dataTransfer.files].find((file) => file.type.startsWith('image/')));
  });
  const zone = {
    el, set,
    get blob() { return blob; },
    get cleared() { return cleared; },
    dispose() { disposed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); objectUrl = null; },
    markSaved(savedBlob) {
      if (blob === savedBlob) { blob = null; cleared = false; }
    }
  };
  draw();
  if (draft && (blob || cleared)) onChange?.(previewUrl);
  return zone;
}

document.addEventListener('paste', (event) => {
  if (!activeZone) return;
  const file = [...(event.clipboardData?.files || [])].find((item) => item.type.startsWith('image/'));
  if (!file) return;
  event.preventDefault();
  activeZone.set(file);
});

/* ---------- Collections ---------- */
function navigationBar(steps) {
  const previous = steps[steps.length - 2];
  return h('div', { class: 'navigation' },
    previous ? h('button', { class: 'btn small', onClick: previous.open }, '← Back') : null,
    h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, ...steps.flatMap((step, index) => [
      index ? h('span', { 'aria-hidden': 'true' }, '/') : null,
      h('button', { onClick: step.open, 'aria-current': index === steps.length - 1 ? 'page' : null }, step.name)
    ])));
}

function collectionImages(collection, refresh, className) {
  const images = [['coverUrl', 'Cover Image'], ['logoUrl', 'Logo / Artwork Preview']]
    .filter(([field]) => collection[field] || collection[field.replace('Url', 'Available')]);
  return h('div', { class: className }, images.length ? images.map(([field, label]) => {
    const button = h('button', { type: 'button', class: `collection-image ${field === 'coverUrl' ? 'cover-image' : 'artwork-image'}`, 'aria-label': `Enlarge ${label}`,
      onClick: guard(async () => {
        const url = image.src || await refresh(field);
        const enlarged = guestImage(url, () => refresh(field, true));
        enlarged.alt = `${collection.name} — ${label}`;
        const dialog = openModal({ title: label, wide: true,
          body: h('div', { class: 'lightbox' }, enlarged),
          footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close')) });
      }) });
    const image = thumbnailImage(button, async (force) => {
      const url = await refresh(field, force);
      collection[field] = url;
      return url;
    }, collection[field]);
    image.alt = label;
    return button;
  }) : h('div', { class: 'ph' }, icon('image')));
}

function collectionSidebar(collection, refresh, edit, canShare = Boolean(edit && collection.status === 'published')) {
  return h('aside', { class: 'panel collection-sidebar', 'aria-label': 'Collection details' },
    collectionImages(collection, refresh, 'explorer-images'),
    h('div', { class: 'collection-details' },
      h('h2', {}, collection.name, edit ? h('span', { class: `badge${collection.status === 'published' ? '' : ' draft'}` },
        collection.status === 'published' ? 'Published' : 'Draft') : null),
      h('p', { class: 'collection-meta' }, `${collection.fileCount || 0} files · ${fmtBytes(collection.totalBytes || 0)}`),
      collection.category ? h('p', { class: 'collection-meta' }, collection.category) : null,
      collection.description ? h('p', { class: 'collection-description' }, collection.description) : null,
      collection.sharedNote && !edit ? h('p', { class: 'collection-shared-note' }, collection.sharedNote) : null,
      edit || canShare ? h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        edit ? h('button', { class: 'btn', onClick: edit }, icon('edit'), 'Edit Collection') : null,
        canShare ? h('button', { class: 'btn primary', onClick: () => shareCollection(collection) }, icon('share'), 'Share Collection') : null) : null));
}

const refreshAdminImage = async (id, field, force = false) => {
  const collection = state.collections.find((entry) => entry.id === id) || state.collection;
  if (!collection || collection.id !== id) throw new Error('Collection is no longer available.');
  return signedPreview(false, id, field === 'coverUrl' ? 'cover' : 'logo', collection, force);
};

function orderedRootEntries(groups, collections, order) {
  const entries = [
    ...groups.map((item) => ({ type: 'group', id: item.id, item })),
    ...collections.map((item) => ({ type: 'collection', id: item.id, item }))
  ];
  const positions = new Map(order.map((entry, index) => [`${entry.type}:${entry.id}`, index]));
  return entries.sort((a, b) => (positions.get(`${a.type}:${a.id}`) ?? Infinity) - (positions.get(`${b.type}:${b.id}`) ?? Infinity));
}

function searchControl(input, onChange) {
  const clear = h('button', { type: 'button', class: 'search-clear', 'aria-label': 'Clear search', hidden: !input.value,
    onClick: () => { input.value = ''; update(); input.focus(); } }, '×');
  const update = () => { clear.hidden = !input.value; onChange(input.value); };
  input.addEventListener('input', update);
  return h('div', { class: 'search' }, icon('search'), input, clear);
}

function collectionLocation(collection, groups) {
  const group = groups.find((entry) => entry.id === collection.groupId);
  return group ? `Group: ${group.name}` : 'Collections';
}

function collectionSearchResults(query, model, isGuest, fromExplorer = false) {
  const match = (text) => text.toLowerCase().includes(query);
  const collections = model.collections.filter((item) => match(item.name));
  const groups = model.groups.filter((item) => match(item.name));
  return orderedRootEntries(groups, collections, model.rootOrder).map((entry) => {
    if (entry.type === 'collection') return isGuest
      ? guestCollectionCard(entry.item, true)
      : collectionCard(entry.item, false, true);
    if (isGuest) return guestGroupCard(entry.item, true);
    return groupCard(entry.item, false, true, fromExplorer ? () => {
      state.groupId = entry.id;
      state.query = '';
      go('collections');
    } : undefined);
  });
}

function explorerCollectionSearch(model, isGuest, content) {
  const input = h('input', { type: 'text', placeholder: 'Search collections and groups', 'aria-label': 'Search collections and groups', value: '' });
  const results = h('div', { class: 'cards', hidden: true });
  const control = searchControl(input, (value) => {
    const query = value.trim().toLowerCase();
    content.hidden = Boolean(query);
    results.hidden = !query;
    if (!query) { results.replaceChildren(); return; }
    const cards = collectionSearchResults(query, model, isGuest, true);
    results.replaceChildren(...(cards.length ? cards :
      [h('div', { class: 'empty', style: 'grid-column:1/-1' }, h('h3', {}, 'No matching results'))]));
  });
  return [h('div', { class: 'explorer-global-search' }, control), results, content];
}

function orderedGroupCollections(rows, sort = 'name') {
  return sort === 'manual' ? rows : [...rows].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id));
}

function groupSortControl(model, redraw) {
  const select = h('select', { 'aria-label': 'Sort Collections' },
    h('option', { value: 'name' }, 'Name (A–Z)'), h('option', { value: 'manual' }, 'Manual order'));
  select.value = model.groupSort || 'name';
  select.addEventListener('change', () => { model.groupSort = select.value; redraw(); });
  return select;
}

function renderCollections(title = 'Prime Line DAM', subtitle = 'Digital Asset Management') {
  const group = state.groups.find((entry) => entry.id === state.groupId);
  const root = () => { state.groupId = null; state.query = ''; renderCollections(); };
  const search = h('input', { type: 'text', placeholder: 'Search collections and groups', value: state.query });
  const grid = h('div', { class: 'cards' });
  const draw = () => {
    const query = state.query.trim().toLowerCase();
    if (query) {
      const cards = collectionSearchResults(query, state, false);
      grid.replaceChildren(...(cards.length ? cards : [h('div', { class: 'empty', style: 'grid-column:1/-1' },
        h('h3', {}, 'No matching results'), h('p', {}, 'Try a different search.'))]));
      return;
    }
    const rows = state.collections.filter((c) =>
      group ? c.groupId === group.id : !c.groupId || !state.groups.some((g) => g.id === c.groupId));
    const groups = group ? [] : state.groups;
    if (!rows.length && !groups.length) {
      grid.replaceChildren(h('div', { class: 'empty', style: 'grid-column:1/-1' },
        h('h3', {}, query ? 'No matching results' : 'No Collections yet'),
        h('p', {}, query ? 'Try a different search.' : 'Create a Collection to start uploading assets.')));
      return;
    }
    if (group) grid.replaceChildren(...orderedGroupCollections(rows, state.groupSort).map((collection) => collectionCard(collection, !query)));
    else grid.replaceChildren(...orderedRootEntries(groups, rows, state.rootOrder).map((entry) =>
      entry.type === 'group' ? groupCard(entry.item, !query) : collectionCard(entry.item, !query)));
  };
  mainEl.replaceChildren(
    h('div', { class: 'head' },
      h('div', { class: 'grow title' }, h('h1', {}, group ? group.name : title), h('p', {}, group ? group.description || 'Collection Group' : subtitle)),
      searchControl(search, (value) => { state.query = value; draw(); }),
      h('button', { class: 'admin-chip', onClick: () => go('settings') }, h('span', { class: 'avatar' }, 'PL'), 'Prime Line Admin')),
    ...(group ? [navigationBar([{ name: 'Collections', open: root }, { name: group.name, open: () => renderCollections() }])] : []),
    h('div', { class: 'actions bar-actions' },
      !group ? h('button', { class: 'btn', onClick: () => openGroupModal() }, icon('plus'), 'New Group') : null,
      h('button', { class: 'btn primary', onClick: () => openCollectionModal() }, icon('plus'), 'New Collection'),
      group ? groupSortControl(state, draw) : null),
    ...(!group ? [h('p', { class: 'drag-hint', hidden: true }, 'Drop on a Group to move a Collection; use card edges to reorder.')] : []),
    ...(group ? [collectionDropTargets(group.id)] : []),
    grid);
  draw();
}

function groupCard(group, canReorder, showLocation = false, onOpen) {
  const menu = h('div', { class: 'card-menu' });
  menu.append(h('button', { class: 'icon-btn', 'aria-label': 'Group options', onClick: (event) => {
    event.stopPropagation();
    const existing = menu.querySelector('.menu');
    closeMenus();
    if (existing) return;
    menu.append(h('div', { class: 'menu' },
      h('button', { onClick: () => openGroupModal(group) }, icon('edit'), 'Edit'),
      h('button', { class: 'danger', onClick: () => deleteGroup(group) }, icon('trash'), 'Delete')));
  } }, icon('more')));
  const count = state.collections.filter((collection) => collection.groupId === group.id).length;
  const card = h('article', { class: 'card', draggable: canReorder ? 'true' : null, 'data-id': group.id },
    menu, groupCover(group),
    h('div', { class: 'card-body' }, h('h3', { title: group.name }, group.name),
      showLocation ? h('p', { class: 'search-location' }, 'Collections') : null,
      h('div', { class: 'card-meta' }, h('span', {}, `${count} Collections`),
        h('button', { class: 'btn small open', onClick: onOpen || (() => { state.groupId = group.id; state.query = ''; renderCollections(); }) }, icon('folder'), 'Open Group'))));
  if (canReorder) wireReorder(card, 'group');
  return card;
}

function parseHexColor(value) {
  const hex = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) return `#${[...hex].map((digit) => digit + digit).join('').toLowerCase()}`;
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

function groupCover(group) {
  const color = parseHexColor(group.backgroundColor || '') || '#ffffff';
  const cover = h('div', { class: 'card-cover group-cover', style: `background:${color}` });
  if (group.image) thumbnailImage(cover, async () => group.image, group.image);
  else cover.append(h('div', { class: 'ph' }, icon('image')));
  return cover;
}

function openGroupModal(group = null) {
  const createId = group ? undefined : crypto.randomUUID();
  const name = h('input', { type: 'text', maxlength: '120', value: group?.name || '', placeholder: 'e.g. Poma Rosa' });
  const description = h('textarea', { maxlength: '2000', placeholder: 'Optional' }, group?.description || '');
  const originalColor = parseHexColor(group?.backgroundColor || '') || '#ffffff';
  let backgroundColor = originalColor;
  let imageUrl = group?.image || null;
  const preview = h('div', { class: 'group-preview', 'aria-label': 'Group card preview' });
  const drawPreview = () => preview.replaceChildren(groupCover({ image: imageUrl, backgroundColor }));
  const image = createPasteZone({ label: 'Group Image', maxDimension: 800, existingUrl: imageUrl,
    onChange: (url) => { imageUrl = url; drawPreview(); } });
  const picker = h('input', { type: 'color', value: backgroundColor, 'aria-label': 'Background color picker' });
  const hex = h('input', { type: 'text', value: backgroundColor, maxlength: '7', 'aria-label': 'Background color HEX', spellcheck: 'false' });
  const error = h('span', { class: 'color-error', hidden: true }, 'Enter a valid HEX color.');
  const applyColor = (value) => {
    const color = parseHexColor(value);
    error.hidden = Boolean(color);
    hex.setAttribute('aria-invalid', color ? 'false' : 'true');
    if (!color) return false;
    backgroundColor = color;
    picker.value = color;
    drawPreview();
    return true;
  };
  picker.addEventListener('input', () => { hex.value = picker.value; applyColor(hex.value); });
  hex.addEventListener('input', () => applyColor(hex.value));
  const reset = h('button', { class: 'btn small', type: 'button', onClick: () => { hex.value = originalColor; applyColor(hex.value); } }, 'Reset color');
  const eyedropper = typeof window.EyeDropper === 'function' ? h('button', {
    class: 'btn small', type: 'button', onClick: guard(async () => {
      try {
        const result = await new window.EyeDropper().open();
        hex.value = result.sRGBHex;
        applyColor(hex.value);
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
      }
    })
  }, 'Eyedropper') : null;
  drawPreview();
  const save = h('button', { class: 'btn primary' }, group ? 'Save changes' : 'Create Group');
  const dialog = openModal({
    title: group ? 'Edit Group' : 'New Group',
    onClose: () => image.dispose(),
    body: h('div', { class: 'modal-b' },
      h('label', { class: 'field' }, h('span', {}, 'Name'), name),
      h('label', { class: 'field' }, h('span', {}, 'Description'), description), image.el,
      h('div', { class: 'field' }, h('span', {}, 'Background Color'),
        h('div', { class: 'color-controls' }, picker, hex, eyedropper, reset), error,
        eyedropper ? h('span', { class: 'hint' }, 'Use the eyedropper to select a color from the image preview.') : null),
      preview),
    footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'), save)
  });
  activeZone = image;
  name.focus();
  save.addEventListener('click', guard(async () => {
    if (!name.value.trim()) { toast('Name is required.', true); name.focus(); return; }
    if (!applyColor(hex.value)) { hex.focus(); return; }
    save.disabled = true;
    try {
      let imageData;
      if (image.blob) {
        if (image.blob.size > 256 * 1024) throw new Error('Group image is too large. Please use a simpler image.');
        imageData = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Group image could not be read.'));
          reader.readAsDataURL(image.blob);
        });
      } else if (image.cleared) imageData = null;
      await api('group.save', { id: group?.id, createId, name: name.value, description: description.value, image: imageData, backgroundColor });
      await refreshCollections();
      dialog.close();
      go(state.view);
      toast(group ? 'Group updated.' : 'Group created.');
    } finally {
      save.disabled = false;
    }
  }));
}

async function deleteGroup(group) {
  const ok = await confirmBox({ title: 'Delete Group',
    message: `Delete "${group.name}"? Its Collections will return to the main level. Their files will not be deleted.` });
  if (!ok) return;
  await guard(async () => {
    await api('group.delete', { id: group.id });
    await refreshCollections();
    go(state.view);
    toast('Group deleted. Collections returned to the main level.');
  })();
}

function collectionCard(collection, canReorder, showLocation = false) {
  const cover = collectionImages(collection, (field, force) => refreshAdminImage(collection.id, field, force), 'card-cover collection-images');

  const menu = h('div', { class: 'card-menu' });
  const toggle = h('button', { class: 'icon-btn', 'aria-label': 'Collection options', onClick: (event) => {
    event.stopPropagation();
    const existing = menu.querySelector('.menu');
    closeMenus();
    if (existing) return;
    const item = (ic, label, fn, danger) => h('button', { class: danger ? 'danger' : '', onClick: (e) => { e.stopPropagation(); closeMenus(); fn(); } }, icon(ic), label);
    menu.append(h('div', { class: 'menu' },
      item('edit', 'Edit', () => openCollectionModal(collection)),
      item('move', 'Move to Group', () => openMoveToGroup(collection)),
      item(collection.status === 'published' ? 'eyeoff' : 'eye', collection.status === 'published' ? 'Hide (Draft)' : 'Publish', guard(async () => {
        await api('collection.save', { id: collection.id, status: collection.status === 'published' ? 'draft' : 'published' });
        await refreshCollections();
        go(state.view);
      })),
      item('trash', 'Delete', () => deleteCollection(collection), true)));
  } }, icon('more'));
  menu.append(toggle);

  const card = h('article', { class: 'card', draggable: canReorder ? 'true' : null, 'data-id': collection.id },
    h('div', { class: 'card-flags' }, collection.status === 'published' ? null : h('span', { class: 'badge draft' }, 'Draft')),
    menu, cover,
    h('div', { class: 'card-body' },
      h('h3', { title: collection.name }, collection.name),
      showLocation ? h('p', { class: 'search-location' }, collectionLocation(collection, state.groups)) : null,
      h('div', { class: 'card-meta' },
        h('span', { class: 'fc' }, icon('image'), `${collection.fileCount} Files · ${fmtBytes(collection.totalBytes)}`),
        h('button', { class: 'btn small open', onClick: () => openExplorer(collection) }, icon('folder'), 'Open'))));
  if (canReorder) wireReorder(card);
  return card;
}

const closeMenus = () => document.querySelectorAll('.menu').forEach((el) => el.remove());
document.addEventListener('click', closeMenus);

let dragId = null;
let dragType = null;
function clearDragHighlights() {
  document.querySelectorAll('.drop-group, .reorder-before, .reorder-after').forEach((el) =>
    el.classList.remove('drop-group', 'reorder-before', 'reorder-after'));
}

async function moveCollection(collectionId, groupId) {
  const collection = state.collections.find((entry) => entry.id === collectionId);
  if (!collection || (collection.groupId || null) === groupId) return;
  await api('collection.move', { id: collectionId, groupId });
  await refreshCollections();
  renderCollections();
  toast('Collection moved.');
}

function openMoveToGroup(collection) {
  const select = h('select', {}, h('option', { value: '' }, 'Main level'),
    state.groups.map((group) => h('option', { value: group.id }, group.name)));
  select.value = collection.groupId || '';
  const move = h('button', { class: 'btn primary' }, 'Move');
  const dialog = openModal({ title: 'Move to Group',
    body: h('div', { class: 'modal-b' }, h('label', { class: 'field' }, h('span', {}, 'Destination'), select)),
    footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'), move) });
  move.addEventListener('click', guard(async () => {
    move.disabled = true;
    try { await moveCollection(collection.id, select.value || null); dialog.close(); }
    finally { move.disabled = false; }
  }));
}

function collectionDropTargets(currentGroupId) {
  const targets = [{ id: null, name: 'Main level' }, ...state.groups.filter((group) => group.id !== currentGroupId)];
  return h('div', { class: 'collection-drop-targets', hidden: true },
    h('span', {}, 'Move Collection to:'),
    targets.map((target) => h('div', {
      class: 'collection-drop-target',
      onDragover: (event) => {
        if (dragType !== 'collection' || !dragId) return;
        event.preventDefault();
        event.currentTarget.classList.add('drop-group');
      },
      onDragleave: (event) => event.currentTarget.classList.remove('drop-group'),
      onDrop: guard(async (event) => {
        event.preventDefault();
        event.currentTarget.classList.remove('drop-group');
        if (dragType === 'collection' && dragId) await moveCollection(dragId, target.id);
      })
    }, target.name)));
}

function wireReorder(card, type = 'collection') {
  card.addEventListener('dragstart', (event) => {
    dragId = card.dataset.id; dragType = type; card.classList.add('dragging');
    const targets = document.querySelector('.collection-drop-targets');
    if (targets && type === 'collection') targets.hidden = false;
    const hint = document.querySelector('.drag-hint');
    if (hint) hint.hidden = false;
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', dragId);
  });
  card.addEventListener('dragend', () => {
    dragId = null; dragType = null; card.classList.remove('dragging'); clearDragHighlights();
    const targets = document.querySelector('.collection-drop-targets');
    if (targets) targets.hidden = true;
    const hint = document.querySelector('.drag-hint');
    if (hint) hint.hidden = true;
  });
  const dropKind = (event) => {
    const rect = card.getBoundingClientRect();
    const position = (event.clientX - rect.left) / rect.width;
    if (type === 'group' && dragType === 'collection' && position >= 0.25 && position <= 0.75) return 'group';
    return position < 0.5 ? 'before' : 'after';
  };
  card.addEventListener('dragover', (event) => {
    if (!dragId || (dragId === card.dataset.id && dragType === type)) return;
    event.preventDefault();
    clearDragHighlights();
    card.classList.add(dropKind(event) === 'group' ? 'drop-group' : `reorder-${dropKind(event)}`);
  });
  card.addEventListener('dragleave', () => card.classList.remove('drop-group', 'reorder-before', 'reorder-after'));
  card.addEventListener('drop', guard(async (event) => {
    event.preventDefault();
    clearDragHighlights();
    if (!dragId || (dragId === card.dataset.id && dragType === type)) return;
    const kind = dropKind(event);
    if (kind === 'group') { await moveCollection(dragId, card.dataset.id); return; }
    if (state.groupId) {
      if (dragType !== 'collection' || type !== 'collection') return;
      const ids = orderedGroupCollections(state.collections.filter((entry) => entry.groupId === state.groupId), state.groupSort).map((entry) => entry.id);
      const source = ids.indexOf(dragId);
      if (source < 0 || !ids.includes(card.dataset.id)) return;
      ids.splice(source, 1);
      ids.splice(ids.indexOf(card.dataset.id) + (kind === 'after' ? 1 : 0), 0, dragId);
      await api('collection.reorder', { ids });
      state.groupSort = 'manual';
    } else {
      const groups = state.groups;
      const groupIds = new Set(groups.map((group) => group.id));
      const collections = state.collections.filter((entry) => !groupIds.has(entry.groupId));
      const entries = orderedRootEntries(groups, collections, state.rootOrder).map(({ type: entryType, id }) => ({ type: entryType, id }));
      const index = entries.findIndex((entry) => entry.type === dragType && entry.id === dragId);
      if (index < 0) return;
      const [moved] = entries.splice(index, 1);
      const target = entries.findIndex((entry) => entry.type === type && entry.id === card.dataset.id);
      if (target < 0) return;
      entries.splice(target + (kind === 'after' ? 1 : 0), 0, moved);
      await api('layout.reorder', { entries });
    }
    await refreshCollections();
    renderCollections();
  }));
}

const openCollectionModal = guard(async (collection = null) => {
  const editing = Boolean(collection);
  if (editing) {
    await Promise.all(['cover', 'logo'].map(async (kind) => {
      if (collection[`${kind}Available`]) collection[`${kind}Url`] = await refreshAdminImage(collection.id, `${kind}Url`);
    }));
  }
  const createId = editing ? undefined : crypto.randomUUID();
  const previewIds = { cover: crypto.randomUUID(), logo: crypto.randomUUID() };
  const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
  const name = h('input', { type: 'text', maxlength: '120', value: collection?.name || '', placeholder: 'e.g. Delizia Olive Oil — Label 2026' });
  const category = h('input', { type: 'text', maxlength: '60', list: 'dam-cats', value: collection?.category || '', placeholder: 'Optional' });
  const datalist = h('datalist', { id: 'dam-cats' }, state.settings.categories.map((c) => h('option', { value: c })));
  const description = h('textarea', { maxlength: '2000', placeholder: 'Visible to authorized visitors' }, collection?.description || '');
  const groupSelect = h('select', {}, h('option', { value: '' }, 'Main level'),
    state.groups.map((group) => h('option', { value: group.id }, group.name)));
  groupSelect.value = collection?.groupId || (!editing ? state.groupId : '') || '';
  const status = h('select', {}, h('option', { value: 'draft' }, 'Draft — only visible to me'), h('option', { value: 'published' }, 'Published'));
  status.value = collection?.status || 'draft';
  const internal = h('textarea', { maxlength: '5000', placeholder: 'Private. Never shown to visitors.' }, collection?.internalNote || '');
  const shared = h('textarea', { maxlength: '5000', placeholder: 'Shown to authorized visitors' }, collection?.sharedNote || '');
  const cover = createPasteZone({ label: 'Cover Image', maxDimension: 1600, existingUrl: collection?.coverUrl });
  const logo = createPasteZone({ label: 'Logo / Artwork Preview', maxDimension: 800, existingUrl: collection?.logoUrl });
  const save = h('button', { class: 'btn primary' }, editing ? 'Save changes' : 'Create Collection');

  const dialog = openModal({
    title: editing ? 'Edit Collection' : 'New Collection',
    body: h('div', { class: 'modal-b' },
      field('Name', name),
      h('div', { class: 'hint' }, 'Only the name is required. Everything else can be added later.'),
      h('div', { class: 'two' }, field('Category', category), field('Status', status)),
      datalist,
      field('Description', description),
      field('Collection Group', groupSelect),
      h('div', { class: 'two' }, cover.el, logo.el),
      h('div', { class: 'two' }, field('Internal notes', internal), field('Shared notes', shared))),
    footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'), save)
  });
  name.focus();
  save.addEventListener('click', guard(async () => {
    if (!name.value.trim()) { toast('Name is required.', true); name.focus(); return; }
    save.disabled = true;
    save.textContent = 'Saving…';
    try {
      const { collection: saved } = await api('collection.save', {
        id: collection?.id, createId, name: name.value, category: category.value, description: description.value,
        status: status.value, internalNote: internal.value, sharedNote: shared.value, groupId: groupSelect.value || null
      });
      for (const [kind, zone] of [['cover', cover], ['logo', logo]]) {
        if (zone.blob) {
          const blob = zone.blob;
          await uploadPreview(blob, saved.id, kind, undefined, previewIds[kind]);
          zone.markSaved(blob);
          previewIds[kind] = crypto.randomUUID();
        }
        else if (zone.cleared) await api('preview.commit', { collectionId: saved.id, kind, clear: true });
      }
      dialog.close();
      await refreshCollections();
      go(state.view);
      toast(editing ? 'Collection updated.' : 'Collection created.');
    } catch (error) {
      save.disabled = false;
      save.textContent = editing ? 'Save changes' : 'Create Collection';
      if (dialog.modal.isConnected && !(error instanceof AuthError)) {
        try {
          await refreshCollections();
          go(state.view);
        } catch (refreshError) {
          if (!(refreshError instanceof AuthError)) toast(`Could not refresh Collections: ${refreshError.message}`, true);
        }
      }
      throw error;
    }
  }));
});

async function deleteCollection(collection) {
  const ok = await confirmBox({
    title: 'Delete Collection',
    message: `Permanently delete "${collection.name}" with ${collection.fileCount} files? The files are also removed from storage. This cannot be undone.`
  });
  if (!ok) return;
  await guard(async () => {
    await api('collection.delete', { id: collection.id });
    if (state.collection?.id === collection.id) state.collection = null;
    await refreshCollections();
    go(state.view);
    toast('Collection deleted.');
  })();
}

/* ---------- Explorer ---------- */
async function openExplorer(collection) {
  state.collection = collection;
  state.groupId = state.groups.some((group) => group.id === collection.groupId) ? collection.groupId : null;
  state.parentId = null;
  state.selected.clear();
  state.search = '';
  state.view = 'explorer';
  setActiveNav();
  if (!await guard(() => loadItems(true))() || state.collection?.id !== collection.id || state.view !== 'explorer') return;
  renderExplorer();
  window.scrollTo(0, 0);
}

async function loadItems(logVisit = false) {
  const collectionId = state.collection.id;
  const data = await collectionAssets(false, collectionId, logVisit);
  if (state.collection?.id !== collectionId) return false;
  state.items = data.items;
  state.collection = { ...state.collection, ...data.collection };
  for (const item of data.items) scheduleAutomaticPreview(data.collection.id, item);
  return true;
}

const itemById = (id) => state.items.find((item) => item.id === id);

function breadcrumbTrail() {
  const trail = [];
  for (let id = state.parentId; id; id = itemById(id)?.parentId) {
    const item = itemById(id);
    if (!item) break;
    trail.unshift(item);
  }
  return trail;
}

function visibleItems() {
  const query = state.search.trim().toLowerCase();
  const rows = query
    ? state.items.filter((item) => item.name.toLowerCase().includes(query))
    : state.items.filter((item) => (item.parentId || null) === state.parentId);
  return rows.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'folder' ? -1 : 1));
}

function selectionControls(rows, selected, key, redraw, download, extra = []) {
  const all = h('input', { type: 'checkbox', checked: rows.length > 0 && rows.every((row) => selected.has(key(row))),
    disabled: !rows.length, 'aria-label': 'Select all' });
  all.indeterminate = rows.some((row) => selected.has(key(row))) && !all.checked;
  all.addEventListener('change', () => {
    rows.forEach((row) => all.checked ? selected.add(key(row)) : selected.delete(key(row)));
    redraw();
  });
  const chosen = rows.filter((row) => selected.has(key(row)));
  return h('div', { class: 'selbar selection-controls' },
    h('label', {}, all, ' Select All'),
    h('span', {}, `${selected.size} selected`),
    selected.size ? h('button', { class: 'btn small', onClick: () => { selected.clear(); redraw(); } }, 'Deselect All') : null,
    selected.size ? h('button', { class: 'btn small', onClick: () => download(chosen) }, icon('download'), 'Download Selected') : null,
    ...extra);
}

function artworkPackages(items, download) {
  const packages = items.filter((item) => item.type === 'file' && extOf(item.name) === 'zip' && item.completeArtworkPackage);
  if (!packages.length) return null;
  return h('section', { class: 'panel artwork-packages', 'aria-label': 'Complete Artwork Packages' },
    packages.map((item) => h('div', { class: 'artwork-package' },
      fileBadge(item, true),
      h('div', { class: 'artwork-package-info' }, h('b', {}, 'Complete Artwork Package'),
        h('span', {}, `${item.name} · ${fmtBytes(item.size)}`)),
      h('button', { class: 'btn small', onClick: () => download(item) }, icon('download'), 'Download'))));
}

function renderExplorer() {
  const collection = state.collection;
  if (!collection) { go('collections'); return; }
  const search = h('input', { type: 'text', placeholder: 'Search files', value: state.search });
  const fileSearch = searchControl(search, (value) => { state.search = value; state.selected.clear(); renderItems(); });

  const modeButton = (mode, ic, label) => h('button', {
    class: state.mode === mode ? 'on' : '', 'aria-label': label,
    onClick: () => { state.mode = mode; localStorage.setItem('dam-mode', mode); renderExplorer(); }
  }, icon(ic));

  const pickFiles = h('input', { type: 'file', multiple: true, hidden: true });
  pickFiles.addEventListener('change', () => { enqueueFiles([...pickFiles.files].map((file) => ({ file, dir: '' }))); pickFiles.value = ''; });
  const pickFolder = h('input', { type: 'file', multiple: true, hidden: true, webkitdirectory: true });
  pickFolder.addEventListener('change', () => {
    enqueueFiles([...pickFolder.files].map((file) => {
      const parts = (file.webkitRelativePath || file.name).split('/');
      return { file, dir: parts.slice(0, -1).join('/') };
    }));
    pickFolder.value = '';
  });

  const trail = breadcrumbTrail();
  const group = state.groups.find((entry) => entry.id === collection.groupId);
  const showLevel = (groupId) => { state.groupId = groupId; state.query = ''; go('collections'); };
  const steps = [{ name: 'Collections', open: () => showLevel(null) }];
  if (group) steps.push({ name: group.name, open: () => showLevel(group.id) });
  steps.push({ name: collection.name, open: () => navigate(null) },
    ...trail.map((folder) => ({ name: folder.name, open: () => navigate(folder.id) })));

  const uploadOptions = h('div', { style: 'position:relative' });
  uploadOptions.append(h('button', { class: 'btn primary', 'aria-haspopup': 'true', onClick: (event) => {
    event.stopPropagation();
    const existing = uploadOptions.querySelector('.menu');
    closeMenus();
    if (existing) return;
    uploadOptions.append(h('div', { class: 'menu' },
      h('button', { onClick: () => pickFiles.click() }, icon('upload'), 'Upload Files'),
      h('button', { onClick: () => pickFolder.click() }, icon('folder'), 'Upload Folder')));
  } }, icon('upload'), 'Upload Assets'));

  const toolbar = h('div', { class: 'toolbar' },
    fileSearch,
    h('div', { class: 'seg' }, modeButton('grid', 'grid', 'Grid view'), modeButton('list', 'list', 'List view')),
    h('button', { class: 'btn', onClick: newFolder }, icon('folderplus'), 'New Folder'),
    uploadOptions,
    pickFiles, pickFolder);

  const body = h('div', { class: 'drop', id: 'drop' });
  const selbar = h('div', { id: 'selbar' });
  const panel = h('div', { class: 'panel explorer-files' }, toolbar, selbar, body,
    h('div', { class: 'upload-drop-hint' }, 'Drag & drop files or folders here'));
  const workspace = h('div', { class: 'explorer-workspace' },
    state.parentId === null ? artworkPackages(state.items, (item) => downloadItems([item])) : null,
    panel);

  workspace.addEventListener('dragenter', (event) => { if (hasFiles(event)) body.classList.add('over'); });
  workspace.addEventListener('dragleave', (event) => { if (!workspace.contains(event.relatedTarget)) body.classList.remove('over'); });
  workspace.addEventListener('dragover', (event) => {
    if (hasFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; body.classList.add('over'); }
  });
  workspace.addEventListener('drop', guard(async (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    body.classList.remove('over');
    const destination = { collectionId: collection.id, parentId: state.parentId };
    const dropped = await collectDropped(event.dataTransfer);
    await enqueueFiles(dropped.files, dropped.dirs, destination);
  }));

  const explorerContent = h('div', {},
    navigationBar(steps),
    h('div', { class: 'explorer-layout' },
      collectionSidebar(collection, (field, force) => refreshAdminImage(collection.id, field, force), () => openCollectionModal(collection)),
      workspace));
  mainEl.replaceChildren(...explorerCollectionSearch(state, false, explorerContent));
  renderItems();
}

const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');

function navigate(parentId) {
  state.parentId = parentId;
  state.search = '';
  state.selected.clear();
  renderExplorer();
}

function renderItems() {
  const body = document.getElementById('drop');
  if (!body) return;
  const rows = visibleItems();
  updateSelbar(rows.filter((item) => (item.parentId || null) === state.parentId));
  if (!rows.length) {
    body.replaceChildren(h('div', { class: 'empty' },
      h('h3', {}, state.search ? 'No matching files' : 'This folder is empty'),
      h('p', {}, state.search ? 'Try a different search.' : 'Drag and drop files or folders here, or use the Upload buttons.')));
    return;
  }
  const toggle = (id, on) => { if (on) state.selected.add(id); else state.selected.delete(id); renderItems(); };
  const open = (item) => (item.type === 'folder' ? navigate(item.id) : openViewer(item));

  if (state.mode === 'list') {
    body.replaceChildren(h('table', { class: 'list admin-list' },
      h('thead', {}, h('tr', {}, h('th', { style: 'width:32px' }), h('th', {}, 'Name'), h('th', {}, 'Size'), h('th', {}, 'Modified'), h('th', {}))),
      h('tbody', {}, rows.map((item) => {
        const check = h('input', { type: 'checkbox', checked: state.selected.has(item.id),
          disabled: (item.parentId || null) !== state.parentId, 'aria-label': `Select ${item.name}` });
        check.addEventListener('change', () => toggle(item.id, check.checked));
        return h('tr', {},
          h('td', {}, check),
          h('td', {}, h('div', { class: 'nm' },
            item.thumbUrl || item.thumbAvailable ? assetThumbnail(item, false, true) : fileBadge(item, true),
            h('button', { class: 'item-name', onClick: () => open(item) }, item.name))),
          h('td', {}, item.type === 'folder' ? '—' : fmtBytes(item.size)),
          h('td', {}, fmtDate(item.updatedAt)),
          h('td', { class: 'rowact' },
            h('button', { class: 'icon-btn', 'aria-label': `Download ${item.name}`,
              onClick: () => item.type === 'folder' ? downloadFolder(item, state.collection.id, api) : downloadItems([item]) }, icon('download')),
            h('button', { class: 'icon-btn', 'aria-label': 'Rename', onClick: () => renameItem(item) }, icon('edit'))));
      }))));
    return;
  }

  body.replaceChildren(h('div', { class: 'grid' }, rows.map((item) => {
    const check = h('input', { type: 'checkbox', class: 'chk', checked: state.selected.has(item.id),
      disabled: (item.parentId || null) !== state.parentId, 'aria-label': `Select ${item.name}` });
    check.addEventListener('click', (event) => event.stopPropagation());
    check.addEventListener('change', () => toggle(item.id, check.checked));
    const preview = h('div', { class: 'pv' }, item.thumbUrl || item.thumbAvailable ? assetThumbnail(item) : fileBadge(item));
    return h('div', { class: `tile${state.selected.has(item.id) ? ' sel' : ''}`, onClick: () => open(item) },
      check, item.type === 'folder' ? folderDownloadButton(item, state.collection.id, api) : null,
      preview, h('div', { class: 'nm', title: item.name }, item.name),
      h('div', { class: 'sz' }, item.type === 'folder' ? 'Folder' : fmtBytes(item.size)));
  })));
}

function updateSelbar(rows) {
  const bar = document.getElementById('selbar');
  if (!bar) return;
  const selected = [...state.selected].map(itemById).filter(Boolean);
  const extra = selected.length ? [
    selected.length === 1 ? h('button', { class: 'btn small', onClick: () => renameItem(selected[0]) }, icon('edit'), 'Rename') : null,
    h('button', { class: 'btn small', onClick: () => moveItems(selected) }, icon('move'), 'Move'),
    h('button', { class: 'btn small danger', onClick: () => deleteItems(selected) }, icon('trash'), 'Delete')
  ] : [];
  bar.replaceChildren(selectionControls(rows, state.selected, (item) => item.id, renderItems,
    (items) => downloadSelection(items, state.collection.id, api, (item) => downloadItems([item])), extra));
}

const reloadExplorer = async () => {
  await loadItems();
  await refreshCollections();
  if (state.view === 'explorer') renderExplorer();
};

const newFolder = guard(async () => {
  const name = await promptBox({ title: 'New Folder', label: 'Folder name', okLabel: 'Create' });
  if (!name) return;
  await api('folder.ensure', { collectionId: state.collection.id, parentId: state.parentId, paths: [name.replace(/\//g, '-')] });
  await reloadExplorer();
});

const renameItem = guard(async (item) => {
  const name = await promptBox({ title: `Rename ${item.type}`, label: 'New name', value: item.name });
  if (!name || name === item.name) return;
  await api('asset.update', { collectionId: state.collection.id, id: item.id, name });
  await reloadExplorer();
});

const deleteItems = guard(async (items) => {
  const folders = items.filter((item) => item.type === 'folder').length;
  const ok = await confirmBox({
    title: 'Delete permanently',
    message: `Delete ${items.length} item${items.length === 1 ? '' : 's'}${folders ? ' including folder contents' : ''}? Files are also removed from storage. This cannot be undone.`
  });
  if (!ok) return;
  await api('asset.delete', { collectionId: state.collection.id, ids: items.map((item) => item.id) });
  state.selected.clear();
  await reloadExplorer();
  toast('Deleted.');
});

const moveItems = guard(async (items) => {
  const blocked = new Set(items.map((item) => item.id));
  const folders = state.items.filter((item) => item.type === 'folder');
  const pathOf = (folder) => { const names = []; for (let cur = folder; cur; cur = itemById(cur.parentId)) names.unshift(cur.name); return names.join(' / '); };
  const isBlocked = (folder) => { for (let cur = folder; cur; cur = itemById(cur.parentId)) if (blocked.has(cur.id)) return true; return false; };
  const select = h('select', {}, h('option', { value: '' }, `${state.collection.name} (root)`),
    folders.filter((f) => !isBlocked(f)).sort((a, b) => pathOf(a).localeCompare(pathOf(b))).map((f) => h('option', { value: f.id }, pathOf(f))));
  await new Promise((resolve) => {
    const dialog = openModal({
      title: `Move ${items.length} item${items.length === 1 ? '' : 's'}`,
      onClose: resolve,
      body: h('div', { class: 'modal-b' }, h('label', { class: 'field' }, h('span', {}, 'Destination'), select)),
      footer: h('div', { class: 'modal-f' },
        h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onClick: guard(async () => {
          await api('asset.move', { collectionId: state.collection.id, ids: [...blocked], parentId: select.value || null });
          dialog.close();
          state.selected.clear();
          await reloadExplorer();
        }) }, 'Move here'))
    });
  });
});

const downloadItems = guard(async (items) => {
  for (const item of items.filter((entry) => entry.type === 'file')) {
    const { url } = await api('asset.sign', { collectionId: state.collection.id, id: item.id, mode: 'download' });
    const link = h('a', { href: url, download: item.name, rel: 'noopener' });
    document.body.append(link);
    link.click();
    link.remove();
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
});

const folderDownloadButton = (item, collectionId, request) => h('button', {
  class: 'icon-btn folder-download', 'aria-label': `Download ${item.name}`,
  onClick: (event) => { event.stopPropagation(); downloadFolder(item, collectionId, request); }
}, icon('download'));

const MEMORY_ZIP_LIMIT = 64 * 1024 * 1024;
const downloadSelection = (items, collectionId, request, singleDownload) => {
  if (items.length === 1 && items[0].type === 'file') return singleDownload(items[0]);
  return downloadArchive(items, collectionId, request);
};
const downloadFolder = (folder, collectionId, request) => downloadArchive([{ ...folder, type: 'folder' }], collectionId, request);
const downloadArchive = guard(async (items, collectionId, request) => {
  if (!items.length) return;
  const name = items.length === 1 ? items[0].name : 'Selected items';
  let handle;
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: `${name}.zip`,
        types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }]
      });
    } catch (error) {
      if (error.name === 'AbortError') return;
      throw error;
    }
  }
  const controller = new AbortController();
  const progress = h('progress', { max: 1, value: 0, 'aria-label': 'Folder download progress' });
  const status = h('p', {}, 'Preparing folder...');
  const dialog = openModal({
    title: `Download ${name}`,
    onClose: () => controller.abort(),
    body: h('div', { class: 'modal-b' }, status, progress),
    footer: h('div', { class: 'modal-f' },
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'))
  });
  let output;
  let complete = false;
  try {
    const entries = [];
    for (const item of items) {
      if (item.type === 'folder') {
        const manifest = await request('folder.download', { collectionId, id: item.id }, controller.signal);
        entries.push(...manifest.entries);
      } else {
        if (!Number.isSafeInteger(item.size) || item.size < 0) throw new Error(`File size is unavailable: ${item.name}.`);
        entries.push({ id: item.id, type: 'file', path: item.name, size: item.size });
      }
    }
    const manifest = { name, entries };
    const files = manifest.entries.filter((entry) => entry.type === 'file');
    const total = files.reduce((sum, entry) => sum + entry.size, 0);
    if (!handle && total > MEMORY_ZIP_LIMIT) {
      throw new Error('This folder is too large for this browser. Use Chrome or Edge to save it directly to disk.');
    }
    const chunks = [];
    let written = 0;
    output = handle ? await handle.createWritable() : new WritableStream({
      write(chunk) {
        written += chunk.byteLength;
        if (written > MEMORY_ZIP_LIMIT) throw new Error('This folder is too large for this browser. Use Chrome or Edge to save it directly to disk.');
        chunks.push(chunk);
      }
    });
    const writer = new zip.ZipWriter(output, { zip64: true, level: 0, useWebWorkers: false });
    let completedBytes = 0;
    let completedFiles = 0;
    for (const entry of manifest.entries) {
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (entry.type === 'folder') {
        await writer.add(entry.path, null, { directory: true, signal: controller.signal });
        continue;
      }
      status.textContent = `Downloading ${completedFiles + 1} of ${files.length}: ${entry.path}`;
      const { url } = await request('asset.sign', { collectionId, id: entry.id, mode: 'download' }, controller.signal);
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || !response.body) throw new Error(`Could not download ${entry.path}.`);
      let received = 0;
      const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, streamController) {
          received += chunk.byteLength;
          if (received > entry.size) throw new Error(`File size changed: ${entry.path}.`);
          progress.value = total ? (completedBytes + received) / total : 0;
          streamController.enqueue(chunk);
        }
      }));
      await writer.add(entry.path, stream, { signal: controller.signal, zip64: true });
      if (received !== entry.size) throw new Error(`File size changed: ${entry.path}.`);
      completedBytes += received;
      completedFiles += 1;
    }
    status.textContent = 'Finishing ZIP...';
    await writer.close();
    complete = true;
    if (!handle) {
      const url = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
      const link = h('a', { href: url, download: `${manifest.name}.zip` });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    dialog.close();
    toast('Folder download ready.');
  } catch (error) {
    if (!controller.signal.aborted) {
      dialog.close();
      throw error;
    }
  } finally {
    if (output && !complete) {
      try { await output.abort(); }
      catch (error) {
        console.error('Incomplete folder download could not be discarded.', error);
        toast('The incomplete ZIP could not be discarded. Please check the destination file.', true);
      }
    }
  }
});

/* ---------- ZIP Explorer ---------- */
const ZIP_ENTRY_LIMIT = 5000;
const ZIP_DIRECTORY_LIMIT = 8 * 1024 * 1024;
const ZIP_EXTRACT_LIMIT = 256 * 1024 * 1024;

async function boundedBlob(response, limit, signal, label = 'ZIP file') {
  if (!response.ok || !response.body) throw new Error(`The ${label} could not be read.`);
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`The ${label} is too large to open in this browser.`);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error);
    throw error;
  } finally { reader.releaseLock(); }
  return new Blob(chunks, { type: 'application/zip' });
}

async function loadZipArchive(item, collectionId, request, signal, mode = 'view') {
  const { url } = await request('asset.sign', { collectionId, id: item.id, mode }, signal);
  let source = new zip.HttpRangeReader(url, {
    fetch: async (input, options) => {
      const response = await fetch(input, { ...options, signal, credentials: 'omit' });
      const range = response.headers.get('content-range');
      const match = range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
      if (response.status !== 206 || !match || Number(match[3]) !== item.size) {
        await response.body?.cancel();
        throw new Error('Partial ZIP reading is unavailable.');
      }
      return response;
    }
  });
  try {
    await source.init();
  } catch (error) {
    if (signal.aborted) throw error;
    if (!Number.isSafeInteger(item.size) || item.size > MEMORY_ZIP_LIMIT) {
      throw new Error('This ZIP is too large to open without partial download support. Download the original instead.');
    }
    const blob = await boundedBlob(await fetch(url, { signal, credentials: 'omit' }), MEMORY_ZIP_LIMIT, signal);
    if (blob.size !== item.size) throw new Error('The ZIP file changed. Please reopen it.');
    source = new zip.BlobReader(blob);
  }
  return readZipEntries(source, signal);
}

async function readZipEntries(source, signal) {
  const read = source.readUint8Array.bind(source);
  source.readUint8Array = (offset, length) => {
    if (length > ZIP_DIRECTORY_LIMIT) throw new Error('The ZIP directory is too large to explore.');
    return read(offset, length);
  };
  const reader = new zip.ZipReader(source, { useWebWorkers: false, signal });
  const entries = [];
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (entries.length >= ZIP_ENTRY_LIMIT) throw new Error('This ZIP contains too many entries to explore.');
      entries.push(entry);
    }
  } finally { await reader.close(); }
  return entries;
}

function zipTree(entries) {
  const nodes = new Map();
  for (const entry of entries) {
    const raw = entry.filename;
    if (typeof raw !== 'string' || raw.length > 2048 || raw.includes('\\') || raw.startsWith('/')) {
      throw new Error('The ZIP contains an unsupported file path.');
    }
    const parts = raw.replace(/^(?:\.\/)+/, '').replace(/\/$/, '').split('/');
    if (parts.length > 64 || parts.some((part) => !part || part === '.' || part === '..')) {
      throw new Error('The ZIP contains an unsupported file path.');
    }
    if (parts.some((part) => part.toLowerCase() === '__macosx' || part.toLowerCase() === '.ds_store' || part.startsWith('._'))) continue;
    for (let index = 0; index < parts.length; index += 1) {
      const path = parts.slice(0, index + 1).join('/');
      const directory = index < parts.length - 1 || entry.directory;
      const existing = nodes.get(path);
      if (existing && (existing.directory !== directory || (!directory && existing.entry))) {
        throw new Error('The ZIP contains conflicting file paths.');
      }
      if (!existing) nodes.set(path, {
        path, name: parts[index], parent: parts.slice(0, index).join('/'), directory,
        entry: directory ? null : entry
      });
      if (nodes.size > ZIP_ENTRY_LIMIT) throw new Error('This ZIP contains too many entries to explore.');
    }
  }
  return nodes;
}

async function extractZipEntry(entry, output, limit, signal) {
  if (entry.encrypted) throw new Error('Password-protected files cannot be opened here.');
  if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 || entry.uncompressedSize > limit ||
      !Number.isSafeInteger(entry.compressedSize) || entry.compressedSize < 0 || entry.compressedSize > ZIP_EXTRACT_LIMIT) {
    throw new Error('This file is too large to extract here. Download the original ZIP instead.');
  }
  let size = 0;
  const destination = output.getWriter();
  const limited = new WritableStream({
    async write(chunk) {
      size += chunk.byteLength;
      if (size > limit || size > entry.uncompressedSize) throw new Error('The extracted file exceeds its expected size.');
      await destination.write(chunk);
    },
    async close() {
      if (size !== entry.uncompressedSize) throw new Error('The extracted file size is incorrect.');
      await destination.close();
    },
    async abort(error) { await destination.abort(error); }
  });
  try {
    await entry.getData(limited, { signal, checkCrc32: true, useWebWorkers: false });
  } finally { destination.releaseLock(); }
}

async function generateCdrPreview(file, signal) {
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (header.length !== 4 || header[0] !== 0x50 || header[1] !== 0x4b ||
      !((header[2] === 3 && header[3] === 4) || (header[2] === 5 && header[3] === 6))) return null;

  const entries = await readZipEntries(new zip.BlobReader(file), signal);
  const candidates = entries.flatMap((entry) => {
    if (entry.directory || typeof entry.filename !== 'string' || entry.filename.length > 2048 ||
        entry.filename.includes('\\') || entry.filename.startsWith('/')) return [];
    const path = entry.filename.toLowerCase().replace(/^(?:\.\/)+/, '');
    if (path.split('/').some((part) => !part || part === '.' || part === '..')) return [];
    const name = path.split('/').pop();
    if (!/\.(?:png|jpe?g|webp)$/.test(name) ||
        !(/(?:^|\/)(?:previews?|thumbnails?)(?:\/|[^/]*$)/.test(path) ||
          /(?:preview|thumbnail)/.test(name))) return [];
    const rank = /thumbnail/.test(path) ? 0 : /^page(?:[-_ ]*\d+)?(?:[-_. ]|$)/.test(name) ? 2 : 1;
    return [{ entry, rank }];
  }).sort((a, b) => b.rank - a.rank);

  let best = null;
  let total = 0;
  const imageLimit = 8 * 1024 * 1024;
  for (const { entry, rank } of candidates.slice(0, 100)) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (best && rank < best.rank) break;
    if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0 ||
        entry.uncompressedSize > imageLimit || total + entry.uncompressedSize > 32 * 1024 * 1024) continue;
    total += entry.uncompressedSize;
    try {
      const chunks = [];
      await extractZipEntry(entry, new WritableStream({ write(chunk) { chunks.push(chunk); } }), imageLimit, signal);
      const image = await loadImage(new Blob(chunks));
      const pixels = image.naturalWidth * image.naturalHeight;
      if (!pixels || pixels > 16 * 1000 * 1000) continue;
      if (!best || rank > best.rank || (rank === best.rank && pixels > best.pixels)) best = { image, rank, pixels };
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn('CDR preview image could not be read:', error.message);
    }
  }
  return best ? imageToWebp(best.image, 1200, 16 * 1000 * 1000) : null;
}

const openZipExplorer = guard(async (item, isGuest) => {
  const collectionId = isGuest ? guest.collection.id : state.collection.id;
  const request = isGuest ? visitorApi : api;
  const controller = new AbortController();
  const content = h('div', { class: 'modal-b zip-explorer' }, h('p', {}, 'Opening ZIP...'));
  const operation = h('p', { class: 'hint', 'aria-live': 'polite' });
  let previewUrl = null;
  let fontPreview = null;
  let nodes = new Map();
  let folder = '';
  let selected = null;
  let previewController = null;
  let navigation = null;
  const selection = new Set();
  let mode = localStorage.getItem('dam-mode') || 'grid';
  let busy = false;
  const clearPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    fontPreview?.dispose();
    fontPreview = null;
  };
  const dialog = openModal({
    title: item.name, wide: true,
    onClose: () => { controller.abort(); previewController?.abort(); navigation?.close(); clearPreview(); },
    body: content,
    footer: h('div', { class: 'modal-f' },
      !isGuest ? h('button', { class: 'btn', onClick: () => { dialog.close(); openViewer(item, true); } }, 'File details') : null,
      h('button', { class: 'btn', onClick: () => isGuest ? downloadGuestItem(item) : downloadItems([item]) }, icon('download'), 'Download ZIP'),
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close'))
  });

  const currentEntry = async (node, mode, signal = controller.signal) => {
    const entries = await loadZipArchive(item, collectionId, request, signal, mode);
    const entry = entries.find((candidate) => candidate.filename === node.entry.filename && !candidate.directory);
    if (!entry || entry.uncompressedSize !== node.entry.uncompressedSize ||
        entry.compressedSize !== node.entry.compressedSize || entry.signature !== node.entry.signature) {
      throw new Error('The ZIP file changed. Please reopen it.');
    }
    return entry;
  };
  const preview = guard(async (node, stage) => {
    const previewSignal = previewController.signal;
    const isFont = isFontFile(node.name);
    const size = node.entry.uncompressedSize;
    if (!(isFont ? size > 0 && size <= FONT_PREVIEW_MAX_BYTES : canGeneratePreview(node.name, size))) {
      stage.replaceChildren(fileBadge({ type: 'file', name: node.name }), h('p', {}, 'Preview not available for this file.'));
      return;
    }
    stage.replaceChildren(h('p', {}, 'Generating preview...'));
    try {
      const entry = await currentEntry(node, 'view', previewSignal);
      const chunks = [];
      const output = new WritableStream({ write(chunk) { chunks.push(chunk); } });
      await extractZipEntry(entry, output, isFont ? FONT_PREVIEW_MAX_BYTES : PREVIEW_MAX_BYTES, previewSignal);
      if (previewSignal.aborted || selected !== node) return;
      if (isFont) {
        fontPreview = createFontPreview({ type: 'file', name: node.name, size }, stage);
        await fontPreview.show(() => new Blob(chunks).arrayBuffer());
        return;
      }
      const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' };
      const file = new File(chunks, node.name, { type: types[extOf(node.name)] || 'application/octet-stream' });
      const result = await generatePreview(file, previewSignal);
      if (previewSignal.aborted || selected !== node) return;
      if (!result) {
        stage.replaceChildren(fileBadge({ type: 'file', name: node.name }), h('p', {}, 'Preview not available for this file.'));
      } else {
        clearPreview();
        previewUrl = URL.createObjectURL(result);
        stage.replaceChildren(h('img', { src: previewUrl, alt: node.name }));
      }
    } catch (error) {
      if (!previewSignal.aborted) {
        if (selected === node) stage.replaceChildren(fileBadge({ type: 'file', name: node.name }), h('p', {}, 'Preview not available for this file.'));
        throw error;
      }
    }
  });
  const download = guard(async (node) => {
    if (busy) return;
    if (node.entry.uncompressedSize > ZIP_EXTRACT_LIMIT) {
      throw new Error('This file is too large to extract here. Download the original ZIP instead.');
    }
    let handle;
    if (typeof window.showSaveFilePicker === 'function') {
      try { handle = await window.showSaveFilePicker({ suggestedName: node.name }); }
      catch (error) { if (error.name === 'AbortError') return; throw error; }
    }
    const limit = handle ? ZIP_EXTRACT_LIMIT : MEMORY_ZIP_LIMIT;
    if (node.entry.uncompressedSize > limit) {
      throw new Error('This file is too large for this browser. Use Chrome or Edge to save it directly, or download the original ZIP.');
    }
    busy = true;
    operation.textContent = `Extracting ${node.name}...`;
    let output;
    let complete = false;
    try {
      const entry = await currentEntry(node, 'download');
      const chunks = [];
      output = handle ? await handle.createWritable() : new WritableStream({ write(chunk) { chunks.push(chunk); } });
      await extractZipEntry(entry, output, limit, controller.signal);
      complete = true;
      if (!handle) {
        const url = URL.createObjectURL(new Blob(chunks));
        const link = h('a', { href: url, download: node.name });
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      toast('File download ready.');
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      busy = false;
      operation.textContent = '';
      if (output && !complete && !output.locked) {
        try { await output.abort(); }
        catch (error) { console.error('Incomplete file download could not be discarded.', error); toast('Check the destination for an incomplete file.', true); }
      }
    }
  });
  const downloadSelected = guard(async (chosen) => {
    if (busy || !chosen.length) return;
    if (chosen.length === 1 && !chosen[0].directory) return download(chosen[0]);
    const included = [...nodes.values()].filter((node) =>
      chosen.some((root) => node.path === root.path || (root.directory && node.path.startsWith(`${root.path}/`))));
    const files = included.filter((node) => !node.directory);
    const total = files.reduce((sum, node) => sum + node.entry.uncompressedSize, 0);
    if (!Number.isSafeInteger(total) || total > ZIP_EXTRACT_LIMIT ||
        files.some((node) => node.entry.encrypted || !Number.isSafeInteger(node.entry.uncompressedSize) ||
          node.entry.uncompressedSize < 0 || !Number.isSafeInteger(node.entry.compressedSize) ||
          node.entry.compressedSize < 0 || node.entry.compressedSize > ZIP_EXTRACT_LIMIT)) {
      throw new Error('The selected files are encrypted or too large to extract here. Download the original ZIP instead.');
    }
    let handle;
    if (typeof window.showSaveFilePicker === 'function') {
      try { handle = await window.showSaveFilePicker({ suggestedName: 'Selected items.zip',
        types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }] }); }
      catch (error) { if (error.name === 'AbortError') return; throw error; }
    }
    if (controller.signal.aborted) return;
    if (!handle && total > MEMORY_ZIP_LIMIT) throw new Error('The selection is too large for this browser. Use Chrome or Edge to save it directly.');
    busy = true;
    const extraction = new AbortController();
    const cancelExtraction = () => extraction.abort();
    controller.signal.addEventListener('abort', cancelExtraction, { once: true });
    let output;
    let complete = false;
    try {
      operation.textContent = 'Preparing selected files...';
      const entries = await loadZipArchive(item, collectionId, request, controller.signal, 'download');
      zipTree(entries);
      const byName = new Map(entries.filter((entry) => !entry.directory).map((entry) => [entry.filename, entry]));
      const chunks = [];
      let written = 0;
      output = handle ? await handle.createWritable() : new WritableStream({
        write(chunk) {
          written += chunk.byteLength;
          if (written > MEMORY_ZIP_LIMIT) throw new Error('The selection is too large for this browser. Use Chrome or Edge to save it directly.');
          chunks.push(chunk);
        }
      });
      const writer = new zip.ZipWriter(output, { zip64: true, level: 0, useWebWorkers: false });
      for (const node of included) {
        if (extraction.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const path = folder ? node.path.slice(folder.length + 1) : node.path;
        if (node.directory) {
          await writer.add(`${path}/`, null, { directory: true, signal: extraction.signal });
          continue;
        }
        operation.textContent = `Extracting ${path}...`;
        const entry = byName.get(node.entry.filename);
        if (!entry || entry.uncompressedSize !== node.entry.uncompressedSize ||
            entry.compressedSize !== node.entry.compressedSize || entry.signature !== node.entry.signature) {
          throw new Error('The ZIP file changed. Please reopen it.');
        }
        const stream = new TransformStream();
        const tasks = [
          extractZipEntry(entry, stream.writable, ZIP_EXTRACT_LIMIT, extraction.signal),
          writer.add(path, stream.readable, { signal: extraction.signal, zip64: true })
        ];
        try { await Promise.all(tasks); }
        catch (error) {
          extraction.abort();
          await Promise.allSettled(tasks);
          throw error;
        }
      }
      if (extraction.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      await writer.close();
      complete = true;
      if (!handle) {
        const url = URL.createObjectURL(new Blob(chunks, { type: 'application/zip' }));
        const link = h('a', { href: url, download: 'Selected items.zip' });
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      toast('Download ready.');
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      busy = false;
      controller.signal.removeEventListener('abort', cancelExtraction);
      operation.textContent = '';
      if (output && !complete) {
        try {
          if (output.locked) throw new Error('The output stream is still locked.');
          await output.abort();
        } catch (error) {
          console.error('Incomplete ZIP could not be discarded.', error);
          toast('Check the destination for an incomplete file.', true);
        }
      }
    }
  });
  const draw = () => {
    previewController?.abort();
    previewController = null;
    clearPreview();
    const showFolder = (path) => {
      if (!busy) { navigation?.close(); navigation = null; folder = path; selected = null; selection.clear(); draw(); }
    };
    const steps = [{ name: item.name, open: () => showFolder('') }];
    let path = '';
    for (const part of folder ? folder.split('/') : []) {
      path = path ? `${path}/${part}` : part;
      const destination = path;
      steps.push({ name: part, open: () => showFolder(destination) });
    }
    if (selected) steps.push({ name: selected.name, open: () => {} });
    const body = h('div', {});
    if (selected) {
      previewController = new AbortController();
      const stage = h('div', { class: 'stage zip-preview' }, fileBadge({ type: 'file', name: selected.name }));
      const button = h('button', { class: 'btn small', disabled: true, onClick: () => download(selected) }, icon('download'), 'Download file');
      body.append(navigation.frame(stage, selected), h('p', { class: 'hint' }, fmtBytes(selected.entry.uncompressedSize)),
        button);
      preview(selected, stage).finally(() => { button.disabled = false; });
    } else {
      const rows = [...nodes.values()].filter((node) => node.parent === folder)
        .sort((a, b) => a.directory === b.directory ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.directory ? -1 : 1);
      const open = (node) => {
        if (busy) return;
        if (node.directory) showFolder(node.path);
        else {
          selected = node;
          navigation = previewNavigation(rows.filter((row) => !row.directory), node, async (next) => {
            if (busy) return false;
            selected = next; draw();
          });
          draw();
        }
      };
      const check = (node, tile = false) => {
        const input = h('input', { type: 'checkbox', class: tile ? 'chk' : '', checked: selection.has(node.path), 'aria-label': `Select ${node.name}` });
        input.addEventListener('click', (event) => event.stopPropagation());
        input.addEventListener('change', () => { if (input.checked) selection.add(node.path); else selection.delete(node.path); draw(); });
        return input;
      };
      const toggleMode = (next, symbol, label) => h('button', { class: mode === next ? 'on' : '', 'aria-label': label,
        onClick: () => { mode = next; draw(); } }, icon(symbol));
      body.append(selectionControls(rows, selection, (node) => node.path, draw, downloadSelected, [
        h('div', { class: 'seg' }, toggleMode('grid', 'grid', 'Grid view'), toggleMode('list', 'list', 'List view'))
      ]));
      body.append(!rows.length ? h('div', { class: 'empty' }, h('h3', {}, 'This folder is empty')) : mode === 'grid'
        ? h('div', { class: 'grid zip-grid' }, rows.map((node) =>
          h('div', { class: `tile${selection.has(node.path) ? ' sel' : ''}`, onClick: () => open(node) },
            check(node, true), h('div', { class: 'pv' }, fileBadge({ type: node.directory ? 'folder' : 'file', name: node.name })),
            h('div', { class: 'nm', title: node.name }, node.name),
            h('div', { class: 'sz' }, node.directory ? 'Folder' : fmtBytes(node.entry.uncompressedSize)))))
        : h('table', { class: 'list' },
        h('thead', {}, h('tr', {}, h('th', { style: 'width:32px' }), h('th', {}, 'Name'), h('th', {}, 'Size'), h('th', {}))),
        h('tbody', {}, rows.map((node) => h('tr', {},
          h('td', {}, check(node)),
          h('td', {}, h('div', { class: 'nm' }, fileBadge({ type: node.directory ? 'folder' : 'file', name: node.name }, true),
            h('button', { class: 'item-name', onClick: () => open(node) }, node.name))),
          h('td', {}, node.directory ? '—' : fmtBytes(node.entry.uncompressedSize)),
          h('td', { class: 'rowact' }, !node.directory ? h('button', {
            class: 'icon-btn', 'aria-label': `Download ${node.name}`, onClick: () => download(node)
          }, icon('download')) : null))))));
    }
    content.replaceChildren(navigationBar(steps), body, operation);
  };
  try {
    nodes = zipTree(await loadZipArchive(item, collectionId, request, controller.signal));
    if (!controller.signal.aborted) draw();
  } catch (error) {
    if (!controller.signal.aborted) { dialog.close(); throw error; }
  }
});

/* ---------- Viewer ---------- */
async function refreshAssetThumbnail(item, isGuest) {
  const collectionId = isGuest ? guest.collection.id : item.collectionId;
  return signedPreview(isGuest, collectionId, 'thumb', item, true);
}

function assetThumbnail(item, isGuest = false, small = false) {
  const collectionId = isGuest ? guest.collection.id : item.collectionId;
  const button = h('button', { type: 'button', class: `asset-thumb${small ? ' small' : ''}`,
    'aria-label': `Preview ${item.name}`, onClick: (event) => {
      event.stopPropagation();
      if (extOf(item.name) === 'zip') openZipExplorer(item, isGuest);
      else if (isFontFile(item.name)) {
        if (isGuest) openGuestViewer(item);
        else openViewer(item);
      }
      else openAssetLightbox(item, isGuest);
    } });
  thumbnailImage(button, async (force) => {
    const url = await signedPreview(isGuest, collectionId, 'thumb', item, force);
    item.thumbUrl = url;
    return url;
  }, item.thumbUrl);
  return button;
}

const openAssetLightbox = guard(async (item, isGuest) => {
  if (!item.thumbUrl && item.thumbAvailable) {
    const collectionId = isGuest ? guest.collection.id : item.collectionId;
    item.thumbUrl = await signedPreview(isGuest, collectionId, 'thumb', item);
  }
  const image = guestImage(item.thumbUrl, () => refreshAssetThumbnail(item, isGuest));
  image.alt = item.name;
  const stage = h('div', { class: 'asset-lightbox' }, image);
  const zoom = h('input', { type: 'range', min: '100', max: '400', step: '25', value: '100', 'aria-label': 'Preview zoom' });
  const setZoom = () => {
    const baseWidth = Math.min(image.naturalWidth, stage.clientWidth - 32, (window.innerHeight * 0.65) * image.naturalWidth / image.naturalHeight);
    if (baseWidth > 0) image.style.width = `${baseWidth * Number(zoom.value) / 100}px`;
  };
  image.addEventListener('load', setZoom);
  zoom.addEventListener('input', setZoom);
  const session = viewerSession(item, isGuest);
  let dialog;
  dialog = session.display(item.name, session.navigation.frame(stage, item),
    h('div', { class: 'modal-f zoom-controls' },
      h('label', {}, 'Zoom ', zoom), h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close')),
    () => stage.replaceChildren());
});

async function regeneratePsdThumbnail(item) {
  const collectionId = state.collection.id;
  const options = { regenerate: true, sourcePath: item.path, expectedThumbPath: item.thumbPath || null };
  let preview = null;
  if (canGeneratePreview(item.name, item.size)) {
    const { url } = await api('asset.sign', { collectionId, id: item.id, mode: 'view' });
    const response = await fetch(url);
    if (!response.ok) throw new Error('The original file could not be read.');
    const file = new File([await response.blob()], item.name, { type: item.mime });
    preview = await generatePreview(file);
  }
  const result = preview
    ? await uploadPreview(preview, collectionId, 'thumb', item.id, crypto.randomUUID(), options)
    : await api('preview.commit', { collectionId, kind: 'thumb', assetId: item.id, clear: true, ...options });
  if (!result.skipped) previewAttempts.add(`${collectionId}/${item.id}/${item.path}`);
  return { skipped: Boolean(result.skipped), generated: Boolean(preview) };
}

function showAdobeStage(stage, item, url, isGuest = false) {
  const fallback = () => stage.replaceChildren(h('div', { class: 'preview-unavailable' },
    fileBadge(item), h('b', {}, 'Preview not available for this file'),
    h('span', {}, isGuest ? 'Ask an administrator to add a custom thumbnail.' : 'Use Custom Thumbnail'),
    h('p', {}, 'Some Adobe CMYK files cannot be previewed directly in the browser.')));
  if (!url) { fallback(); return; }
  const image = h('img', { src: url, alt: item.name });
  let retried = false;
  image.addEventListener('error', guard(async () => {
    if (!stage.contains(image)) return;
    if (!retried && url === item.thumbUrl) {
      retried = true;
      let refreshed;
      try { refreshed = await refreshAssetThumbnail(item, isGuest); }
      catch (error) { if (stage.contains(image)) fallback(); throw error; }
      if (!stage.contains(image)) return;
      if (refreshed && refreshed !== image.src) { image.src = refreshed; return; }
    }
    fallback();
  }));
  stage.replaceChildren(image);
}

function createFontPreview(item, stage) {
  const controller = new AbortController();
  let disposed = false;
  let font = null;
  const fallback = () => stage.replaceChildren(fileBadge(item), h('p', {}, 'Preview not available for this file.'));
  return {
    async show(load) {
      if (typeof FontFace !== 'function' || !document.fonts ||
          !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > FONT_PREVIEW_MAX_BYTES) {
        fallback();
        return;
      }
      stage.replaceChildren(h('p', {}, 'Loading font...'));
      let data;
      try { data = await load(controller.signal); }
      catch (error) {
        if (!disposed) { fallback(); throw error; }
        return;
      }
      if (disposed) return;
      const family = `dam-font-${crypto.randomUUID()}`;
      try {
        font = await new FontFace(family, data).load();
      } catch (error) {
        console.warn('Font preview is unavailable:', error.message);
        if (!disposed) fallback();
        return;
      }
      if (disposed) { font = null; return; }
      document.fonts.add(font);
      const text = h('textarea', { 'aria-label': 'Custom preview text', placeholder: 'Type your own text', maxlength: '1000' });
      const size = h('input', { type: 'range', min: '12', max: '96', value: '32', 'aria-label': 'Font size' });
      const specimen = h('div', { class: 'font-specimen' },
        h('div', {}, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
        h('div', {}, 'abcdefghijklmnopqrstuvwxyz'),
        h('div', {}, '0123456789'),
        h('div', {}, 'ÁÉÍÓÚÑ áéíóúñ !@#$%&*()_+-= ¿? ¡! €£$'),
        h('div', { class: 'font-custom' }));
      const custom = specimen.children[4];
      specimen.style.fontFamily = `"${family}"`;
      const update = () => { specimen.style.fontSize = `${size.value}px`; custom.textContent = text.value; };
      size.addEventListener('input', update);
      text.addEventListener('input', update);
      update();
      stage.replaceChildren(h('div', { class: 'font-preview' },
        h('label', { class: 'field' }, h('span', {}, 'Custom text'), text),
        h('label', { class: 'font-size-control' }, h('span', {}, 'Font size'), size),
        specimen));
    },
    dispose() {
      disposed = true;
      controller.abort();
      if (font) document.fonts.delete(font);
      font = null;
    }
  };
}

const loadFontFile = async (item, collectionId, request, signal) => {
  const { url } = await request('asset.sign', { collectionId, id: item.id, mode: 'view' }, signal);
  const blob = await boundedBlob(await fetch(url, { signal, credentials: 'omit' }), FONT_PREVIEW_MAX_BYTES, signal, 'font file');
  if (blob.size !== item.size) throw new Error('The font file changed. Please reopen it.');
  return blob.arrayBuffer();
};

function createEmbeddedViewer(item, stage, isGuest) {
  const controller = new AbortController();
  let version = 0;
  let objectUrl = null;
  const set = (url) => {
    version += 1;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    if (!url) {
      if (extOf(item.name) === 'ai') showAdobeStage(stage, item, null, isGuest);
      else stage.replaceChildren(fileBadge(item));
      return;
    }
    const image = h('img', { src: url, alt: item.name });
    const current = version;
    let retried = false;
    image.addEventListener('error', guard(async () => {
      if (current !== version) return;
      if (!retried && url === item.thumbUrl) {
        retried = true;
        let refreshed;
        try { refreshed = await refreshAssetThumbnail(item, isGuest); }
        catch (error) { if (current === version) set(null); throw error; }
        if (current !== version) return;
        if (refreshed && refreshed !== image.src) { image.src = refreshed; return; }
      }
      set(null);
    }));
    stage.replaceChildren(image);
  };
  return {
    set,
    async show(collectionId, request) {
      if (!Number.isSafeInteger(item.size) || item.size <= 0 || item.size > PREVIEW_MAX_BYTES) return;
      const current = version;
      stage.replaceChildren(h('p', {}, 'Generating preview...'));
      try {
        const { url } = await request('asset.sign', { collectionId, id: item.id, mode: 'view' }, controller.signal);
        const label = `${extOf(item.name).toUpperCase()} file`;
        const blob = await boundedBlob(await fetch(url, { signal: controller.signal, credentials: 'omit' }),
          PREVIEW_MAX_BYTES, controller.signal, label);
        if (blob.size !== item.size) throw new Error(`The ${label} changed. Please reopen it.`);
        const preview = await generatePreview(new File([blob], item.name), controller.signal);
        if (controller.signal.aborted || current !== version) return;
        if (!preview) { set(null); return; }
        const resultUrl = URL.createObjectURL(preview);
        set(resultUrl);
        objectUrl = resultUrl;
      } catch (error) {
        if (!controller.signal.aborted && current === version) { set(null); throw error; }
      }
    },
    dispose() {
      controller.abort();
      version += 1;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  };
}

const openViewer = guard(async (item, showDetails = false, session = null) => {
  if (extOf(item.name) === 'zip' && !showDetails) return openZipExplorer(item, false);
  if (!item.thumbUrl && item.thumbAvailable) {
    try { item.thumbUrl = await signedPreview(false, item.collectionId, 'thumb', item); }
    catch (error) { console.warn('Thumbnail could not be loaded:', error.message); toast('Thumbnail could not be loaded.', true); }
  }
  const stage = h('div', { class: 'stage' }, fileBadge(item));
  const isPsd = extOf(item.name) === 'psd';
  const isAdobe = isPsd || extOf(item.name) === 'ai';
  const isCdr = extOf(item.name) === 'cdr';
  const isPdf = !isAdobe && !isCdr && (item.mime === 'application/pdf' || extOf(item.name) === 'pdf');
  const isImage = !isAdobe && !isCdr && BROWSER_IMAGES.test(item.mime || '');
  const fontPreview = isFontFile(item.name) ? createFontPreview(item, stage) : null;
  const embeddedPreview = isCdr || extOf(item.name) === 'ai' ? createEmbeddedViewer(item, stage, false) : null;
  if (embeddedPreview) embeddedPreview.set(item.thumbUrl);
  else if (!fontPreview) {
    if (isAdobe) showAdobeStage(stage, item, item.thumbUrl);
    else if (isImage || isPdf) {
      const { url } = await api('asset.sign', { collectionId: state.collection.id, id: item.id, mode: 'view' });
      stage.replaceChildren(isPdf ? h('iframe', { src: url, title: item.name }) : h('img', { src: url, alt: item.name }));
    } else if (item.thumbUrl) stage.replaceChildren(h('img', { src: item.thumbUrl, alt: item.name }));
  }

  if (session?.closed) { fontPreview?.dispose(); embeddedPreview?.dispose(); return; }
  session = session || viewerSession(item, false);
  const draft = session.drafts.get(item.id);
  const note = h('textarea', { maxlength: '5000' }, draft?.note ?? item.note ?? '');
  const shared = h('textarea', { maxlength: '5000' }, draft?.shared ?? item.sharedNote ?? '');
  const packageCheckbox = extOf(item.name) === 'zip'
    ? h('input', { type: 'checkbox', checked: draft?.completeArtworkPackage ?? Boolean(item.completeArtworkPackage) }) : null;
  const thumb = createPasteZone({ label: 'Custom thumbnail', maxDimension: 1200, existingUrl: item.thumbPath ? item.thumbUrl : null,
    onChange: embeddedPreview?.set || (isAdobe ? (url) => showAdobeStage(stage, item, url) : undefined), draft: draft?.thumb });
  activeZone = thumb;
  const previewId = crypto.randomUUID();
  const replaceInput = h('input', { type: 'file', hidden: true });
  replaceInput.addEventListener('change', () => {
    const file = replaceInput.files[0];
    if (file) { dialog.close(); enqueueFiles([{ file, dir: '', replaceId: item.id }]); }
  });
  const save = h('button', { class: 'btn primary' }, 'Save');
  session.canMove = () => !save.disabled;
  let dialog;
  const viewerBody = h('div', { class: 'viewer' }, session.navigation.frame(stage, item),
      h('div', { class: 'side-info' },
        h('div', { class: 'kv' }, h('span', {}, 'Size'), h('b', {}, fmtBytes(item.size))),
        h('div', { class: 'kv' }, h('span', {}, 'Type'), h('b', {}, item.mime || extOf(item.name).toUpperCase())),
        h('div', { class: 'kv' }, h('span', {}, 'Updated'), h('b', {}, fmtDate(item.updatedAt))),
        h('div', { class: 'actions' },
          extOf(item.name) === 'zip' ? h('button', { class: 'btn small', onClick: () => { dialog.close(); openZipExplorer(item, false); } }, 'Open ZIP') : null,
          h('button', { class: 'btn small', onClick: () => downloadItems([item]) }, icon('download'), 'Download'),
          h('button', { class: 'btn small', onClick: () => { dialog.close(); renameItem(item); } }, icon('edit'), 'Rename'),
          h('button', { class: 'btn small', onClick: () => replaceInput.click() }, icon('swap'), 'Replace'),
          isPsd ? h('button', {
            class: 'btn small', title: 'Replace the current thumbnail with a new PSD preview',
            onClick: guard(async (event) => {
              const button = event.currentTarget;
              button.disabled = true;
              try {
                const result = await regeneratePsdThumbnail(item);
                dialog.close();
                await reloadExplorer();
                toast(result.skipped ? 'Thumbnail changed. Please try again.' : result.generated ? 'Thumbnail regenerated.' : 'No preview available.');
              } finally {
                button.disabled = false;
              }
            })
          }, icon('retry'), 'Regenerate thumbnail') : null,
          isImage ? h('button', { class: 'btn small', onClick: guard(async () => {
            const { url } = await api('asset.sign', { collectionId: state.collection.id, id: item.id, mode: 'view' });
            if (item.size > 40 * 1024 * 1024) throw new Error('This image is too large to use as a cover. Paste a smaller preview instead.');
            const original = await (await fetch(url)).blob();
            await uploadPreview(await optimizeImage(original, 1600), state.collection.id, 'cover');
            await reloadExplorer();
            toast('Cover updated.');
          }) }, icon('image'), 'Set as Cover') : null,
          replaceInput),
        packageCheckbox ? h('label', { class: 'package-option' }, packageCheckbox, 'Complete Artwork Package') : null,
        h('label', { class: 'field' }, h('span', {}, 'Internal note'), note),
        h('label', { class: 'field' }, h('span', {}, 'Shared note'), shared),
        thumb.el));
  const viewerFooter = h('div', { class: 'modal-f' },
      item.thumbPath ? h('button', { class: 'btn danger', onClick: guard(async () => {
        await api('preview.commit', { collectionId: state.collection.id, kind: 'thumb', assetId: item.id, clear: true });
        dialog.close();
        await reloadExplorer();
      }) }, 'Remove thumbnail') : null,
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close'), save);
  dialog = session.display(item.name, viewerBody, viewerFooter, () => {
    session.drafts.set(item.id, { note: note.value, shared: shared.value,
      completeArtworkPackage: packageCheckbox?.checked, thumb: { blob: thumb.blob, cleared: thumb.cleared } });
    thumb.dispose(); fontPreview?.dispose(); embeddedPreview?.dispose(); stage.replaceChildren();
  });
  if (!dialog) return;
  if (fontPreview) guard(() => fontPreview.show((signal) => loadFontFile(item, state.collection.id, api, signal)))();
  if (embeddedPreview && !item.thumbUrl) guard(() => embeddedPreview.show(state.collection.id, api))();
  save.addEventListener('click', guard(async () => {
    save.disabled = true;
    try {
      await api('asset.update', {
        collectionId: state.collection.id, id: item.id, note: note.value, sharedNote: shared.value,
        ...(packageCheckbox ? { completeArtworkPackage: packageCheckbox.checked } : {})
      });
      if (thumb.blob) await uploadPreview(thumb.blob, state.collection.id, 'thumb', item.id, previewId);
      else if (thumb.cleared && item.thumbPath) await api('preview.commit', { collectionId: state.collection.id, kind: 'thumb', assetId: item.id, clear: true });
      dialog.close();
      await reloadExplorer();
      toast('Saved.');
    } finally { save.disabled = false; }
  }));
  return true;
});

/* ---------- Upload queue ---------- */
const jobs = [];
const previewJobs = [];
const previewAttempts = new Set();
let previewRunning = false;
const MAX_PARALLEL = 3;
let running = 0;
let trayOpen = true;
let trayEl;
let refreshTimer;

async function collectDropped(dataTransfer) {
  const items = [...(dataTransfer.items || [])].filter((item) => item.kind === 'file');
  const entries = items.map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile?.() }));
  const files = [];
  const dirs = new Set();
  const readAll = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  const walk = async (entry, base) => {
    if (entry.isFile) {
      files.push({ file: await new Promise((resolve, reject) => entry.file(resolve, reject)), dir: base });
      return;
    }
    const path = base ? `${base}/${entry.name}` : entry.name;
    dirs.add(path);
    const reader = entry.createReader();
    for (let batch = await readAll(reader); batch.length; batch = await readAll(reader)) {
      for (const child of batch) await walk(child, path);
    }
  };
  if (!items.length) files.push(...[...(dataTransfer.files || [])].map((file) => ({ file, dir: '' })));
  for (const { entry, file } of entries) {
    if (entry) await walk(entry, '');
    else if (file) files.push({ file, dir: '' });
    else throw new Error('A dropped file or folder could not be read.');
  }
  return { files, dirs: [...dirs] };
}

const enqueueFiles = guard(async (entries, extraDirs = [], destination = null) => {
  if (!entries.length && !extraDirs.length) return;
  const { collectionId, parentId } = destination || { collectionId: state.collection.id, parentId: state.parentId };
  const dirs = [...new Set([...extraDirs, ...entries.map((entry) => entry.dir).filter(Boolean)])];
  const folderIds = {};
  for (let index = 0; index < dirs.length; index += 100) {
    Object.assign(folderIds, (await api('folder.ensure', { collectionId, parentId, paths: dirs.slice(index, index + 100) })).folders);
  }
  for (const entry of entries) {
    jobs.push({
      id: crypto.randomUUID(), file: entry.file, collectionId, replaceId: entry.replaceId,
      parentId: entry.dir ? folderIds[entry.dir] : parentId,
      key: `${entry.dir}/${entry.file.name}|${entry.file.size}|${entry.file.lastModified}`,
      status: 'queued', loaded: 0, error: ''
    });
  }
  trayOpen = true;
  renderTray();
  pump();
  if (dirs.length) scheduleRefresh();
});

function pump() {
  while (running < MAX_PARALLEL) {
    const job = jobs.find((entry) => entry.status === 'queued');
    if (!job) break;
    running += 1;
    runJob(job).finally(() => { running -= 1; pump(); pumpPreviews(); });
  }
}

async function runJob(job) {
  job.status = 'uploading';
  job.loaded = 0;
  job.error = '';
  renderTray();
  let ticket;
  try {
    ticket = await api('upload.init', {
      collectionId: job.collectionId, parentId: job.parentId, name: job.file.name, size: job.file.size,
      mime: job.file.type, uploadKey: job.key, replaceId: job.replaceId
    });
    job.assetId = ticket.assetId;
    if (job.status === 'canceling') { await cleanupJob(job); return; }
    job.tus = runTus(job.file, ticket, {
      fingerprint: `pldam|${job.key}|${ticket.path}`,
      onProgress: (loaded) => { job.loaded = loaded; renderTray(); }
    });
    await job.tus.promise;
    job.status = 'finishing';
    renderTray();
    const { asset } = await api('upload.complete', { collectionId: job.collectionId, assetId: ticket.assetId });
    job.loaded = job.file.size;
    job.status = 'done';
    scheduleAutomaticPreview(job.collectionId, asset, job.file);
    scheduleRefresh();
  } catch (error) {
    if (job.status === 'canceling') { await cleanupJob(job); return; }
    job.status = 'error';
    job.error = error instanceof AuthError ? 'Session expired. Sign in and retry.' : friendlyError(error);
  } finally {
    job.tus = null;
    renderTray();
  }
}

function scheduleAutomaticPreview(collectionId, asset, file = null) {
  if (asset.type !== 'file' || asset.thumbPath || !canGeneratePreview(asset.name, asset.size)) return;
  const key = `${collectionId}/${asset.id}/${asset.path}`;
  if (previewAttempts.has(key)) return;
  previewAttempts.add(key);
  previewJobs.push({ collectionId, asset, file });
  pumpPreviews();
}

function pumpPreviews() {
  if (previewRunning || running || !previewJobs.length) return;
  previewRunning = true;
  const job = previewJobs.shift();
  setTimeout(async () => {
    try {
      let file = job.file;
      if (!file) {
        const { url } = await api('asset.sign', { collectionId: job.collectionId, id: job.asset.id, mode: 'view' });
        const response = await fetch(url);
        if (!response.ok) throw new Error('The original file could not be read.');
        const embedded = ['ai', 'cdr'].includes(extOf(job.asset.name));
        const label = `${extOf(job.asset.name).toUpperCase()} file`;
        const blob = embedded
          ? await boundedBlob(response, PREVIEW_MAX_BYTES, new AbortController().signal, label)
          : await response.blob();
        if (embedded && blob.size !== job.asset.size) throw new Error(`The ${label} changed.`);
        file = new File([blob], job.asset.name, { type: job.asset.mime });
      }
      const preview = await generatePreview(file);
      if (!preview) return;
      await uploadPreview(preview, job.collectionId, 'thumb', job.asset.id, crypto.randomUUID(),
        { automatic: true, sourcePath: job.asset.path });
      scheduleRefresh();
    } catch (error) {
      if (!(error instanceof AuthError)) {
        console.error('Automatic preview could not be saved.', error);
        toast(`Could not save preview for ${job.asset.name}.`, true);
      }
    } finally {
      previewRunning = false;
      pumpPreviews();
    }
  }, 0);
}

const friendlyError = (error) => {
  const message = String(error?.message || error || '');
  if (/exceeds|5 GB/i.test(message)) return 'File exceeds the 5 GB limit.';
  if (/network|failed to fetch|timeout/i.test(message)) return 'Connection interrupted. Retry to resume.';
  if (/413|too large/i.test(message)) return 'File is too large for the storage limit.';
  return message.length > 140 ? 'Upload failed. Retry to resume.' : message || 'Upload failed.';
};

async function cleanupJob(job) {
  try {
    if (job.assetId) await api('upload.abort', { collectionId: job.collectionId, assetId: job.assetId });
    job.status = 'canceled';
  } catch (error) {
    job.status = 'error';
    job.error = `Cancellation cleanup failed: ${error.message}`;
  }
  renderTray();
}

function cancelJob(job) {
  if (job.status === 'queued') { job.status = 'canceled'; renderTray(); return; }
  if (job.status !== 'uploading') return;
  job.status = 'canceling';
  if (job.tus) job.tus.abort(true).catch((error) => toast(`Could not terminate upload: ${error.message}`, true));
  renderTray();
}

function retryJob(job) {
  job.status = 'queued';
  renderTray();
  pump();
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(guard(async () => {
    if (!state.collection) return;
    const stillCurrent = state.collection.id;
    await refreshCollections();
    if (state.view === 'explorer' && state.collection?.id === stillCurrent) {
      await loadItems();
      renderExplorer();
    }
  }), 800);
}

function renderTray() {
  if (!jobs.length) { trayEl?.remove(); trayEl = null; return; }
  if (!trayEl) { trayEl = h('div', { class: 'tray' }); document.body.append(trayEl); }
  const live = jobs.filter((job) => job.status !== 'canceled');
  const total = live.reduce((sum, job) => sum + job.file.size, 0);
  const loaded = live.reduce((sum, job) => sum + (job.status === 'done' ? job.file.size : job.loaded), 0);
  const active = live.filter((job) => ['queued', 'uploading', 'finishing', 'canceling'].includes(job.status)).length;
  const failed = live.filter((job) => job.status === 'error').length;
  const percent = total ? Math.round((loaded / total) * 100) : 100;
  const finished = !active;
  const title = active ? `Uploading ${active} file${active === 1 ? '' : 's'} · ${percent}%` : failed ? `${failed} failed` : 'Uploads complete';
  const statusText = (job) => ({
    queued: 'Waiting…',
    uploading: `${fmtBytes(job.loaded)} of ${fmtBytes(job.file.size)}`,
    finishing: 'Verifying…',
    canceling: 'Canceling…',
    done: `Uploaded · ${fmtBytes(job.file.size)}`,
    error: job.error,
    canceled: 'Canceled'
  })[job.status];

  trayEl.replaceChildren(
    h('div', { class: 'tray-h', onClick: () => { trayOpen = !trayOpen; renderTray(); } },
      h('b', {}, title),
      finished ? h('button', { class: 'btn small', onClick: (event) => { event.stopPropagation(); jobs.splice(0, jobs.length, ...jobs.filter((job) => job.status === 'error')); renderTray(); } }, 'Clear') : null,
      icon('chevron')),
    h('div', { class: 'overall' }, h('i', { style: `width:${percent}%` })),
    trayOpen ? h('div', { class: 'jobs' }, jobs.slice().reverse().map((job) => h('div', { class: `job ${job.status}` },
      h('div', { class: 'jn', title: job.file.name }, job.file.name),
      h('div', { class: `js${job.status === 'error' ? ' err' : ''}` }, statusText(job)),
      h('div', { class: 'ja' },
        ['queued', 'uploading'].includes(job.status) ? h('button', { class: 'icon-btn', 'aria-label': 'Cancel', onClick: () => cancelJob(job) }, icon('close')) : null,
        ['error', 'canceled'].includes(job.status) ? h('button', { class: 'icon-btn', 'aria-label': 'Retry', onClick: () => retryJob(job) }, icon('retry')) : null),
      h('div', { class: 'pb' }, h('i', { style: `width:${job.status === 'done' ? 100 : Math.round((job.loaded / (job.file.size || 1)) * 100)}%` })))) ) : null);
}

window.addEventListener('beforeunload', (event) => {
  if (jobs.some((job) => ['uploading', 'finishing'].includes(job.status))) { event.preventDefault(); event.returnValue = ''; }
});

/* ---------- Settings ---------- */
function renderSettings() {
  const capacity = h('input', { type: 'number', min: '1', step: '1', value: state.settings.planCapacityGb });
  const categories = h('textarea', {}, state.settings.categories.join('\n'));
  const save = h('button', { class: 'btn primary' }, 'Save settings');
  save.addEventListener('click', guard(async () => {
    const list = categories.value.split('\n').map((line) => line.trim()).filter(Boolean);
    const { settings } = await api('settings.save', { planCapacityGb: Number(capacity.value), categories: list });
    state.settings = settings;
    renderUsage();
    toast('Settings saved.');
  }));
  mainEl.replaceChildren(
    h('div', { class: 'head' }, h('div', { class: 'grow' }, h('h1', {}, 'Settings'), h('p', {}, 'Preferences for Prime Line DAM.'))),
    h('div', { class: 'settings' },
      h('div', { class: 'panel' },
        h('h3', {}, 'Storage'),
        h('div', { class: 'kv' }, h('span', {}, 'Used by Digital Assets'), h('b', {}, `${fmtBytes(state.usage.bytes)} · ${state.usage.files} files`)),
        h('label', { class: 'field' }, h('span', {}, 'Supabase plan capacity (GB)'), capacity),
        h('p', { class: 'hint' }, 'Used only to draw the usage bar. Organization-wide consumption across all projects is shown in the Supabase dashboard.')),
      h('div', { class: 'panel' },
        h('h3', {}, 'Collection categories'),
        h('label', { class: 'field' }, h('span', {}, 'One per line'), categories)),
      h('div', { class: 'actions' }, save,
        h('button', { class: 'btn', onClick: async () => { await post('/api/admin/logout'); location.reload(); } }, icon('logout'), 'Sign out'))));
}

/* ---------- Access and activity ---------- */
const guest = { session: null, collections: [], groups: [], rootOrder: [], groupId: null, groupSort: 'name', collection: null, items: [], parentId: null,
  search: '', selected: new Set(), mode: localStorage.getItem('dam-mode') || 'grid' };

function renderAccess(isGuest = false) {
  const collections = isGuest ? guest.collections : state.collections;
  const content = h('div', { class: 'settings' }, h('p', { class: 'hint' }, 'Loading…'));
  mainEl.replaceChildren(
    h('div', { class: 'head' }, h('div', { class: 'grow' }, h('h1', {}, 'Access & Sharing'),
      h('p', {}, isGuest ? 'Manage the collaborators you authorized.' : 'Manage authorized collaborators and their access.'))),
    content);

  const load = guard(async () => {
    const { authorizations, preview } = await accessApi('authorizations.list');
    const { links = [] } = preview ? {} : await accessApi('share.list');
    const rows = authorizations.sort((a, b) => a.email.localeCompare(b.email));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const children = new Map();
    const roots = [];
    for (const row of rows) {
      const parent = byId.get(row.parentId);
      if (parent && parent !== row && parent.email === row.authorizer) {
        if (!children.has(parent.id)) children.set(parent.id, []);
        children.get(parent.id).push(row);
      } else roots.push(row);
    }
    const visited = new Set();
    const branch = (row) => {
      if (visited.has(row.id)) return null;
      visited.add(row.id);
      const status = row.effective ? 'Active' : row.active ? 'Inactive (authorization chain)' : 'Revoked';
      const canManage = !isGuest || row.manageable;
      const descendants = (children.get(row.id) || []).map(branch).filter(Boolean);
      return h('details', { class: 'access-branch', open: true },
        h('summary', { class: 'access-summary' }, h('b', {}, row.email), h('span', { class: 'access-status' }, status)),
        h('div', { class: 'access-details' },
          h('div', { class: 'hint' }, `${row.scope === 'full' ? 'Full library' : `${row.collections.length} selected Collections`} · ${row.canDelegate ? 'Can authorize others' : 'Cannot authorize others'}`),
          h('div', { class: 'hint' }, `Authorized: ${row.createdAt ? fmtDate(row.createdAt) : 'Unknown'} · Last access: ${row.lastAccess ? fmtDate(row.lastAccess) : 'No recorded access'}`),
          !isGuest ? h('div', { class: 'hint' }, `Authorized by ${row.authorizer}`) : null,
          row.active && canManage ? h('div', { class: 'actions' },
            h('button', { class: 'btn small', onClick: () => editAuthorization(row) }, 'Edit'),
            h('button', { class: 'btn small danger', onClick: guard(async () => {
          const ok = await confirmBox({ title: 'Revoke access', message: `Revoke access for ${row.email} and all collaborators authorized through this person?`, okLabel: 'Revoke' });
          if (!ok) return;
          await accessApi('authorizations.revoke', { email: row.email });
          await load();
          toast('Access revoked.');
            }) }, 'Revoke')) : null),
        descendants.length ? h('div', { class: 'access-children' }, descendants) : null);
    };
    const branches = roots.map(branch).filter(Boolean);
    for (const row of rows) {
      const remaining = branch(row);
      if (remaining) branches.push(remaining);
    }
    const list = h('div', { class: 'access-list' }, branches.length ? branches :
      h('p', { class: 'hint' }, 'No authorizations yet.'));
    content.replaceChildren(...[
      preview ? h('div', { class: 'panel' }, h('b', {}, 'Preview mode'), h('p', { class: 'hint' }, 'Authorization changes are disabled in this preview.')) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', disabled: preview, onClick: () => editAuthorization() }, icon('plus'), 'Authorize collaborator')),
      h('div', { class: 'panel' }, list),
      !preview ? h('div', { class: 'panel' }, h('h3', {}, 'Shared Collection Links'),
        links.length ? links.map((link) => h('div', { class: 'access-row' },
          h('div', { class: 'grow' }, h('b', {}, link.collectionName || link.collectionId),
            h('p', { class: 'hint' }, [link.emails?.join(', '), link.authorizer, link.effective ? 'Active' : 'Inactive'].filter(Boolean).join(' · '))),
          link.active ? h('button', { class: 'btn small danger', onClick: guard(async () => {
            if (!await confirmBox({ title: 'Revoke link', message: 'Disable this shared Collection link?', okLabel: 'Revoke' })) return;
            await accessApi('share.revoke', { id: link.id });
            await load();
          }) }, 'Revoke') : null)) : h('p', { class: 'hint' }, 'No shared Collection links yet.')) : null].filter(Boolean));
  });

  const editAuthorization = (row) => {
    const email = h('input', { type: 'email', value: row?.email || '', disabled: Boolean(row), placeholder: 'name@company.com' });
    const canDelegate = h('input', { type: 'checkbox', checked: Boolean(row?.canDelegate) });
    const scope = h('select', {},
      (!isGuest || guest.session.scope === 'full') ? h('option', { value: 'full' }, 'Full Library Access') : null,
      h('option', { value: 'selected' }, 'Selected Collections'));
    scope.value = row?.scope === 'full' && (!isGuest || guest.session.scope === 'full') ? 'full' :
      row ? 'selected' : (!isGuest || guest.session.scope === 'full' ? 'full' : 'selected');
    const boxes = collections.map((collection) => ({
      id: collection.id,
      input: h('input', { type: 'checkbox', checked: Boolean(row?.collections?.includes(collection.id)) }),
      name: collection.name
    }));
    const choices = h('div', { class: 'access-choices' }, boxes.length
      ? boxes.map((box) => h('label', {}, box.input, ` ${box.name}`))
      : h('p', { class: 'hint' }, 'No Collections available.'));
    const toggle = () => { choices.hidden = scope.value !== 'selected'; };
    scope.addEventListener('change', toggle);
    toggle();
    const save = h('button', { class: 'btn primary' }, 'Save authorization');
    const dialog = openModal({
      title: row ? 'Edit authorization' : 'Authorize collaborator',
      body: h('div', { class: 'modal-b' },
        h('label', { class: 'field' }, h('span', {}, 'Email'), email),
        h('label', { class: 'field' }, h('span', {}, 'Access'), scope),
        choices,
        h('label', {}, canDelegate, ' Can authorize others')),
      footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Cancel'), save)
    });
    save.addEventListener('click', guard(async () => {
      save.disabled = true;
      try {
        await accessApi('authorizations.save', {
          email: email.value, canDelegate: canDelegate.checked, scope: scope.value,
          collections: boxes.filter((box) => box.input.checked).map((box) => box.id)
        });
        dialog.close();
        await load();
        toast('Authorization saved.');
      } finally { save.disabled = false; }
    }));
  };
  load();
}

const collectionLink = (collection) => {
  const url = new URL('/primelinedam/', location.origin);
  if (collection) url.searchParams.set('collection', collection.id);
  return url.href;
};

const copyLinkControl = (url, label = 'Access link') => {
  const link = h('input', { type: 'text', value: url, readonly: true });
  const copy = h('button', { class: 'btn small', onClick: guard(async () => {
    await navigator.clipboard.writeText(link.value); toast('Link copied.');
  }) }, 'Copy link');
  return h('div', {}, h('label', { class: 'field' }, h('span', {}, label), link), copy);
};

function shareCollection(collection) {
  const emails = h('textarea', { rows: '4', placeholder: 'printer@company.com, colleague@company.com' });
  const result = h('div', { role: 'status', 'aria-live': 'polite' });
  const save = h('button', { class: 'btn primary', type: 'button' }, 'Create link');
  const dialog = openModal({
    title: 'Share Collection',
    body: h('div', { class: 'modal-b' },
      h('b', {}, collection.name),
      h('p', { class: 'hint' }, 'Anyone with the private link can view and download only this Collection, without signing in. The link remains active until revoked.'),
      h('label', { class: 'field' }, h('span', {}, 'Recipient emails (optional, for your records)'), emails,
        h('span', { class: 'hint' }, 'Separate addresses with commas, semicolons or new lines. No emails will be sent.')),
      result),
    footer: h('div', { class: 'modal-f' },
      h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close'), save)
  });
  save.addEventListener('click', async () => {
    if (save.disabled) return;
    const addresses = [...new Set(String(emails.value || '').toLowerCase().split(/[\s,;]+/).filter(Boolean))];
    if (addresses.length > 50 || addresses.some((address) =>
      address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))) {
      result.replaceChildren(h('p', { class: 'err' }, 'Enter up to 50 valid email addresses.'));
      return;
    }
    save.disabled = emails.disabled = true;
    save.textContent = 'Creating link…';
    result.replaceChildren(h('p', { class: 'hint' }, 'Creating your direct link…'));
    try {
      const { token } = await accessApi('share.create', { collectionId: collection.id, collectionName: collection.name, emails: addresses });
      if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw new Error('The server did not return a valid link. Please try again.');
      const url = new URL(collectionLink(collection));
      url.hash = `share=${token}`;
      result.replaceChildren(
        h('b', {}, 'Your link is ready. No email has been sent.'),
        h('p', {}, 'Copy the link below and paste it into your own email. Recipients can open this Collection directly, without signing in or entering a verification code.'),
        copyLinkControl(url.href, 'Direct Collection link'),
        h('p', { class: 'hint' }, 'Anyone with this link can access the Collection. It remains active until revoked in Access & Sharing.'));
      save.hidden = true;
    } catch (error) {
      result.replaceChildren(h('p', { role: 'alert', style: 'color:#a32020;font-weight:600' }, error.message || 'The link could not be created. Please try again.'));
      save.disabled = emails.disabled = false;
      save.textContent = 'Create link';
    }
  });
}


const activityLabel = (value) => String(value || 'Unknown').replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const activityName = (event) => event.userName || event.fullName || event.name || event.email || 'Unknown';

const renderActivity = guard(async () => {
  const filters = { user: '', activity: '', range: 'all', query: '', page: 1, pageSize: 25, sortBy: 'date', sortOrder: 'desc' };
  let requestNumber = 0;
  let searchTimer;
  const user = h('select', { 'aria-label': 'Filter by user' });
  const activity = h('select', { 'aria-label': 'Filter by activity' });
  const range = h('select', { 'aria-label': 'Date range' },
    ...[['all', 'All Time'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['7days', 'Last 7 Days'],
      ['30days', 'Last 30 Days'], ['custom', 'Custom Range']].map(([value, label]) => h('option', { value }, label)));
  const from = h('input', { type: 'date', 'aria-label': 'Start date' });
  const to = h('input', { type: 'date', 'aria-label': 'End date' });
  const custom = h('div', { class: 'activity-custom-dates', hidden: true },
    h('label', { class: 'field' }, h('span', {}, 'From'), from),
    h('label', { class: 'field' }, h('span', {}, 'To'), to));
  const search = h('input', { type: 'text', placeholder: 'Search name, email or resource', 'aria-label': 'Search activity' });
  const pageSize = h('select', { 'aria-label': 'Results per page' },
    ...[25, 50, 100].map((size) => h('option', { value: size }, `${size} per page`)));
  const results = h('div', { class: 'panel activity-results' }, h('p', { class: 'hint activity-message' }, 'Loading…'));
  const option = (value, label) => h('option', { value }, label);
  user.append(option('', 'All Users'));
  activity.append(option('', 'All Activities'));

  const dateBounds = () => {
    if (filters.range === 'all') return {};
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (filters.range === 'custom') {
      if (!from.value || !to.value || from.value > to.value) return null;
      const start = new Date(`${from.value}T00:00:00`);
      const end = new Date(`${to.value}T00:00:00`);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
      end.setDate(end.getDate() + 1);
      return { from: start.getTime(), to: end.getTime() };
    }
    const start = new Date(today);
    const end = new Date(today);
    if (filters.range === 'yesterday') start.setDate(start.getDate() - 1);
    else {
      if (filters.range === '7days') start.setDate(start.getDate() - 6);
      if (filters.range === '30days') start.setDate(start.getDate() - 29);
      end.setDate(end.getDate() + 1);
    }
    return { from: start.getTime(), to: end.getTime() };
  };

  const draw = (data) => {
    user.replaceChildren(option('', 'All Users'), ...data.users.map((entry) => option(entry.value,
      entry.name === entry.value ? entry.value : `${entry.name} (${entry.value})`)));
    user.value = filters.user;
    activity.replaceChildren(option('', 'All Activities'), ...data.activities.map((type) => option(type, activityLabel(type))));
    activity.value = filters.activity;
    const sortHeader = (label, key) => h('th', {
      scope: 'col', 'aria-sort': filters.sortBy === key ? (filters.sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'
    }, h('button', { type: 'button', class: 'activity-sort', onClick: () => {
      filters.sortOrder = filters.sortBy === key && filters.sortOrder === 'asc' ? 'desc' : 'asc';
      filters.sortBy = key;
      filters.page = 1;
      return load();
    } }, label, filters.sortBy === key ? (filters.sortOrder === 'asc' ? ' ↑' : ' ↓') : ''));
    const rows = data.events.flatMap((entry, index) => {
      const detailId = `activity-details-${index}`;
      const details = h('tr', { id: detailId, class: 'activity-detail-row', hidden: true },
        h('td', { colspan: 5 }, h('dl', { class: 'activity-details' }, ...Object.entries(entry).flatMap(([key, value]) => [
          h('dt', {}, key === 'ip' ? 'IP Address' : key === 'userAgent' ? 'User Agent' : activityLabel(key)),
          h('dd', {}, key === 'time' && Number.isFinite(value) ? new Date(value).toLocaleString('en-US') :
            value === null || value === undefined || value === '' ? '—' :
              typeof value === 'object' ? JSON.stringify(value) : String(value))
        ]))));
      const toggle = h('button', { type: 'button', class: 'icon-btn activity-toggle',
        'aria-label': 'Show event details', 'aria-expanded': 'false', 'aria-controls': detailId,
        onClick: () => {
          details.hidden = !details.hidden;
          toggle.setAttribute('aria-expanded', String(!details.hidden));
          toggle.setAttribute('aria-label', details.hidden ? 'Show event details' : 'Hide event details');
        } }, icon('chevron'));
      const resource = [entry.collectionName, entry.assetName].filter(Boolean).join(' / ') || entry.targetEmail || '—';
      return [h('tr', {},
        h('td', { class: 'activity-expand' }, toggle),
        h('td', { 'data-label': 'User' }, activityName(entry),
          entry.email && entry.email !== activityName(entry) ? h('div', { class: 'hint' }, entry.email) : null),
        h('td', { 'data-label': 'Activity' }, activityLabel(entry.type)),
        h('td', { 'data-label': 'Resource' }, resource),
        h('td', { 'data-label': 'Date & Time' }, Number.isFinite(entry.time) ? new Date(entry.time).toLocaleString('en-US') : 'Unknown')),
      details];
    });
    const table = h('table', { class: 'activity-table' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Details')),
        sortHeader('User', 'user'), h('th', { scope: 'col' }, 'Activity'),
        h('th', { scope: 'col' }, 'Resource'), sortHeader('Date & Time', 'date'))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 5, class: 'activity-message' }, 'No activity matches the filters.'))));
    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    const start = data.total ? (data.page - 1) * data.pageSize + 1 : 0;
    const end = Math.min(data.page * data.pageSize, data.total);
    const paging = h('div', { class: 'activity-pagination' },
      h('span', { class: 'hint' }, `Showing ${start}–${end} of ${data.total} results`),
      h('div', { class: 'actions' }, pageSize,
        h('button', { class: 'btn small', disabled: data.page <= 1, onClick: () => { filters.page = data.page - 1; return load(); } }, 'Previous'),
        h('span', { class: 'hint' }, `Page ${data.page} of ${pages}`),
        h('button', { class: 'btn small', disabled: data.page >= pages, onClick: () => { filters.page = data.page + 1; return load(); } }, 'Next')));
    results.replaceChildren(table, paging);
    pageSize.value = String(filters.pageSize);
  };

  const load = guard(async () => {
    const current = ++requestNumber;
    const dates = dateBounds();
    if (!dates) {
      results.replaceChildren(h('p', { class: 'hint activity-message' }, 'Select a valid start and end date.'));
      return;
    }
    try {
      const data = await accessApi('activity.list', {
        user: filters.user, activity: filters.activity, query: filters.query,
        page: filters.page, pageSize: filters.pageSize, sortBy: filters.sortBy, sortOrder: filters.sortOrder, ...dates
      });
      if (current !== requestNumber || state.view !== 'activity') return;
      filters.page = data.page;
      draw(data);
    } catch (error) {
      if (current !== requestNumber || state.view !== 'activity') return;
      results.replaceChildren(h('p', { class: 'hint activity-message' }, 'Activity could not be loaded.'));
      throw error;
    }
  });
  const update = () => { clearTimeout(searchTimer); filters.page = 1; return load(); };
  user.addEventListener('change', () => { filters.user = user.value; return update(); });
  activity.addEventListener('change', () => { filters.activity = activity.value; return update(); });
  range.addEventListener('change', () => { filters.range = range.value; custom.hidden = range.value !== 'custom'; return update(); });
  from.addEventListener('change', update);
  to.addEventListener('change', update);
  search.addEventListener('input', () => {
    filters.query = search.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(update, 250);
  });
  pageSize.addEventListener('change', () => { filters.pageSize = Number(pageSize.value); return update(); });
  const reset = h('button', { class: 'btn', onClick: () => {
    filters.user = ''; filters.activity = ''; filters.range = 'all'; filters.query = '';
    user.value = ''; activity.value = ''; range.value = 'all'; search.value = ''; from.value = ''; to.value = '';
    custom.hidden = true;
    return update();
  } }, 'Reset Filters');
  mainEl.replaceChildren(
    h('div', { class: 'head' }, h('div', { class: 'grow' }, h('h1', {}, 'Activity Log'),
      h('p', {}, 'Download events record requests, not completed downloads.'))),
    h('div', { class: 'panel activity-filters' },
      h('label', { class: 'field' }, h('span', {}, 'User'), user),
      h('label', { class: 'field' }, h('span', {}, 'Activity'), activity),
      h('label', { class: 'field' }, h('span', {}, 'Date Range'), range),
      custom, h('label', { class: 'field activity-search' }, h('span', {}, 'Search'), search), reset),
    results);
  await load();
});

/* ---------- Visitor ---------- */
const startVisitor = async (welcome = false) => {
  const session = await accessApi('session');
  if (!session.authenticated) { showLogin(); return; }
  clearPreviewUrls();
  guest.session = session;
  const data = await visitorApi('collections.list');
  guest.collections = data.collections;
  guest.groups = data.groups;
  guest.rootOrder = data.rootOrder || [];
  guest.groupId = null;
  guest.collection = null;
  guest.items = [];
  mainEl = h('main', { class: 'main' });
  const nav = h('nav', { class: 'nav' },
    h('button', { class: 'on', onClick: () => { guest.groupId = null; showGuestCollections(); } }, icon('grid'), 'Collections'),
    session.canDelegate ? h('button', { onClick: () => { nav.querySelectorAll('button').forEach((b) => b.classList.remove('on')); renderAccess(true); } }, icon('share'), 'Access & Sharing') : null,
    h('button', { onClick: guard(async () => {
      await accessApi('logout'); sessionStorage.removeItem('dam-preview'); sessionStorage.removeItem('dam-shared');
      if (session.sharedLink) history.replaceState(null, '', location.pathname);
      showLogin();
    }) }, icon('logout'), 'Sign out'));
  app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('div', { class: 'brand' },
      h('div', { class: 'brand-logo' }, h('img', { src: '/images/Logo1500.png', alt: 'Prime Line' }))), nav),
    mainEl));
  showGuestCollections();
  const requestedId = new URLSearchParams(location.search).get('collection');
  if (requestedId) {
    const requested = guest.collections.find((entry) => entry.id === requestedId);
    if (requested) await openGuestCollection(requested);
    else toast('This Collection is not available with your current access.', true);
  }
  if (welcome) {
    const dialog = openModal({
      title: "You're all set!",
      body: h('div', { class: 'modal-b' },
        h('p', {}, 'Welcome to Prime Line DAM.'),
        h('p', {}, "Your browser will remember your session for the next 7 days. You won't need to request another access code during this period."),
        h('p', {}, 'Your authorization remains active until revoked.')),
      footer: h('div', { class: 'modal-f' }, h('button', { class: 'btn primary', onClick: () => dialog.close() }, 'Continue to Prime Line DAM'))
    });
  }
};

const guestImage = (src, refresh) => {
  const image = h('img', { src, alt: '', loading: 'lazy' });
  let retried = false;
  image.addEventListener('load', () => { retried = false; });
  image.addEventListener('error', guard(async () => {
    if (retried) return;
    retried = true;
    const url = await refresh();
    if (url && url !== image.src) image.src = url;
  }));
  return image;
};

const refreshGuestImage = async (id, field, force = false) => {
  const collection = guest.collections.find((entry) => entry.id === id) || guest.collection;
  if (!collection || collection.id !== id) throw new Error('Collection is no longer available.');
  return signedPreview(true, id, field === 'coverUrl' ? 'cover' : 'logo', collection, force);
};

function guestGroupCard(entry, showLocation = false) {
  const count = guest.collections.filter((collection) => collection.groupId === entry.id).length;
  return h('article', { class: 'card' }, groupCover(entry),
    h('div', { class: 'card-body' }, h('h3', { title: entry.name }, entry.name),
      showLocation ? h('p', { class: 'search-location' }, 'Collections') : null,
      h('div', { class: 'card-meta' }, h('span', {}, `${count} Collections`),
        h('button', { class: 'btn small open', onClick: () => { guest.groupId = entry.id; showGuestCollections(); } }, icon('folder'), 'Open Group'))));
}

function guestCollectionCard(collection, showLocation = false) {
  const cover = collectionImages(collection, (field, force) => refreshGuestImage(collection.id, field, force), 'card-cover collection-images');
  return h('article', { class: 'card' }, cover,
    h('div', { class: 'card-body' }, h('h3', { title: collection.name }, collection.name),
      showLocation ? h('p', { class: 'search-location' }, collectionLocation(collection, guest.groups)) : null,
      h('div', { class: 'card-meta' }, h('span', { class: 'fc' }, icon('image'), `${collection.fileCount} Files · ${fmtBytes(collection.totalBytes)}`),
        h('button', { class: 'btn small open', onClick: () => openGuestCollection(collection) }, icon('folder'), 'Open'))));
}

let guestCollectionRequest = 0;
function showGuestCollections() {
  guestCollectionRequest += 1;
  guest.collection = null;
  const group = guest.groups.find((entry) => entry.id === guest.groupId);
  const root = () => { guest.groupId = null; showGuestCollections(); };
  const buttons = document.querySelectorAll('.nav button');
  buttons.forEach((button, index) => button.classList.toggle('on', index === 0));
  const grid = h('div', { class: 'cards' });
  const search = h('input', { type: 'text', placeholder: 'Search collections and groups', value: '' });
  const draw = () => {
    const query = search.value.trim().toLowerCase();
    const rows = guest.collections.filter((c) =>
      group ? c.groupId === group.id : !c.groupId || !guest.groups.some((g) => g.id === c.groupId));
    const groups = group ? [] : guest.groups;
    const cards = query ? collectionSearchResults(query, guest, true) :
      group ? orderedGroupCollections(rows, guest.groupSort).map((collection) => guestCollectionCard(collection)) : orderedRootEntries(groups, rows, guest.rootOrder).map((entry) =>
        entry.type === 'group' ? guestGroupCard(entry.item) : guestCollectionCard(entry.item));
    grid.replaceChildren(...(cards.length ? cards :
      [h('div', { class: 'empty', style: 'grid-column:1/-1' }, h('h3', {}, query ? 'No matching results' : 'No Collections available'))]));
  };
  mainEl.replaceChildren(h('div', { class: 'head' },
    h('div', { class: 'grow title' }, h('h1', {}, group ? group.name : 'Prime Line DAM'), h('p', {}, group ? group.description || 'Collection Group' : 'Digital Asset Management')),
    searchControl(search, draw)),
    ...(group ? [navigationBar([{ name: 'Collections', open: root }, { name: group.name, open: showGuestCollections }]),
      h('div', { class: 'actions bar-actions' }, groupSortControl(guest, draw))] : []),
    grid);
  draw();
}

const openGuestCollection = guard(async (collection) => {
  const currentRequest = ++guestCollectionRequest;
  const data = await collectionAssets(true, collection.id, true);
  if (currentRequest !== guestCollectionRequest) return;
  guest.collection = data.collection;
  guest.groupId = guest.groups.some((group) => group.id === collection.groupId) ? collection.groupId : null;
  guest.items = data.items;
  guest.parentId = null;
  guest.search = '';
  guest.selected.clear();
  renderGuestExplorer();
});

function renderGuestExplorer() {
  const collection = guest.collection;
  const folders = [];
  for (let id = guest.parentId; id;) {
    const folder = guest.items.find((item) => item.id === id && item.type === 'folder');
    if (!folder || folders.some((entry) => entry.id === id)) break;
    folders.unshift(folder);
    id = folder.parentId;
  }
  const navigate = (id) => { guest.parentId = id; guest.search = ''; guest.selected.clear(); renderGuestExplorer(); };
  const group = guest.groups.find((entry) => entry.id === collection.groupId);
  const showLevel = (groupId) => { guest.groupId = groupId; showGuestCollections(); };
  const steps = [{ name: 'Collections', open: () => showLevel(null) }];
  if (group) steps.push({ name: group.name, open: () => showLevel(group.id) });
  steps.push({ name: collection.name, open: () => navigate(null) },
    ...folders.map((folder) => ({ name: folder.name, open: () => navigate(folder.id) })));
  const files = guest.items.filter((item) => item.type === 'file');
  const details = { ...collection, fileCount: files.length, totalBytes: files.reduce((total, item) => total + (item.size || 0), 0) };
  const search = h('input', { type: 'text', placeholder: 'Search files', value: guest.search });
  const body = h('div', { class: 'drop' });
  const selectionBar = h('div');
  const modeButton = (mode, ic, label) => h('button', {
    class: guest.mode === mode ? 'on' : '', 'aria-label': label,
    onClick: () => { guest.mode = mode; localStorage.setItem('dam-mode', mode); renderGuestExplorer(); }
  }, icon(ic));
  const draw = () => {
    const query = guest.search.trim().toLowerCase();
    const rows = guest.items.filter((item) => query
      ? item.name.toLowerCase().includes(query)
      : (item.parentId || null) === guest.parentId)
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'folder' ? -1 : 1));
    const open = (item) => item.type === 'folder' ? navigate(item.id) : openGuestViewer(item);
    const check = (item, tile = false) => {
      const input = h('input', { type: 'checkbox', class: tile ? 'chk' : '', checked: guest.selected.has(item.id),
        disabled: (item.parentId || null) !== guest.parentId, 'aria-label': `Select ${item.name}` });
      input.addEventListener('click', (event) => event.stopPropagation());
      input.addEventListener('change', () => { if (input.checked) guest.selected.add(item.id); else guest.selected.delete(item.id); draw(); });
      return input;
    };
    selectionBar.replaceChildren(selectionControls(rows.filter((item) => (item.parentId || null) === guest.parentId), guest.selected, (item) => item.id, draw,
      (items) => downloadSelection(items, collection.id, visitorApi, downloadGuestItem)));
    if (!rows.length) {
      body.replaceChildren(h('div', { class: 'empty' }, h('h3', {}, query ? 'No matching files' : 'This folder is empty')));
    } else if (guest.mode === 'list') {
      body.replaceChildren(h('table', { class: 'list guest-list' },
        h('thead', {}, h('tr', {}, h('th', { style: 'width:32px' }), h('th', {}, 'Name'), h('th', {}, 'Size'), h('th', {}, 'Modified'), h('th', {}))),
        h('tbody', {}, rows.map((item) => h('tr', {},
          h('td', {}, check(item)),
          h('td', {}, h('div', { class: 'nm' }, item.thumbUrl || item.thumbAvailable ? assetThumbnail(item, true, true) : fileBadge(item, true),
            h('button', { class: 'item-name', onClick: () => open(item) }, item.name))),
          h('td', {}, item.type === 'folder' ? '—' : fmtBytes(item.size)),
          h('td', {}, fmtDate(item.updatedAt)),
          h('td', { class: 'rowact' },
            h('button', { class: 'icon-btn', 'aria-label': `Download ${item.name}`,
              onClick: () => item.type === 'folder' ? downloadFolder(item, collection.id, visitorApi) : downloadGuestItem(item) }, icon('download'))))))));
    } else {
      body.replaceChildren(h('div', { class: 'grid' }, rows.map((item) =>
        h('div', { class: `tile guest-tile${guest.selected.has(item.id) ? ' sel' : ''}` },
          check(item, true),
          item.type === 'folder' ? folderDownloadButton(item, collection.id, visitorApi) : null,
          h('div', { class: 'pv' }, item.thumbUrl || item.thumbAvailable ? assetThumbnail(item, true) :
            h('button', { class: 'asset-thumb', 'aria-label': `Open ${item.name}`, onClick: () => open(item) }, fileBadge(item))),
          h('button', { class: 'nm item-name', title: item.name, onClick: () => open(item) }, item.name),
          h('div', { class: 'sz' }, item.type === 'folder' ? 'Folder' : fmtBytes(item.size))))));
    }
  };
  const fileSearch = searchControl(search, (value) => { guest.search = value; guest.selected.clear(); draw(); });
  const explorerContent = h('div', {}, navigationBar(steps),
    h('div', { class: 'explorer-layout' },
      collectionSidebar(details, (field, force) => refreshGuestImage(collection.id, field, force), null,
        Boolean(guest.session?.canDelegate && !guest.session.preview)),
      h('div', { class: 'explorer-workspace' },
        guest.parentId === null ? artworkPackages(guest.items, downloadGuestItem) : null,
        h('div', { class: 'panel explorer-files' },
          h('div', { class: 'toolbar' }, fileSearch,
            h('div', { class: 'seg' }, modeButton('grid', 'grid', 'Grid view'), modeButton('list', 'list', 'List view'))),
          selectionBar, body))));
  mainEl.replaceChildren(...explorerCollectionSearch(guest, true, explorerContent));
  draw();
}

const downloadGuestItem = guard(async (item) => {
  const { url } = await visitorApi('asset.sign', { collectionId: guest.collection.id, id: item.id, mode: 'download' });
  const link = h('a', { href: url, download: item.name, rel: 'noopener' });
  document.body.append(link); link.click(); link.remove();
});

const openGuestViewer = guard(async (item, session = null) => {
  if (extOf(item.name) === 'zip' && !session) return openZipExplorer(item, true);
  if (!item.thumbUrl && item.thumbAvailable) {
    try { item.thumbUrl = await signedPreview(true, guest.collection.id, 'thumb', item); }
    catch (error) { console.warn('Thumbnail could not be loaded:', error.message); toast('Thumbnail could not be loaded.', true); }
  }
  const stage = h('div', { class: 'stage' }, fileBadge(item));
  const isAdobe = ['psd', 'ai'].includes(extOf(item.name));
  const isCdr = extOf(item.name) === 'cdr';
  const isPdf = !isAdobe && !isCdr && (item.mime === 'application/pdf' || extOf(item.name) === 'pdf');
  const fontPreview = isFontFile(item.name) ? createFontPreview(item, stage) : null;
  const embeddedPreview = isCdr || extOf(item.name) === 'ai' ? createEmbeddedViewer(item, stage, true) : null;
  if (embeddedPreview) embeddedPreview.set(item.thumbUrl);
  else if (!fontPreview) {
    if (isAdobe) showAdobeStage(stage, item, item.thumbUrl, true);
    else if (BROWSER_IMAGES.test(item.mime || '') || isPdf) {
      const { url } = await visitorApi('asset.sign', { collectionId: guest.collection.id, id: item.id, mode: 'view' });
      stage.replaceChildren(isPdf ? h('iframe', { src: url, title: item.name }) : h('img', { src: url, alt: item.name }));
    } else if (item.thumbUrl) stage.replaceChildren(h('img', { src: item.thumbUrl, alt: item.name }));
  }
  if (session?.closed) { fontPreview?.dispose(); embeddedPreview?.dispose(); return; }
  session = session || viewerSession(item, true);
  let dialog;
  const viewerBody = h('div', { class: 'viewer' }, session.navigation.frame(stage, item), h('div', { class: 'side-info' },
      h('div', { class: 'kv' }, h('span', {}, 'Size'), h('b', {}, fmtBytes(item.size))),
      item.sharedNote ? h('div', { class: 'kv' }, h('span', {}, 'Notes'), h('p', {}, item.sharedNote)) : null,
      extOf(item.name) === 'zip' ? h('button', { class: 'btn', onClick: () => { dialog.close(); openZipExplorer(item, true); } }, 'Open ZIP') : null,
      h('button', { class: 'btn primary', onClick: () => downloadGuestItem(item) }, icon('download'), 'Download')));
  const viewerFooter = h('div', { class: 'modal-f' }, h('button', { class: 'btn', onClick: () => dialog.close() }, 'Close'));
  dialog = session.display(item.name, viewerBody, viewerFooter, () => {
    fontPreview?.dispose(); embeddedPreview?.dispose(); stage.replaceChildren();
  });
  if (!dialog) return;
  if (fontPreview) guard(() => fontPreview.show((signal) => loadFontFile(item, guest.collection.id, visitorApi, signal)))();
  if (embeddedPreview && !item.thumbUrl) guard(() => embeddedPreview.show(guest.collection.id, visitorApi))();
  return true;
});

/* ---------- Start ---------- */
async function start() {
  try {
    const shared = new URLSearchParams(location.hash.slice(1)).get('share');
    if (shared) {
      let redeemed;
      try { redeemed = await accessApi('share.redeem', { token: shared }); }
      catch (error) {
        app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
          h('h1', {}, 'Prime Line DAM'), h('p', {}, error.message))));
        return;
      }
      const url = new URL(collectionLink({ id: redeemed.collectionId }));
      url.hash = `share=${shared}`;
      history.replaceState(null, '', url.href);
      sessionStorage.setItem('dam-shared', '1');
      await startVisitor();
      return;
    }
    if (sessionStorage.getItem('dam-shared')) {
      const existing = await accessApi('session');
      if (existing.authenticated && existing.sharedLink) { await startVisitor(); return; }
      sessionStorage.removeItem('dam-shared');
    }
    const preview = new URLSearchParams(location.hash.slice(1)).get('preview');
    if (preview) {
      history.replaceState(null, '', location.pathname + location.search);
      try { await accessApi('preview.redeem', { token: preview }); }
      catch (error) {
        app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
          h('h1', {}, 'Prime Line DAM'), h('p', {}, error.message),
          h('button', { class: 'btn primary', onClick: () => start() }, 'Continue to sign in'))));
        return;
      }
      sessionStorage.setItem('dam-preview', '1');
      await startVisitor();
      return;
    }
    if (sessionStorage.getItem('dam-preview')) {
      const previewSession = await accessApi('session');
      if (previewSession.authenticated && previewSession.preview) { await startVisitor(); return; }
      sessionStorage.removeItem('dam-preview');
    }
    const session = await fetch('/api/admin/session', { credentials: 'same-origin' });
    if (!session.ok) throw new Error('Administrator session could not be checked.');
    const status = await session.json().catch(() => ({}));
    if (!status.authenticated) {
      const visitor = await accessApi('session');
      if (visitor.authenticated) await startVisitor();
      else showLogin();
      return;
    }
    renderShell();
    mainEl.replaceChildren(h('p', { class: 'hint' }, 'Loading…'));
    await refreshCollections();
    go('collections');
  } catch (error) {
    if (!(error instanceof AuthError)) {
      app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' }, h('h1', {}, 'Prime Line DAM'), h('p', {}, 'The service is temporarily unavailable. Please try again.'),
        h('button', { class: 'btn primary', onClick: () => location.reload() }, 'Reload'))));
    }
  }
}

start();
