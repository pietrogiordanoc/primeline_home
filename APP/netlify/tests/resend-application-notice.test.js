import test from 'node:test';
import assert from 'node:assert/strict';
import {createResendHandler} from '../functions/resend-application-notice.js';
const appId='00000000-0000-4000-8000-000000000001',operationId='00000000-0000-4000-8000-000000000002',production={deploy:{context:'production'}};
const config={notificationsEnabled:true,generalRecipients:[{id:'one-sample',email:'qa@example.invalid',enabled:true},{id:'two-sample',email:'hr@example.invalid',enabled:true},{id:'disabled',email:'disabled@example.invalid',enabled:false}]};
const mockClient=(role='hr',exists=true)=>({auth:{getUser:async()=>({data:{user:{app_metadata:{role}}}})},from(table){assert.equal(table,'job_applications');return{select(fields){assert.ok(['id','id,applicant_name'].includes(fields));return{eq(column,id){assert.equal(column,'id');assert.equal(id,appId);return{maybeSingle:async()=>({data:exists?{id,applicant_name:"Test Applicant"}:null})};}};}};}});
const request=(method='POST',overrides={})=>({httpMethod:method,headers:{authorization:'Bearer test-token'},queryStringParameters:{applicationId:appId},body:JSON.stringify({applicationId:appId,operationId,recipientIds:['one-sample'],...overrides})});
const setup=(opts={})=>createResendHandler({clientFactory:()=>mockClient(),loadConfig:async()=>config,send:async()=>{throw Error('must not send')},env:{RESEND_API_KEY:'fake',FROM_EMAIL:'info@example.invalid',URL:'https://example.invalid'},...opts});
test('anonymous, non-HR, missing applications, and non-production send blocked',async()=>{
 const handle=setup();
 assert.equal((await handle({...request(),headers:{}},production)).statusCode,401);
 assert.equal((await setup({clientFactory:()=>mockClient('sales')})(request(),production)).statusCode,403);
 assert.equal((await setup({clientFactory:()=>mockClient('hr',false)})(request(),production)).statusCode,404);
 assert.equal((await handle(request(),{deploy:{context:'deploy-preview'}})).statusCode,403);
});
test('GET displays only currently enabled recipient choices, never private application contents',async()=>{
 const r=await setup()(request('GET'),production);assert.equal(r.statusCode,200);assert.deepEqual(JSON.parse(r.body),{recipients:config.generalRecipients.slice(0,2).map(({id,email})=>({id,email}))});
});
test('selected authorized recipients only, a secure HR link and no application attachment',async()=>{
 let key,calls=0;
 const handle=setup({send:async(url,request)=>{calls++;assert.equal(url,'https://api.resend.com/emails');assert.ok(request.headers['Idempotency-Key']);if(key)assert.equal(request.headers['Idempotency-Key'],key);key=request.headers['Idempotency-Key'];const b=JSON.parse(request.body);assert.deepEqual(b.to,['qa@example.invalid']);assert.equal(b.attachments,undefined);assert.equal(b.subject,'Full Job Application — Resent – Test Applicant');assert.match(b.html,/Review Application/);assert.match(b.text,new RegExp('careers/admin/\\?application='+appId));return{ok:true,status:200};}});
 for(let i=0;i<2;i++){const r=await handle(request(),production);assert.equal(r.statusCode,200);assert.deepEqual(JSON.parse(r.body),{acceptedByResend:true,recipientCount:1});}
 assert.equal(calls,2);
});
test('unlisted or disabled recipient, all notifications off, invalid IDs and provider failure rejected',async()=>{
 const handle=setup();
 assert.equal((await handle(request('POST',{recipientIds:['other']}),production)).statusCode,409);
 assert.equal((await handle(request('POST',{recipientIds:['disabled']}),production)).statusCode,409);
 assert.equal((await setup({loadConfig:async()=>({...config,notificationsEnabled:false})})(request(),production)).statusCode,409);
 assert.equal((await handle(request('POST',{recipientIds:['one-sample','one-sample']}),production)).statusCode,400);
 assert.equal((await setup({send:async()=>({ok:false,status:422})})(request(),production)).statusCode,502);
});
test('a verified existing Super Admin session can resend without a second password, CSRF is rejected upstream',async()=>{
 const client=mockClient();let called=false;
 const handle=setup({authorize:async(event,opts)=>{assert.equal(opts.stateChanging,true);return{ok:true,mode:'admin',client};},send:async()=>{called=true;return{ok:true,status:200};}});
 const r=await handle({...request(),headers:{cookie:'admin-session'}},production);assert.equal(r.statusCode,200);assert.equal(called,true);
 const denied=setup({authorize:async()=>({ok:false,status:403})});assert.equal((await denied({...request(),headers:{cookie:'admin-session'}},production)).statusCode,403);
});
