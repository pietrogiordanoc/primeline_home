import { ADMIN_EMAIL } from './admin-auth.js';
import {
  GUEST_VERIFICATION_LIFETIME_MS,
  createOpaqueToken,
  catalogSellerEmailLink,
  escapeHtml,
  getPublicBaseUrl,
  getVerificationStore,
  hashToken,
  normalizeEmail,
  renderCatalogEmail,
  sendGuestEmail
} from './catalog-guest-access.js';

export const createGuestVerification = async (grant, dependencies = {}) => {
  const now = dependencies.now || Date.now;
  const createdAt = now();
  const lifetime = dependencies.lifetimeMs ?? GUEST_VERIFICATION_LIFETIME_MS;
  const expiresAt = grant.expiresAt === null ? null : dependencies.lifetimeMs === undefined
    ? createdAt + lifetime : Math.min(createdAt + lifetime, grant.expiresAt ?? Infinity);
  if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= createdAt)) throw new Error('Catalog verification expiration is invalid.');
  const token = (dependencies.createToken || createOpaqueToken)();
  const tokenHash = (dependencies.hashToken || hashToken)(token);
  const store = await (dependencies.getVerificationStore || getVerificationStore)();
  const record = {
    grantId: grant.id,
    email: grant.email,
    tokenHash,
    createdAt,
    expiresAt,
    usedAt: null
  };
  await store.setJSON(`verification:${grant.id}:${tokenHash}`, record);
  await store.setJSON(`token:${tokenHash}`, { grantId: grant.id });
  return { token, tokenHash, grant, expiresAt };
};

export const removeGuestVerification = async ({ grant, tokenHash }, dependencies = {}) => {
  const store = await (dependencies.getVerificationStore || getVerificationStore)();
  await store.delete(`verification:${grant.id}:${tokenHash}`);
  await store.delete(`token:${tokenHash}`);
};

export const sendVerificationEmail = async (email, links, dependencies = {}) => {
  const baseUrl = (dependencies.getPublicBaseUrl || getPublicBaseUrl)();
  const choices = links.map(({ token, grant, expiresAt }, index) => {
    const link = `${baseUrl}/catalog-pdf/guest/#verify=${encodeURIComponent(token)}`;
    const expiration = grant.expiresAt === null
      ? 'No expiration'
      : new Date(grant.expiresAt).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
    const salesperson = [grant.sharedByName, grant.sharedBy].filter(Boolean).join(' - ') || 'Sales representative unavailable';
    const reference = grant.invitationId || grant.id;
    return { link, expiration, salesperson, linkExpiration: expiresAt === null ? 'Private link: reusable, no expiration while access remains active' : `One-time link expires: ${new Date(expiresAt).toUTCString()}`, label: links.length === 1 ? 'Your catalog access' : `Invitation ${index + 1} (reference ${reference})` };
  });
  const safeEmail = escapeHtml(email);
  const reset = dependencies.recoveryAction === 'reset';
  const heading = reset ? 'Your catalog access has been reset' : 'Verify your catalog access';
  const explanation = reset ? 'Your previous browser sessions have been reset. Use the link below to open your catalog again.' : 'Use the link below to recover access to the Prime Line Specialty Foods Catalog.';
  const textChoices = choices.map(({ label, salesperson, expiration, link, linkExpiration }) =>
    `${label}\nInvited by: ${salesperson}\nAccess expires: ${expiration}\n${linkExpiration}\n${link}`
  ).join('\n\n');
  const htmlChoices = choices.map(({ label, salesperson, expiration, link, linkExpiration }) => `
    <div style="margin-top:20px;padding:14px;border:1px solid #eeeae3;">
      <strong>${escapeHtml(label)}</strong><br>
      Invited by: ${escapeHtml(salesperson)}<br>
      Access expires: ${escapeHtml(expiration)}<br>
      ${escapeHtml(linkExpiration)}<br>
      <a href="${link}" style="display:inline-block;margin-top:12px;padding:14px 22px;background:#17284d;color:#fff;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:1px;">OPEN CATALOG</a>
    </div>
  `).join('');
  return (dependencies.sendEmail || sendGuestEmail)({
    to: email,
    subject: `Prime Line | ${heading}`,
    text: `${explanation} Links do not extend access. Keep your private link confidential. If you did not expect this email, you can ignore it.\n\n${textChoices}`,
    html: renderCatalogEmail({ baseUrl, heading, body: `
      <p style="color:#737984;font-size:14px;line-height:1.6;">${escapeHtml(explanation)}</p>
      <p>For ${safeEmail}</p>
      ${htmlChoices}`, footer: 'Links do not extend access. Keep your private link confidential. If you did not expect this email, you can ignore it.' })
  });
};

/** Send internal copies without customer access tokens, limiting sellers to their own grants. */
export const sendCatalogRecoveryCopies = async (email, grants, { action, actor, status }, dependencies = {}) => {
  const customer = normalizeEmail(email);
  const recipients = [...new Set([ADMIN_EMAIL, ...grants.map(grant => normalizeEmail(grant.sharedBy))]
    .filter(to => to?.endsWith('@primelinedist.com') && to !== customer))];
  const heading = action === 'reset' ? 'Catalog access reset' : 'Catalog recovery link requested';
  const initiated = action === 'reset' ? normalizeEmail(actor) || 'Not recorded' : 'Public recovery request (requester identity not verified)';
  const outcome = status === 'accepted' ? 'Accepted by Resend; delivery is not confirmed' :
    status === 'failed' ? 'Not sent' : 'Unknown';
  const results = await Promise.all(recipients.map(async to => {
    const visible = grants.filter(grant => to === ADMIN_EMAIL || normalizeEmail(grant.sharedBy) === to);
    const details = visible.map(grant => {
      const salesperson = [grant.sharedByName, grant.sharedBy].filter(Boolean).join(' — ') || 'Not recorded';
      return `Original salesperson: ${salesperson}\nAccess expiration: ${grant.expiresAt === null ? 'Permanent' : new Date(grant.expiresAt).toUTCString()}`;
    });
    const text = [`${heading} for ${customer}.`, `Initiated by: ${initiated}`, `Customer email status: ${outcome}.`, ...details,
      'The private link is not included in this copy. Access duration has not changed.'].join('\n');
    try {
      const managementLink = await catalogSellerEmailLink(to, visible.find(grant => normalizeEmail(grant.sharedBy) === to)?.sharedBy, dependencies);
      return await (dependencies.sendAccessCopyEmail || sendGuestEmail)({
        to, subject: `Prime Line | ${heading} for ${customer}`, text: text + managementLink.text,
        html: renderCatalogEmail({ heading, eyebrow: 'Catalog Sharing Copy', baseUrl: (dependencies.getPublicBaseUrl || getPublicBaseUrl)(),
          body: `<p style="line-height:1.7;">${escapeHtml(text).replaceAll('\n', '<br>')}</p>${managementLink.html}` })
      });
    } catch { return false; }
  }));
  if (!results.every(Boolean)) console.error('One or more catalog recovery notifications could not be sent.');
  return results.every(Boolean) ? 'accepted' : 'failed';
};
