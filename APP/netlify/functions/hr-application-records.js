import { adaptNetlifyHandler } from '../shared/adapt-netlify-handler.js';
import { authorizeHrRequest } from '../shared/hr-application-access.js';
const PAGE_SIZE=10,BUCKET='prime-line-home-documents';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply=(body,statusCode=200)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},body:JSON.stringify(body)});
export const createRecordsHandler=({authorize=authorizeHrRequest}={})=>async(event)=>{
  if(event.httpMethod!=='GET')return reply({error:'Method not allowed.'},405);
  const auth=await authorize(event,{allowViewer:true});
  if(!auth.ok)return reply({error:'Authorized HR or Super Admin access required.'},auth.status);
  const {client,mode}=auth,params=event.queryStringParameters||{},id=params.applicationId,action=params.action||'list';
  if(action==='session')return reply({authorized:true,mode});
  if(id&&!UUID.test(id))return reply({error:'Invalid application.'},400);
  try{
    if(action==='download'){
      if(!id||!['pdf','resume'].includes(params.document))return reply({error:'Invalid document.'},400);
      const column=params.document==='resume'?'resume_path':'final_pdf_path';
      const {data,error}=await client.from('job_applications').select(column).eq('id',id).maybeSingle();
      if(error)return reply({error:'Could not retrieve document.'},503);
      const path=data?.[column];
      if(!path||!path.startsWith(`applications/${id}/`))return reply({error:'Document not found.'},404);
      const signed=await client.storage.from(BUCKET).createSignedUrl(path,600);
      if(signed.error||!signed.data?.signedUrl)return reply({error:'Could not retrieve document.'},503);
      return reply({downloadUrl:signed.data.signedUrl});
    }
    if(action!=='list')return reply({error:'Invalid request.'},400);
    const page=Number(params.page||0);
    if(!Number.isInteger(page)||page<0||page>100000)return reply({error:'Invalid page.'},400);
    const q=String(params.search||'').slice(0,100).replace(/[^\p{L}\p{N} @.+'-]/gu,' ').trim();
    let request=client.from('job_applications').select('id,submitted_at,applicant_name,applicant_email,status,resume_path',{count:'exact'}).order('submitted_at',{ascending:false}).order('id',{ascending:false});
    if(id)request=request.eq('id',id);
    else if(q){const pattern=JSON.stringify('%'+q+'%');request=request.or(`applicant_name.ilike.${pattern},applicant_email.ilike.${pattern}`);}
    const {data,error,count}=await request.range(page*PAGE_SIZE,page*PAGE_SIZE+PAGE_SIZE-1);
    if(error)return reply({error:'Could not load applications.'},503);
    return reply({records:data.map(({resume_path,...row})=>({...row,hasResume:Boolean(resume_path)})),count:count||0,pageSize:PAGE_SIZE});
  }catch{return reply({error:'Application records unavailable.'},503);}
};
export default adaptNetlifyHandler(createRecordsHandler());
