import { createHash, createHmac, randomBytes } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { readCookie, makeCookie } from './admin-auth.js';
import { loadApplicationNotificationConfig } from './application-notification-routing.js';
export const HR_VIEWER_COOKIE='__Host-pl-employment-viewer';
const LINK_TTL=24*60*60*1000, SESSION_TTL=8*60*60*1000;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const hash=value=>createHash('sha256').update(value).digest('hex');
const normal=value=>String(value||'').trim().toLowerCase();
const fresh=()=>randomBytes(32).toString('base64url');
export const getHrViewerStore=()=>getStore({name:'prime-line-employment-viewers',consistency:'strong'});
export const isEnabledViewer=(email,config)=>{
 const address=normal(email);
 return typeof config?.updatedAt==='string'&&config.notificationsEnabled===true&&/^[^\s@]+@primelinedist\.com$/.test(address)&&config.generalRecipients?.some(r=>r.enabled===true&&normal(r.email)===address);
};
// A saved configuration revision invalidates all access issued before that revision.
// A unique, recipient-specific secret is never stored in clear text.
export const issueHrViewerLink=async({email,config,applicationId,baseUrl='https://primelinedist.com',operationKey,secret,store,now=Date.now()})=>{
 if(!isEnabledViewer(email,config))return null;
 const address=normal(email), blobs=store||getHrViewerStore();
 const token=operationKey&&secret?createHmac('sha256',secret).update(`employment-viewer:${operationKey}:${address}:${config.updatedAt}`).digest('base64url'):fresh();
 const key=`invite:${hash(token)}`;
 await blobs.setJSON(key,{email:address,revision:config.updatedAt,expiresAt:now+LINK_TTL,used:false},{onlyIfNew:true});
 const url=new URL('/careers/admin/',baseUrl);if(applicationId)url.searchParams.set('application',applicationId);
 url.hash=`access=${token}`;return url.href;
};
export const redeemHrViewerLink=async(token,{store,loadConfig=loadApplicationNotificationConfig,now=Date.now()}={})=>{
 if(!tokenPattern.test(token||''))return null;
 const blobs=store||getHrViewerStore(),key=`invite:${hash(token)}`;
 const record=await blobs.getWithMetadata(key,{type:'json'}),grant=record?.data;
 if(!grant||grant.used||grant.expiresAt<=now)return null;
 const config=await loadConfig();if(config.updatedAt!==grant.revision||!isEnabledViewer(grant.email,config))return null;
 // Atomic claim: only one browser can consume this invite, even on concurrent requests.
 const claim=await blobs.setJSON(key,{...grant,used:true},{onlyIfMatch:record.etag});if(!claim.modified)return null;
 const session=fresh();await blobs.setJSON(`session:${hash(session)}`,{email:grant.email,revision:grant.revision,expiresAt:now+SESSION_TTL},{onlyIfNew:true});
 return makeCookie(HR_VIEWER_COOKIE,session,SESSION_TTL/1000);
};
export const getHrViewerSession=async(event,{store,loadConfig=loadApplicationNotificationConfig,now=Date.now()}={})=>{
 const token=readCookie(event,HR_VIEWER_COOKIE);if(!tokenPattern.test(token))return null;
 const blobs=store||getHrViewerStore(),session=await blobs.get(`session:${hash(token)}`,{type:'json'});if(!session||session.expiresAt<=now)return null;
 const config=await loadConfig();return session.revision===config.updatedAt&&isEnabledViewer(session.email,config)?session:null;
};
export const endHrViewerSession=async(event,store)=>{
 const token=readCookie(event,HR_VIEWER_COOKIE);if(tokenPattern.test(token))await (store||getHrViewerStore()).delete(`session:${hash(token)}`);
 return makeCookie(HR_VIEWER_COOKIE,'',0);
};
