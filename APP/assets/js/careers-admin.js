import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://txpaodpyejwyhahdnrlu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_wN3nsuAd3D47oBVr_BLS2w_YS-oFnf0';
const BUCKET = 'prime-line-home-documents';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const loginSection = document.querySelector('#loginSection');
const listSection = document.querySelector('#listSection');
const loginStatus = document.querySelector('#loginStatus');
const listStatus = document.querySelector('#listStatus');
const applicationsBody = document.querySelector('#applicationsBody');

const setLoginStatus = (message, isError = false) => {
  loginStatus.textContent = message;
  loginStatus.classList.toggle('is-error', isError);
};

const setListStatus = (message, isError = false) => {
  listStatus.textContent = message;
  listStatus.classList.toggle('is-error', isError);
};

const formatDate = (value) => (value ? new Date(value).toLocaleString() : '—');

const recordsEndpoint='/.netlify/functions/hr-application-records';
const viewerEndpoint='/.netlify/functions/hr-viewer-access';
const accessFragment=new URLSearchParams(location.hash.slice(1));
const accessToken=accessFragment.get('access');

const viewerRequest=async body=>{const response=await fetch(viewerEndpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body)});const result=await response.json();if(!response.ok){const error=Error(result.error||'Access unavailable.');error.renewalRequired=result.renewalRequired;throw error;}return result;};
const viewerStatus=document.querySelector('#viewerLinkStatus');
const renewButton=document.querySelector('#renewViewerLink');
renewButton.addEventListener('click',async()=>{renewButton.disabled=true;viewerStatus.textContent='Requesting renewed access…';try{const result=await viewerRequest({action:'renew',token:accessToken});viewerStatus.textContent=result.message;renewButton.hidden=true;}catch(error){viewerStatus.textContent=error.message;}finally{renewButton.disabled=false;}});
document.querySelector('#viewerLinkForm').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;viewerStatus.textContent='Requesting access…';try{const result=await viewerRequest({action:'request',email:document.querySelector('#viewerEmail').value});viewerStatus.textContent=result.message;}catch(error){viewerStatus.textContent=error.message;}finally{button.disabled=false;}});
let mode=null;
const requestHeaders=async()=>{
  if(mode==='admin'||mode==='viewer')return {};
  const {data:{session}}=await supabase.auth.getSession();
  return session?.access_token?{Authorization:'Bearer '+session.access_token}:{};
};
const recordsRequest=async params=>{
  const response=await fetch(recordsEndpoint+'?'+new URLSearchParams(params),{headers:await requestHeaders(),credentials:'same-origin',cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Application records unavailable.');
  return data;
};
const linkButton = (label, id, type) => {
  const button=document.createElement('button');button.type='button';button.className='hr-button';button.textContent=label;
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try{const data=await recordsRequest({action:'download',applicationId:id,document:type});
      if(!data.downloadUrl)throw Error('Document unavailable.');
      const link=document.createElement('a');link.href=data.downloadUrl;link.target='_blank';link.rel='noopener';link.click();
    }catch(error){setListStatus(error.message,true);}
    finally{button.disabled=false;}
  });
  return button;
};

