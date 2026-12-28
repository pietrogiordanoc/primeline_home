import * as pdfjsLib from 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs';
import {TEMPLATE_FILE, APPLICANT_SIGNATURES, HR_FIELDS, FIELD_LABELS, EXTRA_REQUIRED_FIELDS, relatedChoices, isFilled, getApplicantIdentity, validEmail} from './job-application-fields.js?v=20261228';

const $=id=>document.getElementById(id);
const pdfStage=$('pdfStage');
const navigationBars=['','Bottom'].map(suffix=>({
 previous:$('previousPage'+suffix),next:$('nextPage'+suffix),number:$('pageNumber'+suffix),count:$('pageCount'+suffix),
 out:$('zoomOut'+suffix),in:$('zoomIn'+suffix),zoom:$('zoomValue'+suffix),bottom:Boolean(suffix)
}));
const resumeInput=$('resume');
const syncResume=()=>{
 const file=resumeInput.files[0], button=$('attachResume'), filename=$('resumeFilename');
 button.querySelector('span').textContent=file?'Replace résumé':'Attach résumé';
 filename.hidden=!file;
 filename.textContent=file?file.name:'';
 filename.title=file?file.name:'';
 $('removeResume').hidden=!file;
};
$('attachResume').addEventListener('click',()=>resumeInput.click());
$('removeResume').addEventListener('click',()=>{resumeInput.value='';syncResume();});
resumeInput.addEventListener('change',syncResume);
syncResume();
const fieldState=new Map(), requiredFields=new Set(EXTRA_REQUIRED_FIELDS), pageFields=new Map(), fieldPages=new Map();
const signatureState=new Map();
const isPreview = /^(deploy-preview-|branch-deploy-)/.test(location.hostname) || new URLSearchParams(location.search).get('test')==='1' || ['localhost','127.0.0.1'].includes(location.hostname);
let pdfDocument, currentPage=1, scale=1.25, generation=0, renderTask, ready=false;
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';
const setStatus=(message,error=false)=>{ $('applicationStatus').textContent=message; $('applicationStatus').classList.toggle('is-error',error); };
const setNavigation=()=>{for(const bar of navigationBars){bar.previous.disabled=!ready||currentPage<=1;bar.next.disabled=!ready||currentPage>=pdfDocument.numPages;bar.number.disabled=!ready;bar.number.value=currentPage;bar.out.disabled=!ready||scale<=.5;bar.in.disabled=!ready||scale>=2.2;bar.zoom.textContent=ready?`${Math.round(scale*100)}%`:'…';} $('openReviewModal').disabled=!ready; $('finalPageActions').hidden=!ready||currentPage!==pdfDocument.numPages;};
const isComplete=name=>APPLICANT_SIGNATURES.includes(name)?signatureState.has(name):isFilled(fieldState.get(name));
const updateProgress=()=>{ const required=[...requiredFields,...APPLICANT_SIGNATURES]; $('requiredCount').textContent=`${required.filter(isComplete).length} / ${required.length}`; };
const viewportRect=(viewport,rect)=>{const a=viewport.convertToViewportRectangle(rect);return {left:Math.min(a[0],a[2]),top:Math.min(a[1],a[3]),width:Math.abs(a[2]-a[0]),height:Math.abs(a[3]-a[1])};};
const cropInk=pad=>{const ctx=pad.getContext('2d'), pixels=ctx.getImageData(0,0,pad.width,pad.height).data;let left=pad.width,top=pad.height,right=-1,bottom=-1;for(let y=0;y<pad.height;y++)for(let x=0;x<pad.width;x++)if(pixels[(y*pad.width+x)*4+3]>0){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}if(right<left||bottom<top)return null;const c=document.createElement('canvas');c.width=right-left+1;c.height=bottom-top+1;c.getContext('2d').drawImage(pad,left,top,c.width,c.height,0,0,c.width,c.height);return c.toDataURL('image/png');};
const padMap=new Map([
 ['Signature Field 1',['signaturePad','clearSignature']],['Signature Field 3',['authorizationPad','clearAuthorization']]
]);
const reviewModal=$('reviewModal'), modalStatus=$('modalStatus');
const setModalStatus=(msg,error=false)=>{modalStatus.textContent=msg;modalStatus.hidden=false;modalStatus.classList.toggle('is-error',error);};
const openReview=(target)=>{const finalPage=currentPage===pdfDocument.numPages;modalStatus.hidden=true;$('reviewModalTitle').textContent=finalPage?'Sign & Submit':'Sign application';$('reviewModalLead').textContent=finalPage?'Draw your signature, confirm your information, then submit your application to Prime Line.':'Draw your signature, then continue completing your application.';$('reviewConfirmRow').hidden=!finalPage;$('submitApplication').hidden=!finalPage;$('doneSigning').hidden=finalPage;reviewModal.hidden=false;if(target){const pad=$(padMap.get(target)[0]);pad.scrollIntoView({block:'center',behavior:'smooth'});}};
const renderSignatureButton=(btn,name)=>{ btn.replaceChildren();if(signatureState.has(name)){btn.classList.remove('needs-completion');const img=new Image();img.src=signatureState.get(name);img.alt='Signature drawn';btn.classList.add('signed');btn.append(img);}else{btn.classList.remove('signed');btn.textContent='Click to sign';}};
const refreshSignatureButtons=()=>pdfStage.querySelectorAll('.pdf-signature').forEach(btn=>renderSignatureButton(btn,btn.dataset.fieldName));
const styleControl=(control,box)=>{Object.assign(control.style,{left:`${box.left}px`,top:`${box.top}px`,width:`${box.width}px`,height:`${box.height}px`,fontSize:`${Math.max(7,Math.min(16,box.height*.62))}px`});};
const makeControl=(annotation,box)=>{
 const name=annotation.fieldName;
 if(HR_FIELDS.has(name))return null;
 if(annotation.fieldType==='Sig'){
  if(!APPLICANT_SIGNATURES.includes(name))return null;
  const btn=document.createElement('button');btn.type='button';btn.className='pdf-signature';btn.dataset.fieldName=name;btn.setAttribute('aria-label',FIELD_LABELS[name]);styleControl(btn,box);renderSignatureButton(btn,name);btn.addEventListener('click',()=>openReview(name));return btn;
 }
 const isRadio=annotation.fieldType==='Btn'&&annotation.radioButton, isCheckbox=annotation.fieldType==='Btn'&&!annotation.radioButton;
 const isMultiline=annotation.fieldType==='Tx'&&(annotation.multiLine||(annotation.fieldFlags&4096));
 const control=document.createElement(isMultiline?'textarea':'input');control.name=name;control.dataset.fieldName=name;control.setAttribute('aria-label',FIELD_LABELS[name]||`${name}, page ${currentPage}`);control.autocomplete='off';styleControl(control,box);
 if(isCheckbox){control.type='checkbox';control.checked=fieldState.get(name)===true;}
 else if(isRadio){control.type='radio';control.value=annotation.buttonValue||annotation.exportValue;control.checked=fieldState.get(name)===control.value;}
 else{if(!isMultiline)control.type=name==='Text Field 15'?'email':'text';control.value=String(fieldState.get(name)??annotation.fieldValue??'');control.maxLength=annotation.maxLen||500;if(isMultiline)control.style.resize='none';}
 if(requiredFields.has(name))control.setAttribute('aria-required','true');
 control.addEventListener('input',()=>{control.classList.remove('needs-completion');if(isRadio&&!control.checked)return;const value=isCheckbox?control.checked:control.value;fieldState.set(name,value);if(isCheckbox&&value){for(const other of relatedChoices(name)){fieldState.set(other,false);const sibling=pdfStage.querySelector(`[data-field-name="${CSS.escape(other)}"]`);if(sibling)sibling.checked=false;}}updateProgress();});
 return control;
};
const renderPage=async(index)=>{
 const id=++generation; if(renderTask)renderTask.cancel();
 const page=await pdfDocument.getPage(index);if(id!==generation)return;
 const viewport=page.getViewport({scale});const shell=document.createElement('div');shell.className='pdf-page';shell.style.width=`${viewport.width}px`;shell.style.height=`${viewport.height}px`;
 const canvas=document.createElement('canvas'),ratio=Math.min(devicePixelRatio||1,2);canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);canvas.style.width=`${viewport.width}px`;canvas.style.height=`${viewport.height}px`;shell.append(canvas);
 const layer=document.createElement('div');layer.className='annotation-layer';shell.append(layer);pdfStage.replaceChildren(shell);
 for(const a of pageFields.get(index)||[]){const rect=index===2&&a.fieldName==='Text Field 37'?[a.rect[0],a.rect[1]-12.17,a.rect[2],a.rect[3]-12.17]:a.rect;const c=makeControl(a,viewportRect(viewport,rect));if(c)layer.append(c);}
 try{renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0],annotationMode:pdfjsLib.AnnotationMode.DISABLE});await renderTask.promise;}catch(e){if(e.name==='RenderingCancelledException')return;throw e;}
 if(id!==generation)return;updateProgress();setNavigation();
 const readOnly=!(pageFields.get(index)||[]).length;
 setStatus(`${isPreview?'TEST ONLY — use fictitious information. ':''}${readOnly?'Read this information before signing.': 'Complete the original application. Values are preserved as you move between pages.'}${innerWidth<761?' Zoom and scroll horizontally as needed; a larger screen is recommended.':''}`);
};
const firstMissingBefore=target=>[...requiredFields,...APPLICANT_SIGNATURES]
 .filter(name=>fieldPages.has(name)&&fieldPages.get(name)<target&&!isComplete(name))
 .sort((a,b)=>fieldPages.get(a)-fieldPages.get(b))[0];
