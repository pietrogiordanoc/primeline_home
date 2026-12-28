import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { createClient } from '@supabase/supabase-js';
import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { loadApplicationNotificationConfig, applicationNotificationRecipients } from '../shared/application-notification-routing.js';
import { employmentApplicationEmail } from '../shared/employment-application-email.js';
import { issueHrViewerLink } from '../shared/hr-viewer-access.js';

import { TEMPLATE_FILE, TEMPLATE_VERSION, HR_FIELDS, APPLICANT_SIGNATURES, EXTRA_REQUIRED_FIELDS, EXCLUSIVE_GROUPS, getApplicantIdentity, validEmail, isFilled } from '../../assets/js/job-application-fields.js';
const taskRoot = process.env.LAMBDA_TASK_ROOT || process.cwd();
const templatePaths = [...new Set([path.join(taskRoot, 'PDF', TEMPLATE_FILE), path.join(process.cwd(), 'PDF', TEMPLATE_FILE), path.join(process.cwd(), 'APP', 'PDF', TEMPLATE_FILE), path.join(taskRoot, 'APP', 'PDF', TEMPLATE_FILE), ...(typeof __dirname === 'string' ? [path.resolve(__dirname, '../../PDF', TEMPLATE_FILE), path.resolve(__dirname, 'PDF', TEMPLATE_FILE)] : [])])];
const MAX_RESUME_BYTES = 4 * 1024 * 1024;
const MAX_FIELD_COUNT = 264;
const BUCKET = 'prime-line-home-documents';

const json = (body, statusCode = 200) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
});

const dataUrlToBuffer = (value, allowedTypes, maxBytes) => {
  if (typeof value !== 'string') return null;
  const match = value.match(/^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match || !allowedTypes.has(match[1])) throw new Error('Invalid file type.');
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > maxBytes) throw new Error('File is too large.');
  return { buffer, contentType: match[1] };
};

