import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { loadApplicationNotificationConfig } from '../shared/application-notification-routing.js';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^[a-zA-Z0-9-]{1,64}$/;
const reply=(body,statusCode=200)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
const defaultClient=()=>createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});

export const createResendHandler=({clientFactory=defaultClient,loadConfig=loadApplicationNotificationConfig,send=fetch,env=process.env}={})=>async(event,context)=>{
  const method=event.httpMethod;
  if(!['GET','POST'].includes(method))return reply({error:'Method not allowed.'},405);
  const authorization=String(event.headers?.authorization||'');
  const token=authorization.match(/^Bearer ([^\s]+)$/i)?.[1];
  if(!token)return reply({error:'Sign in to HR.'},401);
  let client,user;
  try {
    client=clientFactory();
    const result=await client.auth.getUser(token);
    if(result.error||!result.data?.user)return reply({error:'Sign in to HR.'},401);
    user=result.data.user;
  }catch{return reply({error:'Authorization unavailable.'},503);}
  if(!['hr','admin'].includes(user.app_metadata?.role))return reply({error:'HR access required.'},403);
  let body={};
  if(method==='POST'){
    if(context?.deploy?.context!=='production')return reply({error:'Notices can only be sent in production.'},403);
    if(String(event.body||'').length>8192)return reply({error:'Request too large.'},413);
    try{body=JSON.parse(event.body||'{}');}catch{return reply({error:'Invalid request.'},400);}
  }
  const id=method==='GET'?event.queryStringParameters?.applicationId:body.applicationId;
  if(typeof id!=='string'||!UUID.test(id))return reply({error:'Invalid application.'},400);
  try{
    const {data,error}=await client.from('job_applications').select('id').eq('id',id).maybeSingle();
    if(error)return reply({error:'Could not verify the application.'},503);
    if(!data)return reply({error:'Application not found.'},404);
    const config=await loadConfig();
    const allowed=config.notificationsEnabled?config.generalRecipients.filter(r=>r.enabled):[];
    if(method==='GET')return reply({recipients:allowed.map(({id,email})=>({id,email}))});
    if(!Array.isArray(body.recipientIds)||!body.recipientIds.length||body.recipientIds.length>30||!body.recipientIds.every(x=>typeof x==='string'&&ID.test(x))||new Set(body.recipientIds).size!==body.recipientIds.length||typeof body.operationId!=='string'||!UUID.test(body.operationId))return reply({error:'Select valid recipients.'},400);
    const chosen=body.recipientIds.map(id=>allowed.find(r=>r.id===id));
    if(chosen.some(r=>!r))return reply({error:'Recipient permissions changed. Reload and select again.'},409);
    if(!env.RESEND_API_KEY||!env.FROM_EMAIL)return reply({error:'Email service not configured.'},503);
    const key=createHash('sha256').update(id+':'+body.operationId+':'+[...body.recipientIds].sort().join(',')).digest('hex');
    const url=new URL('/careers/admin/',env.URL||'https://primelinedist.com');
    url.searchParams.set('application',id);
    const response=await send('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`careers-resend-${key}`},
      body:JSON.stringify({from:env.FROM_EMAIL,to:chosen.map(r=>r.email),subject:'Prime Line | Employment application notice (resent)',text:`An existing employment application is available for HR review.\\nSign in to the protected HR area: ${url.href}\\nThis is a resent notification, not a new application.`})
    });
    if(!response.ok){console.error('HR resend not accepted:',response.status);return reply({error:'Resend did not accept the notification.'},502);}
    console.info('Existing employment application notice accepted by Resend.');
    return reply({acceptedByResend:true,recipientCount:chosen.length});
  }catch(error){console.error('HR resend failed:',error?.name||'Error');return reply({error:'Notification could not be confirmed. Retry using the same open dialog.'},503);}
};
export default adaptNetlifyHandler(createResendHandler());