const goToPage=async(value,anchor)=>{if(!ready)return;
 const target=Math.min(Math.max(Math.trunc(Number(value))||1,1),pdfDocument.numPages);
 if(target>currentPage){
  const missing=firstMissingBefore(target);
  if(missing){
   const missingPage=fieldPages.get(missing);
   if(missingPage!==currentPage){
    currentPage=missingPage;setNavigation();
    try{await renderPage(currentPage);}catch(e){setStatus('Could not render this page. Please try again.',true);return;}
   }
   setNavigation();
   setStatus(`Complete the required field before continuing: ${FIELD_LABELS[missing]||missing} (page ${missingPage}).`,true);
   const control=pdfStage.querySelector(`[data-field-name="${CSS.escape(missing)}"]`);
   if(control){control.classList.add('needs-completion');control.focus({preventScroll:true});control.scrollIntoView({block:'center',behavior:'smooth'});}
   return;
  }
 }
 currentPage=target;setNavigation();const expected=generation+1;try{await renderPage(currentPage);if(expected===generation&&anchor==='page')pdfStage.scrollIntoView({block:'start'});else if(expected===generation&&anchor==='bottom')$('bottomPdfControls').scrollIntoView({block:'end'});}catch(e){setStatus('Could not render this page. Please try again.',true);console.error(e);}};
