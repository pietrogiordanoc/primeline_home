import { randomInt, timingSafeEqual } from 'node:crypto';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { ADMIN_EMAIL, isSameOrigin, hashOtp, makeCookie } from '../shared/admin-auth.js';
import {
  acquireGuestCustomerLock, authorizeGuestDevice, catalogSellerEmailLink, createId, escapeHtml,
  getActiveGrant, getGrantStore, getInvitationStore, getStore, hashEmail, isGuestDuration,
  isGuestInvitationCurrent, guestDeviceCookie, guestDeviceIdentity, GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS,
  jsonResponse, listStoreRecords, normalizeEmail, parseBody, readCookie, renderCatalogEmail,
  sendGuestEmail, sendGuestEmailWithResult, updateGuestGrant, getPublicBaseUrl
} from '../shared/catalog-guest-access.js';
import { redeemGuestInvitationByHash } from './catalog-guest-redeem.js';
import { tryInvalidateGuestAdminIndex } from '../shared/catalog-guest-admin-index.js';

const COOKIE = '__Host-pl-guest-entry';
const TEN_MINUTES = 600000;
const STAFF = /^[^\s@]+@primelinedist\.com$/i;
const UUID = /^[0-9a-f-]{36}$/i;
const HASH = /^[a-f0-9]{64}$/;
const emailUnavailable = () => jsonResponse({ state: 'unavailable', message: 'No eligible catalog invitation was found. Ask your Prime Line sales representative for access, or contact Customer Service.' });
const cookie = (id, seconds = 600) => makeCookie(COOKIE, id, seconds);
const getEntryStore = () => getStore('prime-line-guest-entry');
const safeField = (value, limit) => typeof value === 'string' ? value.trim().replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, limit) : '';
const seller = record => STAFF.test(record.sharedBy || '') ? normalizeEmail(record.sharedBy) : '';
const expiryOrder = (a,b) => (b.expiresAt === null ? Infinity : b.expiresAt) - (a.expiresAt === null ? Infinity : a.expiresAt) ||
  (b.createdAt || 0) - (a.createdAt || 0);

