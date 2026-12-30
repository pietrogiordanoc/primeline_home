/* Shared customer/staff catalog entry. All authorization stays server-side. */
(() => {
  const post = async (url, body) => {
    const response = await fetch(url, { method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) });
    let result;
    try { result = await response.json(); } catch { result = {}; }
    return { response, result };
  };
  const entryUrl = '/api/catalog/guest/entry';
  const staffDomain = /@primelinedist\.com$/i;
  const mount = (root, options = {}) => {
    if (!root || root.dataset.mounted) return;
    root.dataset.mounted = 'true';
    root.innerHTML = `
      <form data-entry-email>
        <label>Email address<input name="email" type="email" autocomplete="email" placeholder="Your email address" maxlength="254" required></label>
        <button type="submit">SEND ACCESS CODE</button>
      </form>
      <form data-entry-code hidden>
        <label>Access code<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" required></label>
        <button type="submit">CONTINUE</button>
      </form>
      <section data-entry-renew hidden>
        <h3>Catalog Access Renewal</h3>
        <p>Your catalog access has expired. Complete the form below to request a renewal.</p>
        <form data-entry-renew-form>
          <label>Email address<input name="identity" type="email" readonly></label>
          <div class="pl-entry-fields">
            <label>Full name (optional)<input name="name" autocomplete="name" maxlength="120" placeholder="Full name"></label>
            <label>Company (optional)<input name="company" autocomplete="organization" maxlength="160" placeholder="Company name"></label>
          </div>
          <label>Additional message (optional)<textarea name="message" rows="3" maxlength="1500" placeholder="Add a message to your sales representative..."></textarea></label>
          <button type="submit">REQUEST ACCESS RENEWAL</button>
        </form>
        <div class="pl-entry-seller" data-entry-seller hidden>
          <small>YOUR SALES REPRESENTATIVE</small><strong data-seller-name></strong><span data-seller-email></span>
        </div>
      </section>
      <p data-entry-status class="pl-entry-status" role="status" aria-live="polite"></p>
      <button type="button" class="pl-entry-back" data-entry-back hidden>Use a different email</button>
      <p class="pl-entry-help" data-entry-help>Need catalog access? Contact your Prime Line sales representative or <a href="/?contact=1" data-entry-contact>contact Customer Service</a>.</p>
    `;
    const q = s => root.querySelector(s);
    const emailForm=q('[data-entry-email]'), codeForm=q('[data-entry-code]'), renewal=q('[data-entry-renew]'),
      renewForm=q('[data-entry-renew-form]'), status=q('[data-entry-status]'), back=q('[data-entry-back]');
    const emailField=emailForm.elements.email, codeField=codeForm.elements.code;
    const setStatus=(message,error=false)=>{status.textContent=message; status.classList.toggle('is-error',error);};
    let email='', staff=false, busy=false;
    const show = state => {
      emailForm.hidden=state!=='email';
      codeForm.hidden=state!=='code';
      renewal.hidden=state!=='expired';
      back.hidden=state==='email';
      q('[data-entry-help]').hidden=state==='expired'||state==='submitted';
    };
    const reset=()=>{email='';staff=false;codeField.value='';show('email');setStatus('');emailField.focus();};
    const run=async (form, action)=>{
      if(busy)return;
      busy=true;const button=form.querySelector('button');button.disabled=true; back.disabled=true;
      try{await action();}catch(e){setStatus(e.message||'The request could not be completed. Please try again.',true);}
      finally{button.disabled=false;back.disabled=false;busy=false;}
    };
    back.addEventListener('click',reset);
    q('[data-entry-contact]').addEventListener('click',e=>{if(options.onContact){e.preventDefault();options.onContact();}});
    emailForm.addEventListener('submit',e=>{
      e.preventDefault();
      run(emailForm,async()=>{
        email=emailField.value.trim().toLowerCase(); staff=staffDomain.test(email)&&options.allowStaff;
        if(!emailForm.reportValidity())return;
        if(staffDomain.test(email)&&!options.allowStaff){window.location.assign('/');return;}
        setStatus('Sending your access code...');
        const {response,result}=staff?await post('/api/access/request-code',{email,resource:'catalog-pdf'}):await post(entryUrl,{action:'request',email});
        if(!response.ok)throw Error(result.error||'We could not send the code. Please try again.');
        if(!staff&&result.state==='unavailable'){
          setStatus(result.message||'No eligible catalog invitation was found. Contact your sales representative.',true);return;
        }
        if(!staff&&result.state!=='code')throw Error('We could not send the code. Please try again.');
        const digits=staff?3:6;
        codeField.maxLength=digits;codeField.pattern=`[0-9]{${digits}}`;codeField.placeholder='0'.repeat(digits);
        codeField.value='';show('code');setStatus(`Enter the ${digits}-digit code sent to ${email}. It expires in 10 minutes.`);codeField.focus();
      });
    });
    codeField.addEventListener('input',()=>{codeField.value=codeField.value.replace(/\D/g,'').slice(0,staff?3:6);});
    codeForm.addEventListener('submit',e=>{
      e.preventDefault();
      run(codeForm,async()=>{
        setStatus('Checking your code...');
        const body=staff?{email,code:codeField.value,resource:'catalog-pdf'}:{action:'verify',email,code:codeField.value};
        const url=staff?'/api/access/verify-code':entryUrl;
        let {response,result}=await post(url,body);
        if(!staff&&response.status===428)({response,result}=await post(url,body));
        if(!response.ok)throw Error(result.error||'That code is incorrect or has expired.');
        codeField.value='';
        if(staff||(result.authenticated===true&&result.resource==='catalog-guest')){
          window.location.assign(staff?'/catalog-pdf/':'/catalog-pdf/guest/');return;
        }
        if(result.state==='expired'){
          renewForm.elements.identity.value=email;
          renewForm.elements.name.value=result.name||'';renewForm.elements.company.value=result.company||'';
          renewForm.elements.message.value='';
          q('[data-seller-name]').textContent=result.sellerName||'';
          q('[data-seller-email]').textContent=result.sellerEmail||'';
          q('[data-entry-seller]').hidden=!result.sellerEmail;
          show('expired');setStatus('');renewForm.elements.name.focus();return;
        }
        if(result.state==='unavailable'){show('email');setStatus(result.message,true);return;}
        throw Error('Catalog access could not be confirmed. Please try again.');
      });
    });
    renewForm.addEventListener('submit',e=>{
      e.preventDefault();
      run(renewForm,async()=>{
        setStatus('Sending your renewal request...');
        const {response,result}=await post(entryUrl,{action:'renew',email,name:renewForm.elements.name.value,
          company:renewForm.elements.company.value,message:renewForm.elements.message.value});
        if(!response.ok||!['submitted','recorded'].includes(result.state))throw Error(result.error||'Could not submit the request.');
        show(result.state);setStatus(result.message,result.state==='recorded');
      });
    });
    show('email');
  };
  globalThis.PrimeLineCatalogEntry={mount};
})();