for(const bar of navigationBars){
 const pageAnchor=bar.bottom?'page':undefined,zoomAnchor=bar.bottom?'bottom':undefined;
 bar.previous.addEventListener('click',()=>goToPage(currentPage-1,pageAnchor));
 bar.next.addEventListener('click',()=>goToPage(currentPage+1,pageAnchor));
 bar.number.addEventListener('change',()=>goToPage(bar.number.value,pageAnchor));
 bar.out.addEventListener('click',()=>{scale=Math.max(.5,scale-.1);goToPage(currentPage,zoomAnchor);});
 bar.in.addEventListener('click',()=>{scale=Math.min(2.2,scale+.1);goToPage(currentPage,zoomAnchor);});
}
for(const [name,[padId,clearId]] of padMap){const pad=$(padId),ctx=pad.getContext('2d');let drawing=false,moved=false;const point=e=>{const r=pad.getBoundingClientRect();return{x:(e.clientX-r.left)*pad.width/r.width,y:(e.clientY-r.top)*pad.height/r.height};};ctx.strokeStyle='#16264a';ctx.lineWidth=3;ctx.lineCap='round';pad.addEventListener('pointerdown',e=>{drawing=true;moved=false;pad.setPointerCapture(e.pointerId);const p=point(e);ctx.beginPath();ctx.moveTo(p.x,p.y);});pad.addEventListener('pointermove',e=>{if(!drawing)return;const p=point(e);ctx.lineTo(p.x,p.y);ctx.stroke();moved=true;});const end=()=>{if(drawing&&moved){const ink=cropInk(pad);if(ink)signatureState.set(name,ink);refreshSignatureButtons();updateProgress();}drawing=false;};pad.addEventListener('pointerup',end);pad.addEventListener('pointercancel',end);$(clearId).addEventListener('click',()=>{ctx.clearRect(0,0,pad.width,pad.height);signatureState.delete(name);refreshSignatureButtons();updateProgress();});}
$('openReviewModal').addEventListener('click',()=>openReview());$('doneSigning').addEventListener('click',()=>{reviewModal.hidden=true;});$('closeReviewModal').addEventListener('click',()=>{reviewModal.hidden=true;});$('closeSuccessModal').addEventListener('click',()=>{$('successModal').hidden=true;});
const readFileAsDataUrl=file=>new Promise((resolve,reject)=>{if(!file)return resolve(null);if(file.size>4*1024*1024)return reject(new Error('Résumé must be 4 MB or smaller.'));const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the résumé.'));reader.readAsDataURL(file);});
let downloadObjectUrl;
$('submitApplication').addEventListener('click',async()=>{
 if(!ready||currentPage!==pdfDocument.numPages)return;
 const missing=[...requiredFields,...APPLICANT_SIGNATURES].filter(n=>!isComplete(n));
 if(missing.length){const pages=[...new Set(missing.map(n=>fieldPages.get(n)).filter(Boolean))].sort((a,b)=>a-b);return setModalStatus(`Please complete ${missing.length} required field(s) or signatures${pages.length?` on page(s) ${pages.join(', ')}`:''}.`,true);}
 const fields=Object.fromEntries(fieldState),identity=getApplicantIdentity(fields);if(!validEmail(identity.email))return setModalStatus('Please enter a valid email address on page 1.',true);
 if(!$('reviewConfirmation').checked)return setModalStatus('Please confirm that your information is accurate.',true);
 const button=$('submitApplication');button.disabled=true;setModalStatus(isPreview?'Generating test PDF; nothing will be sent...':'Submitting securely...');
 try{
  const resume=await readFileAsDataUrl($('resume').files[0]);
  const response=await fetch('/api/careers/submit-application',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields,signatures:Object.fromEntries(signatureState),resume,testMode:isPreview,confirmed:true})});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not submit the application.');
  if(isPreview){if(!result.testMode||!result.pdfBase64)throw new Error('Test PDF was not returned.');if(downloadObjectUrl)URL.revokeObjectURL(downloadObjectUrl);downloadObjectUrl=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.pdfBase64),c=>c.charCodeAt(0))],{type:'application/pdf'}));$('modalDownloadApplication').href=downloadObjectUrl;$('successModalTitle').textContent='Test PDF generated';$('successMessage').textContent='Test only: no application, résumé or email was sent or saved.';}
  else{if(!result.received)throw new Error('Application receipt was not confirmed.');$('modalDownloadApplication').hidden=!result.downloadUrl;if(result.downloadUrl)$('modalDownloadApplication').href=result.downloadUrl;}
  reviewModal.hidden=true;$('successModal').hidden=false;
 }catch(e){button.disabled=false;setModalStatus(e.message,true);}finally{if(isPreview)button.disabled=false;}
});
setNavigation();if(isPreview){$('previewBadge').hidden=false;$('submitApplication').textContent='Generate test PDF';}
try{
 pdfDocument=await pdfjsLib.getDocument(`../PDF/${TEMPLATE_FILE}`).promise;for(const bar of navigationBars){bar.count.textContent=pdfDocument.numPages;bar.number.max=pdfDocument.numPages;}
 for(let i=1;i<=pdfDocument.numPages;i++){const page=await pdfDocument.getPage(i);const widgets=(await page.getAnnotations({intent:'display'})).filter(a=>a.subtype==='Widget'&&a.fieldName);pageFields.set(i,widgets);for(const a of widgets){fieldPages.set(a.fieldName,i);if(!HR_FIELDS.has(a.fieldName)&&a.fieldType!=='Sig'&&(a.fieldFlags&2))requiredFields.add(a.fieldName);if(!HR_FIELDS.has(a.fieldName)&&a.fieldType==='Tx'&&a.fieldValue)fieldState.set(a.fieldName,a.fieldValue);}}
 const page=await pdfDocument.getPage(1),base=page.getViewport({scale:1});scale=Math.max(.6,Math.min(2.2,(pdfStage.clientWidth-(innerWidth<761?24:72))/base.width));ready=true;await goToPage(1);
}catch(e){ready=false;setNavigation();setStatus('The application PDF could not be loaded. Please try again later.',true);console.error(e);}
