import { randomUUID } from 'node:crypto';
import { getContactRoutingStore, isProductionContext, isValidEmail } from './contact-routing.js';

export const APPLICATION_NOTIFICATION_KEY = 'long-application-notification-config';

export const validateApplicationNotificationConfig = (input) => {
  if (!input || typeof input.notificationsEnabled !== 'boolean' || !Array.isArray(input.generalRecipients) || input.generalRecipients.length > 30) {
    return { ok:false, error:'Provide a notification setting and up to 30 recipients.' };
  }
  const ids=new Set(), emails=new Set(), generalRecipients=[];
  for (const recipient of input.generalRecipients) {
    const email=typeof recipient?.email==='string' ? recipient.email.trim() : '';
    if (!recipient || typeof recipient.id!=='string' || !/^[a-zA-Z0-9-]{1,64}$/.test(recipient.id) || !isValidEmail(email) || typeof recipient.enabled!=='boolean' || ids.has(recipient.id) || emails.has(email.toLowerCase())) {
      return {ok:false,error:'Recipient IDs and valid email addresses must be unique.'};
    }
    ids.add(recipient.id); emails.add(email.toLowerCase());
    generalRecipients.push({id:recipient.id,email,enabled:recipient.enabled});
  }
  return {ok:true,config:{notificationsEnabled:input.notificationsEnabled,generalRecipients}};
};

export const loadApplicationNotificationConfig = async (store, legacyEmail=process.env.HR_EMAIL) => {
  const blobStore=store || await getContactRoutingStore();
  const document=await blobStore.get(APPLICATION_NOTIFICATION_KEY,{type:'json'});
  if (!document) {
    const email=String(legacyEmail || '').trim();
    return {notificationsEnabled:true,generalRecipients:isValidEmail(email)?[{id:'legacy-hr',email,enabled:true}]:[],updatedAt:null};
  }
  const validation=validateApplicationNotificationConfig(document);
  if (!validation.ok || typeof document.updatedAt!=='string' || Number.isNaN(Date.parse(document.updatedAt))) throw new Error('Saved long application notification configuration is invalid.');
  const generalRecipients=validation.config.generalRecipients.map(r=>{
    const source=document.generalRecipients.find(item=>item.id===r.id);
    const accessVersion=typeof source?.accessVersion==='string'&&source.accessVersion.length<=64?source.accessVersion:document.updatedAt;
    return {...r,...(r.enabled&&document.notificationsEnabled&&/@primelinedist\.com$/i.test(r.email)?{accessVersion}:{})};
  });
  return {...validation.config,generalRecipients,updatedAt:document.updatedAt};
};
export const saveApplicationNotificationConfig = async (input,store,context) => {
  if (!isProductionContext(context)) throw new Error('Long application configuration can only be changed in production.');
  const validation=validateApplicationNotificationConfig(input);
  if (!validation.ok) throw new Error(validation.error);
  const blobStore=store || await getContactRoutingStore();
  const previous=await loadApplicationNotificationConfig(blobStore,'');
  const generalRecipients=validation.config.generalRecipients.map(r=>{
    if(!validation.config.notificationsEnabled||!r.enabled||!/@primelinedist\.com$/i.test(r.email))return r;
    const existing=previous.notificationsEnabled&&previous.updatedAt&&previous.generalRecipients.find(item=>item.enabled&&item.email.toLowerCase()===r.email.toLowerCase());
    return {...r,accessVersion:existing?.accessVersion||randomUUID()};
  });
  const document={...validation.config,generalRecipients,updatedAt:new Date().toISOString()};
  await blobStore.setJSON(APPLICATION_NOTIFICATION_KEY,document);
  return document;
};
export const applicationNotificationRecipients = config => config.notificationsEnabled ? config.generalRecipients.filter(recipient=>recipient.enabled).map(recipient=>recipient.email) : [];
