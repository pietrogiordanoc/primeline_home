import { createHash, createHmac, randomBytes } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { readCookie, makeCookie } from './admin-auth.js';
import { loadApplicationNotificationConfig } from './application-notification-routing.js';
export const HR_VIEWER_COOKIE='__Host-pl-employment-viewer';
const LINK_TTL=24*60*60*1000;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const normal=value=>String(value||'').trim().toLowerCase();
const fresh=()=>randomBytes(32).toString('base64url');
export const getHrViewerStore=()=>getStore({name:'prime-line-employment-viewers',consistency:'strong'});
export const isEnabledViewer=(email,config)=>{
 const address=normal(email);
 return typeof config?.updatedAt==='string'&&config.notificationsEnabled===true&&/^[^\s@]+@primelinedist\.com$/.test(address)&&config.generalRecipients?.some(r=>r.enabled===true&&normal(r.email)===address);
};
// Each enabled recipient has its own revocable version. Saving unrelated
// changes keeps that recipient's authorization; disabling it rotates access.
const viewerVersion=(email,config)=>isEnabledViewer(email,config)?config.generalRecipients.find(r=>r.enabled&&normal(r.email)===normal(email)).accessVersion||config.updatedAt:null;
const grantValid=(grant,config)=>Boolean(grant&&viewerVersion(grant.email,config)===(grant.accessVersion||grant.revision));
// A unique, recipient-specific secret is never stored in clear text.
export const issueHrViewerLink=async({email,config,applicationId,baseUrl='https://primelinedist.com',operationKey,secret,store,now=Date.now()})=>{
 if(!isEnabledViewer(email,config))return null;
 const address=normal(email), blobs=store||getHrViewerStore(), accessVersion=viewerVersion(address,config);
 const token=operationKey&&secret?createHmac('sha256',secret).update(`employment-viewer:${operationKey}:${address}:${accessVersion}`).digest('base64url'):fresh();
 const key=`invite:${hash(token)}`;
 await blobs.setJSON(key,{email:address,accessVersion,applicationId:applicationId||null,expiresAt:now+LINK_TTL},{onlyIfNew:true});
 const url=new URL('/careers/admin/',baseUrl);if(applicationId)url.searchParams.set('application',applicationId);
 url.hash=`access=${token}`;return url.href;
};
export const getHrViewerGrant=async(token,{store,loadConfig=loadApplicationNotificationConfig,config,now=Date.now()}={})=>{
 if(typeof token!=='string'||!tokenPattern.test(token))return null;
 const blobs=store||getHrViewerStore(),grant=await blobs.get(`invite:${hash(token)}`,{type:'json'});
 const current=config||await loadConfig();
 if(!grantValid(grant,current)||!Number.isFinite(grant.expiresAt))return null;
 return {email:grant.email,accessVersion:grant.accessVersion||grant.revision,expiresAt:grant.expiresAt,applicationId:grant.applicationId,expired:grant.expiresAt<=now};
};
export const redeemHrViewerLink=async(token,{store,loadConfig=loadApplicationNotificationConfig,now=Date.now()}={})=>{
 const blobs=store||getHrViewerStore(),grant=await getHrViewerGrant(token,{store:blobs,loadConfig,now});
 if(!grant||grant.expired)return null;
 // A link may be reopened during its fixed validity window, never extending it.
 const session=fresh();await blobs.setJSON(`session:${hash(session)}`,{email:grant.email,accessVersion:grant.accessVersion,expiresAt:grant.expiresAt},{onlyIfNew:true});
 return makeCookie(HR_VIEWER_COOKIE,session,Math.max(1,Math.ceil((grant.expiresAt-now)/1000)));
};
export const getHrViewerSession=async(event,{store,loadConfig=loadApplicationNotificationConfig,now=Date.now()}={})=>{
 const token=readCookie(event,HR_VIEWER_COOKIE);if(!tokenPattern.test(token))return null;
 const blobs=store||getHrViewerStore(),session=await blobs.get(`session:${hash(token)}`,{type:'json'});if(!session||session.expiresAt<=now)return null;
 const config=await loadConfig();return grantValid(session,config)?session:null;
};
export const endHrViewerSession=async(event,store)=>{
 const token=readCookie(event,HR_VIEWER_COOKIE);if(tokenPattern.test(token))await (store||getHrViewerStore()).delete(`session:${hash(token)}`);
 return makeCookie(HR_VIEWER_COOKIE,'',0);
};
