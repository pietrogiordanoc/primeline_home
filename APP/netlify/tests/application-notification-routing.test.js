import test from 'node:test';
import assert from 'node:assert/strict';
import {APPLICATION_NOTIFICATION_KEY,loadApplicationNotificationConfig,saveApplicationNotificationConfig,validateApplicationNotificationConfig,applicationNotificationRecipients} from '../shared/application-notification-routing.js';
import {CAREERS_ROUTING_CONFIG_KEY} from '../shared/contact-routing.js';
import adminHandler from '../functions/contact-routing-admin.js';
const production={deploy:{context:'production'}};
const preview={deploy:{context:'deploy-preview'}};
const recipient=(id,email,enabled=true)=>({id,email,enabled});
const makeStore=()=>{
  const data=new Map([[CAREERS_ROUTING_CONFIG_KEY,{unchanged:true}]]);
  return {data,get:async key=>data.get(key),setJSON:async(key,value)=>{data.set(key,value)}};
};
test('legacy HR notification recipient retained without importing Join Our Team',async()=>{
  const store=makeStore();
  assert.deepEqual(applicationNotificationRecipients(await loadApplicationNotificationConfig(store,'hr@example.invalid')),['hr@example.invalid']);
  assert.deepEqual(applicationNotificationRecipients(await loadApplicationNotificationConfig(store,'')),[]);
  assert.equal(store.data.has(APPLICATION_NOTIFICATION_KEY),false);
});
test('separate save and reload, add, remove, and disable individual recipients',async()=>{
  const store=makeStore();
  const config={notificationsEnabled:true,generalRecipients:[recipient('a','qa@example.invalid'),recipient('b','hr@example.invalid',false)]};
  await saveApplicationNotificationConfig(config,store,production);
  assert.deepEqual(applicationNotificationRecipients(await loadApplicationNotificationConfig(store,'legacy@example.invalid')),['qa@example.invalid']);
  await saveApplicationNotificationConfig({...config,generalRecipients:[]},store,production);
  assert.deepEqual(applicationNotificationRecipients(await loadApplicationNotificationConfig(store,'legacy@example.invalid')),[]);
  assert.deepEqual(store.data.get(CAREERS_ROUTING_CONFIG_KEY),{unchanged:true});
});
test('master disable and all-disabled lists send no email and never fall back',async()=>{
  const store=makeStore();
  for(const config of [{notificationsEnabled:false,generalRecipients:[recipient('a','hr@example.invalid')]},{notificationsEnabled:true,generalRecipients:[recipient('a','hr@example.invalid',false)]}]){
    await saveApplicationNotificationConfig(config,store,production);
    assert.deepEqual(applicationNotificationRecipients(await loadApplicationNotificationConfig(store,'legacy@example.invalid')),[]);
  }
});
test('invalid addresses, duplicate addresses and preview writes rejected',async()=>{
  const store=makeStore();
  assert.equal(validateApplicationNotificationConfig({notificationsEnabled:true,generalRecipients:[recipient('a','a@example.invalid'),recipient('b','A@example.invalid')]}).ok,false);
  assert.equal(validateApplicationNotificationConfig({notificationsEnabled:true,generalRecipients:[recipient('a','broken')]}).ok,false);
  await assert.rejects(saveApplicationNotificationConfig({notificationsEnabled:false,generalRecipients:[]},store,preview),/only be changed in production/);
  assert.equal(store.data.has(APPLICATION_NOTIFICATION_KEY),false);
});
test('unauthenticated admin GET and PUT cannot access or change configuration',async()=>{
  const url='https://primelinedist.com/api/admin/contact-routing?form=application';
  const get=await adminHandler(new Request(url),production);assert.equal(get.status,401);
  const put=await adminHandler(new Request(url,{method:'PUT',headers:{origin:'https://primelinedist.com','content-type':'application/json'},body:JSON.stringify({notificationsEnabled:false,generalRecipients:[]})}),production);assert.ok([401,403].includes(put.status));
});

test('recipient access version survives unrelated edits, but rotates after disable and re-enable',async()=>{const store=makeStore();const active={notificationsEnabled:true,generalRecipients:[recipient('a','silvia@primelinedist.com'),recipient('b','hr@primelinedist.com')]};const first=await saveApplicationNotificationConfig(active,store,production);const version=first.generalRecipients[0].accessVersion;assert.ok(version);const next=await saveApplicationNotificationConfig({...active,generalRecipients:[active.generalRecipients[0],recipient('b','hr@primelinedist.com',false)]},store,production);assert.equal(next.generalRecipients[0].accessVersion,version);await saveApplicationNotificationConfig({...active,generalRecipients:[recipient('a','silvia@primelinedist.com',false),active.generalRecipients[1]]},store,production);const again=await saveApplicationNotificationConfig(active,store,production);assert.notEqual(again.generalRecipients[0].accessVersion,version);});
