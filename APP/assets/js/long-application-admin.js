const endpoint='/api/admin/contact-routing?form=application';
const select=id=>document.getElementById(id);
let config=null, saved='', busy=false;
const list=select('longApplicationRecipients'), toggle=select('longApplicationEnabled'), input=select('newLongApplicationEmail'), form=select('addLongApplicationRecipient'), save=select('saveLongApplication'), status=select('longApplicationStatus'), from=select('longApplicationFrom'), reload=select('reloadLongApplication');
const snapshot=()=>JSON.stringify({notificationsEnabled:config?.notificationsEnabled,generalRecipients:config?.generalRecipients});
export const isLongApplicationDirty=()=>Boolean(config&&(snapshot()!==saved||input.value.trim()));
const message=(text,error=false,dirty=false)=>{status.textContent=text;status.classList.toggle('is-error',error);status.classList.toggle('is-dirty',dirty);};
const controls=()=>{for(const element of [toggle,input,form.querySelector('button'),save])element.disabled=!config||busy;reload.disabled=busy;};
const change=()=>message(isLongApplicationDirty()?'Unsaved changes — save to apply.':'All changes are saved.',false,isLongApplicationDirty());
const render=()=>{
  list.replaceChildren();
  toggle.checked=config?.notificationsEnabled===true;
  from.textContent=config?.fromAddress||'Not configured';
  if(!config)return;
  for(const recipient of config.generalRecipients){
    const row=document.createElement('div');row.className='admin-recipient-row';
    const email=document.createElement('span');email.className='admin-recipient-email';email.textContent=recipient.email;
    const label=document.createElement('label');label.className='admin-toggle-label';
    const check=document.createElement('input');check.type='checkbox';check.checked=recipient.enabled;check.disabled=busy;
    check.setAttribute('aria-label','Enable '+recipient.email+' for long application');
    check.addEventListener('change',()=>{recipient.enabled=check.checked;change();});
    label.append(check,document.createTextNode(' Enabled'));
    const remove=document.createElement('button');remove.type='button';remove.className='admin-text-button';remove.textContent='Remove';remove.disabled=busy;
    remove.addEventListener('click',()=>{config.generalRecipients=config.generalRecipients.filter(r=>r.id!==recipient.id);render();change();});
    row.append(email,label,remove);list.append(row);
  }
};
const request=async(method,body)=>{
  const response=await fetch(endpoint,{method,credentials:'same-origin',cache:'no-store',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Long application settings are unavailable.');
  return result;
};
export const loadLongApplication=async()=>{
  if(busy)return;
  busy=true;config=null;controls();render();message('Loading long application settings...');
  try{config=await request('GET');saved=snapshot();input.value='';render();message(config.updatedAt?'Last saved: '+new Date(config.updatedAt).toLocaleString():config.generalRecipients.length?'Current notification settings (not yet customized).':'No recipients configured. Application notifications will not be sent.');}
  catch(error){message(error.message,true);}
  finally{busy=false;controls();render();}
};
toggle.addEventListener('change',()=>{if(config){config.notificationsEnabled=toggle.checked;change();}});
input.addEventListener('input',change);
form.addEventListener('submit',event=>{
  event.preventDefault();if(!config||busy)return;
  const email=input.value.trim();
  if(config.generalRecipients.some(r=>r.email.toLowerCase()===email.toLowerCase()))return message('That recipient is already in the list.',true);
  if(config.generalRecipients.length>=30)return message('Keep no more than 30 recipients.',true);
  config.generalRecipients.push({id:crypto.randomUUID(),email,enabled:true});input.value='';render();change();
});
reload.addEventListener('click',()=>{if(!isLongApplicationDirty()||window.confirm('Discard unsaved long application settings?'))loadLongApplication();});
save.addEventListener('click',async()=>{
  if(!config||busy)return;
  if(input.value.trim())return message('Add or clear the entered email before saving.',true);
  if((!config.notificationsEnabled||!config.generalRecipients.some(r=>r.enabled))&&!window.confirm('No notification emails will be sent for new long applications. Applications will still be stored in HR. Continue?'))return;
  busy=true;controls();render();message('Saving long application settings...');
  try{config=await request('PUT',{notificationsEnabled:config.notificationsEnabled,generalRecipients:config.generalRecipients});saved=snapshot();render();message('Saved: '+new Date(config.updatedAt).toLocaleString());}
  catch(error){message(error.message,true);}
  finally{busy=false;controls();render();}
});