const PAGE_SIZE=10;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let page=0, query='', loadVersion=0, count=0, currentUser=null;
let directId=new URLSearchParams(location.search).get('application');
if(!uuid.test(directId||''))directId=null;
const searchInput=document.querySelector('#applicationSearch'), previous=document.querySelector('#previousApplications'), next=document.querySelector('#nextApplications');
const range=document.querySelector('#applicationRange');
const dialog=document.querySelector('#resendDialog'), dialogRecipients=document.querySelector('#resendRecipients'), resendStatus=document.querySelector('#resendStatus'), confirmResend=document.querySelector('#confirmResend');
let resendApplication=null,operationId=null,resendBusy=false,resendVersion=0;
const noticeEndpoint='/.netlify/functions/resend-application-notice';
const setResendStatus=(text,error=false)=>{resendStatus.textContent=text;resendStatus.classList.toggle('is-error',error);};
const callNotice=async(method,applicationId,body)=>{
  const response=await fetch(noticeEndpoint+(method==='GET'?'?applicationId='+encodeURIComponent(applicationId):''),{
    method,credentials:'same-origin',headers:{...await requestHeaders(),...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',...(body?{body:JSON.stringify(body)}:{})
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Notification failed.');
  return result;
};
const closeResend=()=>{if(resendBusy)return;resendVersion++;dialog.close();resendApplication=null;operationId=null;dialogRecipients.replaceChildren();};
document.querySelector('#cancelResend').addEventListener('click',closeResend);
dialog.addEventListener('cancel',event=>{event.preventDefault();closeResend();});
const selectedRecipients=()=>[...dialogRecipients.querySelectorAll('input:checked')].map(i=>i.value);
const openResend=async applicationId=>{
  const version=++resendVersion;
  resendApplication=applicationId;operationId=crypto.randomUUID();dialogRecipients.replaceChildren();confirmResend.disabled=true;setResendStatus('Loading recipients…');dialog.showModal();
  try{
    const result=await callNotice('GET',applicationId);
    if(version!==resendVersion||!dialog.open)return;
    for(const entry of result.recipients){
      const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.value=entry.id;box.checked=true;
      box.addEventListener('change',()=>{confirmResend.disabled=selectedRecipients().length===0;});
      label.append(box,document.createTextNode(entry.email));dialogRecipients.append(label);
    }
    confirmResend.disabled=!result.recipients.length;
    setResendStatus(result.recipients.length?'Only the selected recipients will receive the notice.':'No enabled recipients. Configure them in Employment Applications.');
  }catch(error){if(version===resendVersion)setResendStatus(error.message,true);}
};
confirmResend.addEventListener('click',async()=>{
  if(resendBusy||!resendApplication)return;
  const recipientIds=selectedRecipients();
  if(!recipientIds.length)return;
  resendBusy=true;confirmResend.disabled=true;document.querySelector('#cancelResend').disabled=true;
  const boxes=[...dialogRecipients.querySelectorAll('input')];boxes.forEach(b=>b.disabled=true);setResendStatus('Sending notice…');
  try{
    const result=await callNotice('POST',resendApplication,{applicationId:resendApplication,recipientIds,operationId});
    if(!result.acceptedByResend)throw Error('Send could not be confirmed.');
    setListStatus(`Notice accepted by Resend for ${result.recipientCount} recipient(s).`);
    resendBusy=false;closeResend();
  }catch(error){setResendStatus(error.message,true);}
  finally{resendBusy=false;document.querySelector('#cancelResend').disabled=false;if(dialog.open){boxes.forEach(b=>b.disabled=false);confirmResend.disabled=false;}}
});

const loadApplications = async () => {
  const version=++loadVersion;
  applicationsBody.replaceChildren();previous.disabled=next.disabled=true;setListStatus('Loading applications...');
  let data;
  try {
    const result=await recordsRequest({action:'list',page:String(page),...(query?{search:query}:{}),...(directId?{applicationId:directId}:{})});
    if(version!==loadVersion)return;
    data=result.records;count=result.count||0;
  }catch(error){if(version===loadVersion)setListStatus(error.message,true);return;}
  for(const row of data){
    const tr=document.createElement('tr');
    [formatDate(row.submitted_at),row.applicant_name,row.applicant_email,row.status].forEach(value=>{const td=document.createElement('td');td.textContent=value;tr.append(td);});
    const pdfCell=document.createElement('td');pdfCell.append(linkButton('Open PDF',row.id,'pdf'));tr.append(pdfCell);
    const resumeCell=document.createElement('td');if(row.hasResume)resumeCell.append(linkButton('Open résumé',row.id,'resume'));else resumeCell.textContent='—';tr.append(resumeCell);
    if(mode!=='viewer'){const actions=document.createElement('td'),button=document.createElement('button');button.type='button';button.className='hr-button';button.textContent='Resend';button.addEventListener('click',()=>openResend(row.id));actions.append(button);tr.append(actions);}
    applicationsBody.append(tr);
  }
  previous.disabled=page===0;next.disabled=(page+1)*PAGE_SIZE>=count;
  range.textContent=count?`${page*PAGE_SIZE+1}–${Math.min((page+1)*PAGE_SIZE,count)} of ${count}`:'0 applications';
  setListStatus(count?'':'No applications found.');
};
const resetSearch=()=>{query='';searchInput.value='';directId=null;page=0;history.replaceState(null,'',location.pathname);loadApplications();};
document.querySelector('#searchApplications').addEventListener('submit',event=>{event.preventDefault();directId=null;query=searchInput.value.trim();page=0;history.replaceState(null,'',location.pathname);loadApplications();});
document.querySelector('#clearSearch').addEventListener('click',resetSearch);
document.querySelector('#reloadApplications').addEventListener('click',loadApplications);
previous.addEventListener('click',()=>{if(page>0){page--;loadApplications();}});
next.addEventListener('click',()=>{if((page+1)*PAGE_SIZE<count){page++;loadApplications();}});
const showSignedIn=async session=>{
  if(mode==='admin'||mode==='viewer')return;
  if(!['hr','admin'].includes(session.user.app_metadata?.role)){
    loginSection.hidden=false;listSection.hidden=true;setLoginStatus('An authorized HR account is required.',true);return;
  }
  if(currentUser===session.user.id&&!listSection.hidden)return;
  mode='hr';currentUser=session.user.id;loginSection.hidden=true;listSection.hidden=false;await loadApplications();
};
const showSignedOut=()=>{
  if(mode==='admin'||mode==='viewer')return;mode=null;currentUser=null;loadVersion++;applicationsBody.replaceChildren();if(dialog.open)dialog.close();dialogRecipients.replaceChildren();resendApplication=null;operationId=null;resendVersion++;loginSection.hidden=false;listSection.hidden=true;
};

document.querySelector('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  setLoginStatus('Signing in...');
  const email = document.querySelector('#loginEmail').value.trim();
  const password = document.querySelector('#loginPassword').value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) setLoginStatus(error.message, true);
});

document.querySelector('#signOutButton').addEventListener('click',async()=>{
  if(mode==='admin'){location.href='/admin/?view=careers';return;}
  if(mode==='viewer'){try{await viewerRequest({action:'logout'});location.reload();}catch(error){setListStatus(error.message,true);}return;}
  await supabase.auth.signOut();
});

// Reuse the existing Super Admin cookie. Only HR staff without that session
// need the pre-existing HR sign-in page. No second login for Super Admin.
if(accessToken){try{await viewerRequest({action:'redeem',token:accessToken});history.replaceState(null,'',location.pathname+location.search);}catch(error){viewerStatus.textContent=error.message;if(error.renewalRequired){renewButton.hidden=false;document.querySelector('#viewerLinkForm').hidden=true;}}}
try{
  const response=await fetch(recordsEndpoint+'?action=session',{credentials:'same-origin',cache:'no-store'});
  if(response.ok){const result=await response.json();if(result.authorized&&['admin','viewer'].includes(result.mode)){mode=result.mode;loginSection.hidden=true;listSection.hidden=false;document.querySelector('#resendColumn').hidden=mode==='viewer';document.querySelector('#signOutButton').textContent=mode==='admin'?'Back to Administration':'Sign out';await loadApplications();}}
}catch{ /* Existing HR sign-in remains available. */ }
if(mode!=='admin'&&mode!=='viewer'){
  supabase.auth.onAuthStateChange((_event,session)=>{setTimeout(()=>{if(session?.user)showSignedIn(session);else showSignedOut();},0);});
  const {data:{session}}=await supabase.auth.getSession();
  if(session?.user)await showSignedIn(session);else showSignedOut();
}