// No identities or seller details are returned until mailbox ownership is verified.
const findAccess = async (email, deps, now) => {
  const grantStore = await (deps.getGrantStore || getGrantStore)();
  const invitationStore = await (deps.getInvitationStore || getInvitationStore)();
  const [allGrants, allInvitations] = await Promise.all([
    listStoreRecords(grantStore, 'grant:', 10), listStoreRecords(invitationStore, 'invitation:', 10)
  ]);
  const grants = allGrants.filter(g => g.email === email && UUID.test(g.id || '') && g.status === 'active' && !g.revokedAt && isGuestDuration(g.duration));
  const pending = allInvitations.filter(i => i.customerEmail === email && UUID.test(i.id || '') && UUID.test(i.grantId || '') &&
    i.status === 'pending' && !i.usedAt && isGuestDuration(i.duration) && HASH.test(i.tokenHash || '') &&
    !allGrants.some(g => g.id === i.grantId));
  const active = grants.filter(g => getActiveGrant(g, now)).sort(expiryOrder)[0];
  if (active) return { state: 'active', record: active, type: 'grant' };
  const invitation = pending.filter(i => isGuestInvitationCurrent(i, now)).sort((a,b) =>
    Number(b.duration === 'permanent') - Number(a.duration === 'permanent') || (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (invitation) return { state: 'pending', record: invitation, type: 'invitation' };
  const expired = grants.filter(g => Number.isFinite(g.expiresAt) && g.expiresAt <= now).sort(expiryOrder)[0];
  if (expired) return { state: 'expired', record: expired, type: 'grant' };
  const old = pending.filter(i => !isGuestInvitationCurrent(i, now)).sort(expiryOrder)[0];
  return old ? { state: 'expired', record: old, type: 'invitation' } : { state: 'unavailable' };
};

// Conditional writes make concurrent requests/attempts share the same limit.
const rateLimit = async (store, key, time, max, windowMs) => {
  for (let i=0; i<10; i++) {
    const current = await store.getWithMetadata(key, { type: 'json' });
    const data = current?.data;
    const valid = data && data.until > time;
    if (valid && data.count >= max) return false;
    const result = await store.setJSON(key, { count: valid ? data.count + 1 : 1, until: valid ? data.until : time + windowMs },
      current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (result?.modified) return true;
  }
  return false;
};

const notifyRenewal = async (request, deps) => {
  const send = deps.sendRenewalEmail || sendGuestEmailWithResult;
  const heading = 'Catalog access renewal requested';
  const lines = [
    `Customer email: ${request.email}`, `Name: ${request.name || 'Not provided'}`,
    `Company: ${request.company || 'Not provided'}`, `Sales representative: ${request.owner || 'Customer Service'}`,
    `Message: ${request.message || 'No additional message'}`,
    'Please review this request and renew or extend access if appropriate. No access has been extended automatically.'
  ];
  const details = lines.join('\n');
  const box = `<p style="line-height:1.7;text-align:left;">${escapeHtml(details).replaceAll('\n','<br>')}</p>`;
  const baseUrl = (deps.getPublicBaseUrl || getPublicBaseUrl)();
  const outcomes = {};
  // Independent admin copy keeps the salesperson's personal sign-in credential private.
  if (request.owner && request.owner !== ADMIN_EMAIL) {
    const link = await catalogSellerEmailLink(request.owner, request.owner, deps);
    outcomes.seller = (await send({ to: request.owner, subject: `Prime Line | ${heading} for ${request.email}`,
      text: details + link.text, html: renderCatalogEmail({ baseUrl, heading, eyebrow: 'Catalog Administration', body: box + link.html }) }, `catalog-renewal/${request.id}/seller`))?.status;
  }
  const adminLink = `${baseUrl}/admin/?view=catalog`;
  outcomes.admin = (await send({ to: ADMIN_EMAIL, subject: `Prime Line | ${heading} for ${request.email}`,
    text: details + '\n\nManage catalog access: ' + adminLink,
    html: renderCatalogEmail({ baseUrl, heading, eyebrow: 'Catalog Administration', body: box + `<p><a href="${escapeHtml(adminLink)}">Manage catalog access</a></p>` }) }, `catalog-renewal/${request.id}/admin`))?.status;
  if (outcomes.admin !== 'accepted' || (request.owner && request.owner !== ADMIN_EMAIL && outcomes.seller !== 'accepted')) return outcomes;
  const customerText = 'We have received your catalog access renewal request. Your sales representative or Customer Service will review it. You will receive a new invitation or confirmation when your access is renewed.';
  outcomes.customer = (await send({ to: request.email, subject: 'Prime Line | Your catalog renewal request',
    text: customerText, html: renderCatalogEmail({ baseUrl, heading: 'Your renewal request has been received', body: `<p>${escapeHtml(customerText)}</p>` }) }, `catalog-renewal/${request.id}/customer`))?.status;
  return outcomes;
};

export const createGuestEntryHandler = (deps = {}) => async event => {
  if (event.httpMethod !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (!(deps.isSameOrigin || isSameOrigin)(event)) return jsonResponse({ error: 'Request could not be completed.' }, 403);
  const payload = parseBody(event);
  const email = normalizeEmail(payload?.email);
  if (!email || STAFF.test(email) || !['request','verify','renew'].includes(payload?.action)) return jsonResponse({ error: 'Enter a valid customer email address.' }, 400);
  const now = deps.now || Date.now;
  const emailHash = hashEmail(email);
  const key = `challenge:${emailHash}`;
  try {
    const store = await (deps.getEntryStore || getEntryStore)();
    if (payload.action === 'request') {
      if (!await rateLimit(store, `rate:${emailHash}`, now(), 3, 3600000)) return jsonResponse({ error: 'Too many requests. Please try again later.' }, 429);
      const ip = event.headers?.['x-nf-client-connection-ip'];
      if (ip && !await rateLimit(store, `ip:${hashEmail(ip)}`, now(), 30, 3600000)) return jsonResponse({ error: 'Too many requests. Please try again later.' }, 429);
      const access = await findAccess(email, deps, now());
      if (access.state === 'unavailable') return emailUnavailable();
      const id = createId();
      const code = String((deps.createCode || (() => randomInt(0,1000000)))()).padStart(6,'0');
      const current = await store.getWithMetadata(key, { type:'json' });
      const written = await store.setJSON(key, { id, email, state:'code', codeHash:hashOtp(id,code), attempts:0, expiresAt:now()+TEN_MINUTES },
        current ? { onlyIfMatch:current.etag } : { onlyIfNew:true });
      if (!written.modified) return jsonResponse({ error:'Please try again.' },409);
      const instruction = 'Enter this six-digit code to confirm your email and continue. The code expires in 10 minutes and can be used once.';
      const sent = await (deps.sendCodeEmail || sendGuestEmail)({ to:email, subject:'Prime Line | Your catalog access code',
        text:`${instruction}\n\n${code}`, html:renderCatalogEmail({ heading:'Your catalog access code', baseUrl:(deps.getPublicBaseUrl || getPublicBaseUrl)(),
          body:`<p>${instruction}</p><p style="font-size:32px;letter-spacing:8px;font-weight:bold;">${code}</p>`, footer:'If you did not request this code, you can ignore this email.' }) });
      if (!sent) return jsonResponse({ error:'Could not send access code. Please try again.' },502);
      return jsonResponse({ state:'code', digits:6 },200,[cookie(id)]);
    }
    const id = readCookie(event, COOKIE);
    if (!UUID.test(id)) return jsonResponse({ error:'Request a new access code.' },401);
    const current = await store.getWithMetadata(key, { type:'json' });
    const challenge = current?.data;
    if (!challenge || challenge.id !== id || challenge.email !== email || challenge.expiresAt <= now()) return jsonResponse({ error:'Request a new access code.' },401);

    if (payload.action === 'verify') {
      if (challenge.state !== 'code' || challenge.attempts >= 5 || !/^\d{6}$/.test(payload.code || '')) return jsonResponse({ error:'Incorrect or expired code. Request a new code if needed.' },401);
      if (!guestDeviceIdentity(event)) return jsonResponse({ code:'device_setup_required' },428,[guestDeviceCookie(createId(),GUEST_DEVICE_COOKIE_MAX_AGE_SECONDS)]);
      const match = timingSafeEqual(Buffer.from(hashOtp(id,payload.code)), Buffer.from(challenge.codeHash));
      if (!match) {
        const updated = await store.setJSON(key,{...challenge,attempts:challenge.attempts+1},{onlyIfMatch:current.etag});
        return jsonResponse({ error:updated.modified ? 'Incorrect code.' : 'Please try again.' },401);
      }
      const access = await findAccess(email,deps,now());
      const accepted = await store.setJSON(key,{id,email,state:access.state==='expired'?'renewal':'consumed',expiresAt:now()+TEN_MINUTES,
        ...(access.state==='expired'?{ recordId:access.record.id, recordType:access.type }: {})},{onlyIfMatch:current.etag});
      if (!accepted.modified) return jsonResponse({ error:'Please request a new code.' },409);
      if (access.state === 'pending') return redeemGuestInvitationByHash(access.record.tokenHash,event,deps,now,email);
      if (access.state === 'active') {
        const device = await (deps.authorizeDevice || authorizeGuestDevice)(access.record.id,event,{...deps,now,email,requireActiveStatus:true});
        if (!device.session) return jsonResponse({ error:'Catalog access changed. Please try again.' },409);
        return jsonResponse({ state:'active',authenticated:true,resource:'catalog-guest' },200,[device.session.cookie,device.deviceCookie,cookie('',0)]);
      }
      if (access.state !== 'expired') return emailUnavailable();
      const profile = await store.get(`profile:${emailHash}`,{type:'json'});
      return jsonResponse({ state:'expired',email,name:safeField(profile?.name || access.record.customerName,120),
        company:safeField(profile?.company || access.record.customerCompany,160),
        sellerEmail:seller(access.record),sellerName:safeField(access.record.sharedByName,120) },200,[cookie(id)]);
    }

    if (challenge.state !== 'renewal') return jsonResponse({ error:'Verify your email before requesting renewal.' },401);
    const release = await acquireGuestCustomerLock(email,{...deps,now,boundedCustomerLock:true});
    if (!release) return jsonResponse({ error:'Access is being updated. Please try again.' },409);
    try {
      const access = await findAccess(email,deps,now());
      if (access.state !== 'expired' || access.record.id !== challenge.recordId || access.type !== challenge.recordType)
        return jsonResponse({ error:'Your access has changed. Please use the access form again.' },409);
      const profileKey = `profile:${emailHash}`;
      const saved = await store.get(profileKey,{type:'json'});
      const name = safeField(payload.name,120) || safeField(saved?.name || access.record.customerName,120);
      const company = safeField(payload.company,160) || safeField(saved?.company || access.record.customerCompany,160);
      const request = { id,email,name,company,message:safeField(payload.message,1500),owner:seller(access.record),
        recordId:access.record.id,recordType:access.type,createdAt:now(),status:'pending' };
      const consumed = await store.setJSON(key,{...challenge,state:'submitted'},{onlyIfMatch:current.etag});
      if (!consumed.modified) return jsonResponse({ error:'This request has already been submitted.' },409);
      await store.setJSON(`renewal:${emailHash}:${id}`,request,{onlyIfNew:true});
      await store.setJSON(profileKey,{email,name,company,updatedAt:now()});
      if (access.type==='grant') {
        const grants = await (deps.getGrantStore || getGrantStore)();
        await updateGuestGrant(grants,access.record.id,async g => g.email===email && g.status==='active' && !g.revokedAt ?
          {grant:{...g,customerName:name || g.customerName || null,customerCompany:company || g.customerCompany || null}} : {changed:true});
      } else {
        const invitations = await (deps.getInvitationStore || getInvitationStore)();
        const inviteKey = `invitation:${access.record.id}`;
        const currentInvite = await invitations.getWithMetadata(inviteKey,{type:'json'});
        if (currentInvite?.data?.customerEmail === email && currentInvite.data.status === 'pending') {
          await invitations.setJSON(inviteKey,{...currentInvite.data,customerName:name || null,customerCompany:company || null},{onlyIfMatch:currentInvite.etag});
        }
      }
      await tryInvalidateGuestAdminIndex(deps);
      let outcomes = {};
      try { outcomes = await notifyRenewal(request,deps); } catch { console.error('Catalog renewal notification failed.'); }
      const delivered = outcomes.admin==='accepted' && (!request.owner || request.owner===ADMIN_EMAIL || outcomes.seller==='accepted');
      await store.setJSON(`renewal:${emailHash}:${id}`,{...request,status:delivered?'notified':'notification_pending',outcomes});
      if (!delivered) return jsonResponse({state:'recorded',message:'Your request was recorded, but email delivery could not be confirmed. Please contact Customer Service if you do not hear back.'},200,[cookie('',0)]);
      if (outcomes.customer !== 'accepted') return jsonResponse({state:'recorded',message:'Your request was sent for review, but your confirmation email could not be confirmed.'},200,[cookie('',0)]);
      return jsonResponse({state:'submitted',message:'Your renewal request has been received. Your sales representative will review it.'},200,[cookie('',0)]);
    } finally { await release(); }
  } catch {
    console.error('Catalog guest entry could not be completed.');
    return jsonResponse({ error:'Catalog access is temporarily unavailable. Please try again.' },503);
  }
};

export default adaptNetlifyHandler(createGuestEntryHandler());
