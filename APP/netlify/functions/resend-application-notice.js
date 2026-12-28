import { authorizeHrRequest,createHrClient } from '../shared/hr-application-access.js';
import { createHash } from 'node:crypto';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { loadApplicationNotificationConfig } from '../shared/application-notification-routing.js';
import { employmentApplicationEmail } from '../shared/employment-application-email.js';
import { issueHrViewerLink } from '../shared/hr-viewer-access.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^[a-zA-Z0-9-]{1,64}$/;
const reply=(body,statusCode=200)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});


export const createResendHandler=({clientFactory=createHrClient,authorize=authorizeHrRequest,loadConfig=loadApplicationNotificationConfig,issueLink=issueHrViewerLink,send=fetch,env=process.env}={})=>async(event,context)=>{
  const method=event.httpMethod;
  if(!['GET','POST'].includes(method))return reply({error:'Method not allowed.'},405);
  const auth=await authorize(event,{stateChanging:method==='POST',clientFactory});
  if(auth.mode==='viewer')return reply({error:'Re-sending requires HR or Super Admin access.'},403);
  if(!auth.ok)return reply({error:'Authorized HR or Super Admin access required.'},auth.status);
  const {client}=auth;
  let body={};
  if(method==='POST'){
    if(context?.deploy?.context!=='production')return reply({error:'Notices can only be sent in production.'},403);
    if(String(event.body||'').length>8192)return reply({error:'Request too large.'},413);
    try{body=JSON.parse(event.body||'{}');}catch{return reply({error:'Invalid request.'},400);}
  }
  const id=method==='GET'?event.queryStringParameters?.applicationId:body.applicationId;
  if(typeof id!=='string'||!UUID.test(id))return reply({error:'Invalid application.'},400);
  try{
    const {data,error}=await client.from('job_applications').select(method==='POST'?'id,applicant_name':'id').eq('id',id).maybeSingle();
    if(error)return reply({error:'Could not verify the application.'},503);
    if(!data)return reply({error:'Application not found.'},404);
    const config=await loadConfig();
    const allowed=config.notificationsEnabled?config.generalRecipients.filter(r=>r.enabled):[];
    if(method==='GET')return reply({recipients:allowed.map(({id,email})=>({id,email}))});
    if(!Array.isArray(body.recipientIds)||!body.recipientIds.length||body.recipientIds.length>30||!body.recipientIds.every(x=>typeof x==='string'&&ID.test(x))||new Set(body.recipientIds).size!==body.recipientIds.length||typeof body.operationId!=='string'||!UUID.test(body.operationId))return reply({error:'Select valid recipients.'},400);
    const chosen=body.recipientIds.map(id=>allowed.find(r=>r.id===id));
    if(chosen.some(r=>!r))return reply({error:'Recipient permissions changed. Reload and select again.'},409);
    if(!env.RESEND_API_KEY||!env.FROM_EMAIL)return reply({error:'Email service not configured.'},503);
    const baseUrl=env.URL||'https://primelinedist.com';
    const sorted=[...chosen].sort((a,b)=>a.id.localeCompare(b.id));
    const key=createHash('sha256').update(id+':'+body.operationId+':'+sorted.map(r=>r.id).join(',')).digest('hex');
    const messages=await Promise.all(sorted.map(async recipient=>{
      let accessLink=null;
      try{accessLink=await issueLink({email:recipient.email,config,applicationId:id,baseUrl,operationKey:key,secret:env.RESEND_API_KEY});}catch(error){console.error('Employment access link unavailable:',error?.name||'Error');}
      return {from:env.FROM_EMAIL,to:[recipient.email],...employmentApplicationEmail({applicantName:data.applicant_name,applicationId:id,baseUrl,resent:true,accessLink})};
    }));
    const response=await send('https://api.resend.com/emails'+(messages.length>1?'/batch':''),{
      method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`careers-resend-${key}`},
      body:JSON.stringify(messages.length>1?messages:messages[0])
    });
    if(!response.ok){console.error('HR resend not accepted:',response.status);return reply({error:'Resend did not accept the notification.'},502);}
    console.info('Existing employment application notice accepted by Resend.');
    return reply({acceptedByResend:true,recipientCount:chosen.length});
  }catch(error){console.error('HR resend failed:',error?.name||'Error');return reply({error:'Notification could not be confirmed. Retry using the same open dialog.'},503);}
};
export default adaptNetlifyHandler(createResendHandler());
