import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import modernHandler,{loadTemplate,fillPdf,handleApplication as handler,notifyApplicationReceived,positionVolunteerExperienceWidget} from '../functions/submit-application.js';
import {APPLICANT_SIGNATURES,HR_FIELDS,EXCLUSIVE_GROUPS,EXTRA_REQUIRED_FIELDS} from '../../assets/js/job-application-fields.js';
const template=await loadTemplate();
const original=await PDFDocument.load(template);
const fields=Object.fromEntries(original.getForm().getFields().filter(f=>!HR_FIELDS.has(f.getName())&&!APPLICANT_SIGNATURES.includes(f.getName())).map(f=>[f.getName(),f.constructor.name==='PDFCheckBox'?true:'QA']));
for(const group of EXCLUSIVE_GROUPS)for(const key of group.slice(1))fields[key]=false;
Object.assign(fields,{'Text Field 1':'Sample','Text Field 2':'Test','Text Field 15':'example@example.invalid','Text Field 1014':'12/28/2026','Text Field 1039':'12/28/2026'});
// Known valid 1x1 PNG for local generation test, not a real signature.
const fakePng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
const signatures=Object.fromEntries(APPLICANT_SIGNATURES.map(n=>[n,fakePng]));
const payload={fields,signatures,confirmed:true,testMode:true};
test('original PDF contains 8 pages and 264 distinct fields',()=>{assert.equal(original.getPageCount(),8);const fs=original.getForm().getFields();assert.equal(fs.length,264);assert.equal(new Set(fs.map(f=>f.getName())).size,264);assert.equal(fs.filter(f=>f.constructor.name==='PDFTextField').length,177);assert.equal(fs.filter(f=>f.constructor.name==='PDFCheckBox').length,84);assert.equal(fs.filter(f=>f.constructor.name==='PDFSignature').length,3);});
test('all 262 applicant controls including signatures generate an eight-page flattened PDF without mutating original',async()=>{const result=await fillPdf(fields,signatures,template);const saved=await PDFDocument.load(result);assert.equal(saved.getPageCount(),8);assert.equal(saved.getForm().getFields().length,0);assert.deepEqual(saved.getPages().map(p=>p.getSize()),original.getPages().map(p=>p.getSize()));assert.equal(original.getForm().getFields().length,264);});
test('every checkbox can be selected in one of four valid permutations',async()=>{for(let i=0;i<4;i++){const f={...fields};for(const group of EXCLUSIVE_GROUPS){for(const [j,key] of group.entries())f[key]=j===i%group.length;}const result=await fillPdf(f,signatures,template);assert.equal((await PDFDocument.load(result)).getPageCount(),8);}});
test('mandatory name, email, initials, dates and both signatures validated',async()=>{for(const key of [...EXTRA_REQUIRED_FIELDS,'Text Field 113','Text Field 121']){const f={...fields};delete f[key];await assert.rejects(fillPdf(f,signatures,template),/Required fields/);}await assert.rejects(fillPdf(fields,{'Signature Field 1':fakePng},template),/Both applicant signatures/);});
test('employer-only, unknown, contradictory and unchecked required fields rejected',async()=>{await assert.rejects(fillPdf({...fields,'Text Field 1015':'FAKE HR'},signatures,template),/employer-only/);await assert.rejects(fillPdf({...fields,'Unknown':'test'},signatures,template),/Invalid/);await assert.rejects(fillPdf({...fields,'Check Box 10':true,'Check Box 11':true},signatures,template),/only one/);await assert.rejects(fillPdf({...fields,'Text Field 113':false},signatures,template),/Required/);});
test('preview returns downloadable PDF without storage, HR mail or credentials; real submit from preview blocked',async()=>{const preview={httpMethod:'POST',headers:{host:'deploy-preview-100--example.netlify.app'},body:JSON.stringify(payload)};const r=await handler(preview);assert.equal(r.statusCode,200);const j=JSON.parse(r.body);assert.equal(j.testMode,true);assert.equal((await PDFDocument.load(Buffer.from(j.pdfBase64,'base64'))).getPageCount(),8);const denied=await handler({...preview,body:JSON.stringify({...payload,testMode:false})});assert.equal(denied.statusCode,403);});

