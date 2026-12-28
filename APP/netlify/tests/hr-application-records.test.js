import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeHrRequest } from '../shared/hr-application-access.js';
import { createRecordsHandler } from '../functions/hr-application-records.js';
const id='00000000-0000-4000-8000-000000000001';
const cookie='__Host-pl-admin-session=00000000-0000-4000-8000-000000000002';
const event=(params={},headers={})=>({httpMethod:'GET',headers,queryStringParameters:params});
test('existing verified super-admin session recognized without another login; CSRF and sellers rejected',async()=>{
 const clientFactory=()=>({auth:{getUser:async()=>({data:{user:{app_metadata:{role:'sales'}}}})}});
 const ok=await authorizeHrRequest(event({},{cookie}),{clientFactory,adminAuth:async()=>({ok:true})});assert.equal(ok.mode,'admin');
 const denied=await authorizeHrRequest(event({},{cookie}),{stateChanging:true,clientFactory,adminAuth:async()=>({ok:false,reason:'csrf'})});assert.equal(denied.status,403);
 assert.equal((await authorizeHrRequest(event({},{authorization:'Bearer token'}),{clientFactory})).status,403);
 assert.equal((await authorizeHrRequest(event(),{clientFactory})).status,401);
});
test('records list returns just 10 at a time, omits storage paths, checks access',async()=>{
 let bounds;
 const chain={select(){return this},order(){return this},eq(){return this},or(){return this},range:async(a,b)=>{bounds=[a,b];return{data:[{id,submitted_at:'date',applicant_name:'QA',applicant_email:'qa@example.invalid',status:'received',resume_path:'private'}],count:25}}};
 const handler=createRecordsHandler({authorize:async()=>({ok:true,mode:'admin',client:{from:()=>chain}})});
 const r=await handler(event({page:'1',search:'QA'}));assert.equal(r.statusCode,200);assert.deepEqual(bounds,[10,19]);const result=JSON.parse(r.body);assert.equal(result.records[0].resume_path,undefined);assert.equal(result.records[0].hasResume,true);assert.equal(result.count,25);
 const denied=createRecordsHandler({authorize:async()=>({ok:false,status:401})});assert.equal((await denied(event())).statusCode,401);
 assert.equal((await handler(event({action:'session'}))).statusCode,200);
});
test('download resolves exact applicant path on demand and refuses arbitrary storage path',async()=>{
 let signed=0;
 const client={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{final_pdf_path:`applications/${id}/completed-application.pdf`}})})})}),storage:{from:()=>({createSignedUrl:async(path,ttl)=>{signed++;assert.match(path,/completed-application.pdf$/);assert.equal(ttl,600);return{data:{signedUrl:'https://example.invalid/signed'}};}})}};
 const handle=createRecordsHandler({authorize:async()=>({ok:true,client,mode:'admin'})});
 const result=await handle(event({action:'download',applicationId:id,document:'pdf'}));assert.equal(result.statusCode,200);assert.equal(signed,1);
 assert.equal((await handle(event({action:'download',applicationId:id,document:'other'}))).statusCode,400);
});
