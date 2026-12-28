import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { ADMIN_EMAIL,checkRateLimit,hashValue,isSameOrigin,jsonResponse,parseJsonBody } from '../shared/admin-auth.js';
import { endHrViewerSession,getHrViewerStore,getHrViewerGrant,isEnabledViewer,issueHrViewerLink,redeemHrViewerLink } from '../shared/hr-viewer-access.js';
import { loadApplicationNotificationConfig } from '../shared/application-notification-routing.js';
import { renderCatalogEmail } from '../shared/catalog-guest-access.js';
const generic='If your corporate email is authorized, a secure access link will be sent.';
export const createViewerHandler=({storeFactory=getHrViewerStore,loadConfig=loadApplicationNotificationConfig,send=fetch,env=process.env,clock=Date.now}={})=>async(event,context)=>{
 if(event.httpMethod!=='POST')return jsonResponse({error:'Method not allowed.'},405);
 if(context?.deploy?.context!=='production'||!isSameOrigin(event))return jsonResponse({error:'Access unavailable.'},403);
 const {payload}=parseJsonBody(event);if(!payload)return jsonResponse({error:'Invalid request.'},400);
 try{
  const store=storeFactory();
  if(payload.action==='redeem'){
   const cookie=await redeemHrViewerLink(payload.token,{store,loadConfig,now:clock()});
   if(cookie)return jsonResponse({authorized:true},200,[cookie]);
   const grant=await getHrViewerGrant(payload.token,{store,loadConfig,now:clock()});
   return jsonResponse({error:grant?.expired?'Your link is older than 24 hours. Renew your access using your authorized email.':'This access link is invalid or no longer authorized.',renewalRequired:Boolean(grant?.expired)},401);
  }
  if(payload.action==='logout')return jsonResponse({ok:true},200,[await endHrViewerSession(event,store)]);
  if(!['request','renew'].includes(payload.action))return jsonResponse({error:'Invalid request.'},400);
  const config=await loadConfig();let email,applicationId;
  if(payload.action==='renew'){
   const grant=await getHrViewerGrant(payload.token,{store,config,now:clock()});
   if(!grant?.expired)return jsonResponse({message:generic});
   email=grant.email;applicationId=grant.applicationId;
  }else email=String(payload.email||'').trim().toLowerCase().slice(0,254);
  if(!isEnabledViewer(email,config))return jsonResponse({message:generic});
  if(!await checkRateLimit(store,`request:${hashValue(email)}`,3,60*60*1000,clock()))return jsonResponse({message:generic});
  if(!env.RESEND_API_KEY||!env.FROM_EMAIL)return jsonResponse({message:generic});
  const baseUrl=env.URL||'https://primelinedist.com';
  const url=await issueHrViewerLink({email,config,applicationId,baseUrl,store,now:clock()});
  const safe=url.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
  const body=`<p style="font-size:15px;line-height:1.55;color:#596273;">Use your personal link to securely view and download submitted employment applications.</p><a href="${safe}" style="display:inline-block;background:#17284d;color:white;text-decoration:none;padding:15px 26px;border-radius:4px;font-size:13px;font-weight:bold;">Open Employment Applications</a><p style="font-size:12px;color:#727985;">Valid for 24 hours · Reopen your original email to renew · Do not forward.</p>`;
  const personal={from:env.FROM_EMAIL,to:[email],subject:'Prime Line | Your secure employment applications access',text:`Open the protected employment applications panel: ${url}\nValid for 24 hours. Reopen your original email to renew. Do not forward.`,html:renderCatalogEmail({heading:'Secure Employment Applications',eyebrow:'Employment Applications',baseUrl:new URL(baseUrl).origin,footer:'Prime Line Distributors · Authorized personnel only',body})};
  const action=payload.action==='renew'?'renewed':'requested',safeEmail=email.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const audit={from:env.FROM_EMAIL,to:[ADMIN_EMAIL],subject:`Copy: Employment access ${action} | ${email}`,text:`This is a Super Admin copy of an employment access ${action} for ${email}. The personal access token is not included.`,html:renderCatalogEmail({heading:'Employment Access',eyebrow:'Super Admin Copy',baseUrl:new URL(baseUrl).origin,footer:'Prime Line Distributors · Administrative notice',body:`<p style="font-size:15px;line-height:1.55;color:#596273;">An employment access link was ${action} for <strong>${safeEmail}</strong>.</p><p style="font-size:12px;color:#727985;">This is a Super Admin copy. The personal access token is not included.</p>`})};
  const response=await send('https://api.resend.com/emails/batch',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify([personal,audit])});
  if(!response.ok)console.error('Employment access notice not accepted:',response.status);
  return jsonResponse({message:generic});
 }catch(error){console.error('Employment access failed:',error?.name||'Error');return jsonResponse({error:'Access service unavailable. Please try again.'},503);}
};
export default adaptNetlifyHandler(createViewerHandler());