test('modern Netlify request adapter preserves isolated test PDF and blocks real preview submissions',async()=>{const context={deploy:{context:'deploy-preview'}};const endpoint='https://deploy-preview-100--example.netlify.app/api/careers/submit-application';const create=p=>new Request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});const result=await modernHandler(create(payload),context);assert.equal(result.status,200);assert.equal((await result.json()).testMode,true);const denied=await modernHandler(create({...payload,testMode:false}),context);assert.equal(denied.status,403);});
test('notification sends only enabled configured recipients, with applicant name only and no attached application',async()=>{const config={notificationsEnabled:true,generalRecipients:[{email:'qa@example.invalid',enabled:true},{email:'hr@example.invalid',enabled:false}]};let calls=0;const status=await notifyApplicationReceived({applicantName:"Test <Applicant>",applicationId:"sample-id",loadConfig:async()=>config,send:async(url,request)=>{calls++;assert.equal(url,'https://api.resend.com/emails');const message=JSON.parse(request.body);assert.deepEqual(message.to,['qa@example.invalid']);assert.equal(message.from,'info@example.invalid');assert.equal(message.attachments,undefined);assert.match(message.text,/careers\/admin\/\?application=sample-id/);assert.equal(message.subject,'New Prime Line Full Job Application – Test <Applicant>');assert.match(message.html,/Test &lt;Applicant&gt;/);assert.match(message.html,/Review Application/);return {ok:true,status:200};},env:{RESEND_API_KEY:'fake-test-key',FROM_EMAIL:'info@example.invalid',URL:'https://example.invalid'}});assert.equal(status,'accepted');assert.equal(calls,1);});
test('notification routing error, disabled recipients and provider rejection do not send to fallback',async()=>{const fail=()=>{throw new Error('must not send')};const env={RESEND_API_KEY:'fake-test-key',FROM_EMAIL:'info@example.invalid'};assert.equal(await notifyApplicationReceived({loadConfig:async()=>{throw Error('routing unavailable')},send:fail,env}),'routing_failed');assert.equal(await notifyApplicationReceived({loadConfig:async()=>({notificationsEnabled:true,generalRecipients:[{email:'qa@example.invalid',enabled:false}]}),send:fail,env}),'disabled');assert.equal(await notifyApplicationReceived({loadConfig:async()=>({notificationsEnabled:true,generalRecipients:[{email:'qa@example.invalid',enabled:true}]}),send:async()=>({ok:false,status:422}),env}),'provider_rejected');});

test('page 2 volunteer widget is positioned below printed blue band only in working PDF',async()=>{
 const originalBytes=Buffer.from(template);
 const task=await PDFDocument.load(template);
 const form=task.getForm(), field=form.getTextField('Text Field 37');
 const widget=field.acroField.getWidgets()[0];
 const before=widget.getRectangle();
 positionVolunteerExperienceWidget(form);
 const after=widget.getRectangle();
 const pageHeight=task.getPage(1).getHeight();
 assert.equal(after.x,before.x);
 assert.equal(after.width,before.width);
 assert.ok(Math.abs(after.height-before.height)<0.001);
 assert.ok(Math.abs(after.y-before.y+12.17)<0.001);
 assert.ok(pageHeight-after.y-after.height>245.166);
 assert.ok(pageHeight-after.y<262.851);
 const output=await fillPdf(fields,signatures,template);
 assert.equal((await PDFDocument.load(output)).getForm().getFields().length,0);
 assert.deepEqual(template,originalBytes);
 assert.deepEqual(original.getForm().getTextField('Text Field 37').acroField.getWidgets()[0].getRectangle(),before);
});
