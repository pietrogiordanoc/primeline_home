import { renderCatalogEmail } from './catalog-guest-access.js';

const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const displayName=value=>String(value||'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,160)||'Applicant';

export const employmentApplicationEmail=({applicantName,applicationId,baseUrl='https://primelinedist.com',resent=false,accessLink=null})=>{
  const name=displayName(applicantName);
  const root=new URL(baseUrl).origin;
  const url=new URL('/careers/admin/',root);
  if(applicationId)url.searchParams.set('application',applicationId);
  const heading=resent?'Full Job Application — Resent':'New Prime Line Full Job Application';
  const subject=`${heading} – ${name}`;
  const target=accessLink||url.href;
  const instructions=accessLink?'Your personal link opens this application and allows you to view and download previous applications using Show all. This link works for 24 hours. After that, open the same email to request renewed access. Do not forward it.':'Open the protected HR area using your authorized account.';
  const message=resent?'An existing employment application is available for HR review. This is a resent notification.':'A new full employment application has been received.';
  return {subject,text:`${message}\nApplicant: ${name}\nReview the application in the protected HR area: ${target}\n${instructions}\nAuthorized personnel only.`,html:renderCatalogEmail({heading,eyebrow:'Employment Applications',baseUrl:root,footer:'Prime Line Distributors · Confidential · Authorized personnel only',body:`<p style="margin:0 0 20px;color:#596273;font-size:15px;line-height:1.55;">${escapeHtml(message)}</p><div style="margin:20px 0;padding:16px;background:#f7f6f2;border:1px solid #e7e3dc;"><p style="margin:0 0 6px;font-size:11px;letter-spacing:1px;color:#727985;text-transform:uppercase;">Applicant</p><p style="margin:0;font-size:20px;font-weight:bold;color:#17284d;">${escapeHtml(name)}</p></div><a href="${escapeHtml(target)}" style="display:inline-block;background:#17284d;color:white;text-decoration:none;padding:15px 26px;border-radius:4px;font-size:13px;font-weight:bold;">Review Application</a><p style="margin:18px 0 0;color:#727985;font-size:12px;line-height:1.5;">${escapeHtml(instructions)}</p>`})};
};