export const loadTemplate = async () => {
  for (const candidate of templatePaths) { try { return await readFile(candidate); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  throw new Error('The original application template is missing.');
};

const signatureTarget = (field, pages) => {
  const widget = field.acroField.getWidgets()[0];
  const pageRef = widget?.P?.();
  const page = pages.find(p => p.ref.toString() === pageRef?.toString());
  if (!page || !widget) throw new Error(`Missing signature target: ${field.getName()}`);
  return { page, rectangle: widget.getRectangle() };
};

// Only adjust the misplaced volunteer-experience widget in the working copy.
// Original page 2: blue band ends at y=245.166 from top; first line y=262.851.
// PDF coordinates originate at bottom left, so subtract the same 12.17 pt used by the browser overlay.
export const positionVolunteerExperienceWidget = form => {
  const widget = form.getTextField('Text Field 37').acroField.getWidgets()[0];
  const rect = widget.getRectangle();
  widget.setRectangle({...rect,y:rect.y-12.17});
};

export const fillPdf = async (fields, signatures, template = null) => {
  const pdf = await PDFDocument.load(template || await loadTemplate());
  const form = pdf.getForm(), pages = pdf.getPages();
  if (pages.length !== 8 || form.getFields().length !== 264) throw new Error('Application template has changed; verify its fields before accepting submissions.');
  positionVolunteerExperienceWidget(form);
  const schema = new Map(form.getFields().map(field=>[field.getName(),field]));
  const required = new Set([...EXTRA_REQUIRED_FIELDS, ...form.getFields().filter(field=>field.isRequired() && !HR_FIELDS.has(field.getName())).map(field=>field.getName())]);
  if ([...required].some(name=>!isFilled(fields[name]))) throw new Error('Required fields are missing; review pages 1, 5 and 6.');
  for (const group of EXCLUSIVE_GROUPS) if (group.filter(name=>fields[name]===true).length>1) throw new Error('Select only one answer for each exclusive choice.');
  for (const [name,value] of Object.entries(fields)) {
    const field = schema.get(name);
    if (!field || HR_FIELDS.has(name) || APPLICANT_SIGNATURES.includes(name)) throw new Error('Invalid or employer-only field.');
    const type = field.constructor.name;
    if (type === 'PDFTextField' && typeof value === 'string' && value.length<=500) field.setText(value || undefined);
    else if (type === 'PDFCheckBox' && typeof value === 'boolean') value ? field.check() : field.uncheck();
    else if (type === 'PDFRadioGroup' && typeof value === 'string' && field.getOptions().includes(value)) field.select(value);
    else throw new Error(`Invalid value for ${name}.`);
  }
  const images=[];
  for (const name of APPLICANT_SIGNATURES) {
    const signature=dataUrlToBuffer(signatures?.[name],new Set(['image/png']),512*1024);
    if (!signature) throw new Error('Both applicant signatures are required.');
    const target=signatureTarget(schema.get(name),pages);
    images.push({...target,image:await pdf.embedPng(signature.buffer)});
  }
  // Signature widgets must be removed before flatten; printed lines stay intact.
  for (const field of form.getFields().filter(f=>f.constructor.name==='PDFSignature')) form.removeField(field);
  form.flatten({updateFieldAppearances:true});
  for (const {page,rectangle,image} of images) {
    const {x,y,width,height}=rectangle;
    const fit=image.scaleToFit(width-2,height-2);
    page.drawImage(image,{x:x+1,y:y+(height-fit.height)/2,width:fit.width,height:fit.height});
  }
  return Buffer.from(await pdf.save({useObjectStreams:false}));
};

const getSupabase = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

export const notifyApplicationReceived = async ({
  applicantName, applicationId, issueLink=issueHrViewerLink, loadConfig=loadApplicationNotificationConfig, send=fetch, env=process.env
}={}) => {
  let recipients,config;
  try {
    config=await loadConfig();recipients=applicationNotificationRecipients(config);
  } catch(error) {
    console.error('Application stored; notification routing could not be loaded.',error?.name||'Error');
    return 'routing_failed';
  }
  if(!recipients.length) {
    console.info('Application stored; no notification recipients enabled.');
    return 'disabled';
  }
  if(!env.RESEND_API_KEY || !env.FROM_EMAIL) {
    console.error('Application stored; email transport is not configured.');
    return 'transport_unconfigured';
  }
  try {
    const siteUrl=env.URL || 'https://primelinedist.com';
    const messages=await Promise.all(recipients.map(async email=>{
      let accessLink=null;
      try{accessLink=await issueLink({email,config,applicationId,baseUrl:siteUrl,operationKey:applicationId,secret:env.RESEND_API_KEY});}catch(error){console.error('Employment access link unavailable:',error?.name||'Error');}
      return {from:env.FROM_EMAIL,to:[email],...employmentApplicationEmail({applicantName,applicationId,baseUrl:siteUrl,accessLink})};
    }));
    const response=await send('https://api.resend.com/emails'+(messages.length>1?'/batch':''),{
      method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
      body:JSON.stringify(messages.length>1?messages:messages[0])
    });
    if(!response.ok){console.error('Application stored; HR notification not accepted:',response.status);return 'provider_rejected';}
    console.info('Application stored; HR notification accepted by Resend.');
    return 'accepted';
  } catch(error) {
    console.error('Application stored; HR notification could not be sent.',error?.name||'Error');
    return 'send_failed';
  }
};

export const handleApplication = async (event, context) => {
  if (event.httpMethod !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  let payload;
  try { payload = JSON.parse(event.body || '{}'); } catch { return json({error:'Invalid request.'},400); }
  const fields = payload.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length > MAX_FIELD_COUNT || payload.confirmed !== true) return json({error:'Confirm and complete the application fields.'},400);
  const requestHost=String(event.headers?.host || event.headers?.Host || '').toLowerCase();
  const previewEnvironment=['deploy-preview','branch-deploy'].includes(context?.deploy?.context)||process.env.CONTEXT==='deploy-preview'||process.env.CONTEXT==='branch-deploy'||/^(deploy-preview-|branch-deploy-)/.test(requestHost)||/^https:\/\/(deploy-preview-|branch-deploy-)/.test(process.env.DEPLOY_PRIME_URL||'');
  const testMode=payload.testMode===true;
  if (previewEnvironment && !testMode) return json({error:'This preview only generates test documents. It cannot submit a real application.'},403);
  if (testMode && !previewEnvironment && process.env.ALLOW_TEST_APPLICATIONS!=='true') return json({error:'Test mode is not enabled on this deployment.'},403);
  const {name:applicantName,email:applicantEmail}=getApplicantIdentity(fields);
  if (!applicantName || !validEmail(applicantEmail)) return json({error:'Please provide your first name, last name and valid email on page 1.'},400);
  if (!payload.signatures || typeof payload.signatures!=='object' || Array.isArray(payload.signatures) || Object.keys(payload.signatures).some(name=>!APPLICANT_SIGNATURES.includes(name))) return json({error:'Both applicant signatures are required.'},400);
  let resume;
  try {
    if (payload.resume) resume=dataUrlToBuffer(payload.resume,new Set(['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']),MAX_RESUME_BYTES);
  } catch(error) { return json({error:error.message},400); }
  let pdfBuffer;
  try { pdfBuffer=await fillPdf(fields,payload.signatures); } catch(error) {
    // Never log the applicant values or return a stack trace.
    return json({error:testMode?`Could not generate test PDF: ${error.message}`:'Could not generate the completed application. Check the required fields and supported text.'},422);
  }
  // Isolated test flow: no credentials, storage, database or email required.
  if(testMode) return json({testMode:true,pdfBase64:pdfBuffer.toString('base64')});
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return json({error:'Application service is not configured.'},503);

  const idempotencyKey = createHash('sha256').update(JSON.stringify({fields, signatures:payload.signatures, resumeHash: resume ? createHash('sha256').update(resume.buffer).digest('hex') : null})).digest('hex');
  const supabase = getSupabase();
  const { data: existing } = await supabase.from('job_applications').select('id').eq('idempotency_key', idempotencyKey).maybeSingle();
  if (existing) {
    return json({ received: true, duplicate: true });
  }

  const id = randomUUID();
  const pdfPath = `applications/${id}/completed-application.pdf`;
  const resumePath = resume ? `applications/${id}/resume` : null;
  const uploaded = [];
  try {
    const pdfUpload = await supabase.storage.from(BUCKET).upload(pdfPath, pdfBuffer, { contentType: 'application/pdf', upsert: false });
    if (pdfUpload.error) throw pdfUpload.error;
    uploaded.push(pdfPath);
    if (resume) {
      const resumeUpload = await supabase.storage.from(BUCKET).upload(resumePath, resume.buffer, { contentType: resume.contentType, upsert: false });
      if (resumeUpload.error) throw resumeUpload.error;
      uploaded.push(resumePath);
    }
    const { error: insertError } = await supabase.from('job_applications').insert({ id, idempotency_key: idempotencyKey, applicant_name: applicantName, applicant_email: applicantEmail, template_version: TEMPLATE_VERSION, final_pdf_path: pdfPath, resume_path: resumePath, signature_accepted_at: new Date().toISOString() });
    if (insertError) {
      if (insertError.code === '23505') {
        await Promise.all(uploaded.map(filePath=>supabase.storage.from(BUCKET).remove([filePath])));
        const { data: duplicate } = await supabase.from('job_applications').select('id').eq('idempotency_key', idempotencyKey).single();
        if(!duplicate?.id) throw new Error('Duplicate receipt not found.');
        return json({ received: true, duplicate: true });
      }
      throw insertError;
    }
    // Send only after the application has been persisted. Netlify's modern
    // request context automatically provides site-scoped Blobs credentials.
    await notifyApplicationReceived({applicantName,applicationId:id});
    return json({ received: true });
  } catch (error) {
    console.error('Application save failed:', error.code || 'storage or database failure');
    await Promise.all(uploaded.map((path) => supabase.storage.from(BUCKET).remove([path])));
    return json({ error: 'The application could not be saved. Please try again.' }, 502);
  }
};

export default adaptNetlifyHandler(handleApplication);
