import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { checkRateLimit,hashValue,isSameOrigin,jsonResponse,parseJsonBody } from '../shared/admin-auth.js';
import { endHrViewerSession,getHrViewerStore,isEnabledViewer,issueHrViewerLink,redeemHrViewerLink } from '../shared/hr-viewer-access.js';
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
   return cookie?jsonResponse({authorized:true},200,[cookie]):jsonResponse({error:'This access link has expired or was already used. Request a new link.'},401);
  }
  if(payload.action==='logout')return jsonResponse({ok:true},200,[await endHrViewerSession(event,store)]);
  if(payload.action!=='request')return jsonResponse({error:'Invalid request.'},400);
  const email=String(payload.email||'').trim().toLowerCase().slice(0,254);
  const config=await loadConfig();
  if(!isEnabledViewer(email,config))return jsonResponse({message:generic});
  if(!await checkRateLimit(store,`request:${hashValue(email)}`,3,60*60*1000,clock()))return jsonResponse({message:generic});
  if(!env.RESEND_API_KEY||!env.FROM_EMAIL)return jsonResponse({message:generic});
  const baseUrl=env.URL||'https://primelinedist.com';
  const url=await issueHrViewerLink({email,config,baseUrl,store,now:clock()});
  const safe=url.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
  const body=`<p style="font-size:15px;line-height:1.55;color:#596273;">Use your personal link to securely view and download submitted employment applications.</p><a href="${safe}" style="display:inline-block;background:#17284d;color:white;text-decoration:none;padding:15px 26px;border-radius:4px;font-size:13px;font-weight:bold;">Open Employment Applications</a><p style="font-size:12px;color:#727985;">One-time link · Expires in 24 hours · Do not forward.</p>`;
  const response=await send('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:env.FROM_EMAIL,to:[email],subject:'Prime Line | Your secure employment applications access',text:`Open the protected employment applications panel: ${url}\nOne-time link; expires in 24 hours. Do not forward.`,html:renderCatalogEmail({heading:'Secure Employment Applications',eyebrow:'Employment Applications',baseUrl:new URL(baseUrl).origin,footer:'Prime Line Distributors · Authorized personnel only',body})})});
  if(!response.ok)console.error('Employment access notice not accepted:',response.status);
  return jsonResponse({message:generic});
 }catch(error){console.error('Employment access failed:',error?.name||'Error');return jsonResponse({error:'Access service unavailable. Please try again.'},503);}
};
export default adaptNetlifyHandler(createViewerHandler());
