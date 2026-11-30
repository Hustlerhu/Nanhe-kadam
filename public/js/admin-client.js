/* Zero-client-secret staff portal. Sensitive rows are constructed only after authenticated bootstrap. */
(() => {
  'use strict';
  const q=s=>document.querySelector(s), sheet=q('#adminSheet'), content=q('#adminContent'), login=q('#loginModal'), loginForm=q('#loginForm');
  const openButton=q('#adminOpen'), turnstileField=q('#turnstileToken'), loginError=q('#loginError');
  let authenticated=false, turnstileWidgetId=null, loginBusy=false, renderTurnstile=()=>{};
  const el=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n};
  const button=(text,className='pill',type='button')=>{const b=el('button',text,className);b.type=type;return b};
  function setLoginVisible(show){login.hidden=!show;login.setAttribute('aria-hidden',String(!show));if(show)requestAnimationFrame(()=>{q('#adminPassword')?.focus();renderTurnstile()});else{q('#adminPassword').value='';loginError.textContent='';turnstileField.value='';if(window.turnstile&&turnstileWidgetId!==null)window.turnstile.reset(turnstileWidgetId);openButton?.focus()}}
  function setSheetVisible(show){sheet.classList.toggle('open',show);sheet.inert=!show;sheet.setAttribute('aria-hidden',String(!show));openButton?.setAttribute('aria-expanded',String(show))}
  q('#loginClose')?.addEventListener('click',()=>setLoginVisible(false));login?.addEventListener('click',e=>{if(e.target===login)setLoginVisible(false)});
  openButton?.addEventListener('click',async()=>{if(!authenticated){setLoginVisible(true);return}setSheetVisible(true);try{await refreshBootstrap()}catch(error){announce(error.message)}});
  q('#adminClose')?.addEventListener('click',()=>setSheetVisible(false));
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!login.hidden)setLoginVisible(false);else if(!sheet.inert)setSheetVisible(false)}});

  function setupTurnstile(){
    const siteKey=window.NKPS_CONFIG?.turnstileSiteKey;
    if(!siteKey){loginError.textContent='Admin sign-in is disabled until the Cloudflare Turnstile site key is configured.';const submit=loginForm?.querySelector('[type=submit]');if(submit)submit.disabled=true;return}
    const render=()=>{if(login.hidden||!window.turnstile||turnstileWidgetId!==null)return;turnstileWidgetId=window.turnstile.render('#turnstileWidget',{sitekey:siteKey,action:'admin_login',theme:document.body.classList.contains('night')?'dark':'light',callback:token=>{turnstileField.value=token;loginError.textContent=''},'expired-callback':()=>{turnstileField.value=''},'error-callback':()=>{turnstileField.value='';loginError.textContent='Security challenge failed to load. Please retry.'}})};renderTurnstile=render;
    if(window.turnstile){render();return}
    const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;script.onload=render;script.onerror=()=>{loginError.textContent='Cloudflare Turnstile could not load. Check the allowed CSP and network.'};document.head.append(script);
  }
  setupTurnstile();

  async function request(path,options={}){if(!window.NKPS_API)throw new Error('Secure API client is unavailable.');return window.NKPS_API.request(path,options)}
  function makeSection(title,id){const s=el('section',undefined,'admin-pane');s.dataset.pane=id;s.setAttribute('aria-labelledby',`heading-${id}`);const h=el('h3',title);h.id=`heading-${id}`;s.append(h);return s}
  function createEnquiryCard(row){
    const card=el('article',undefined,'admin-card enquiry-card');card.dataset.id=row.id;
    const name=el('strong',row.applicant_name||'Applicant');name.className='applicant-name';card.append(name);
    const detail=el('p',`${row.class_name||'Class'} · ${row.session||'Session'}${row.visit_date?` · Visit ${row.visit_date}`:''}`);card.append(detail);
    const guardian=el('p',row.guardian_name||'');guardian.className='applicant-guardian';card.append(guardian);
    const docs=el('span',row.documents_status==='verified'?'✓ Verified':'Pending Documents',`status-pill ${row.documents_status==='verified'?'verified':'pending'}`);card.append(docs);
    const status=document.createElement('select');status.setAttribute('aria-label',`Admission status for ${row.applicant_name}`);['pending','verified','contacted','closed'].forEach(v=>status.add(new Option(v[0].toUpperCase()+v.slice(1),v)));status.value=row.status||'pending';
    status.addEventListener('change',async()=>{status.disabled=true;try{const res=await request(`/api/admin/enquiries/${encodeURIComponent(row.id)}`,{method:'PATCH',body:JSON.stringify({status:status.value})});if(!res.ok)throw new Error('Could not update enquiry.');row.status=status.value}catch(e){status.value=row.status;announce(e.message)}finally{status.disabled=false}});
    const docsButton=button(row.documents_status==='verified'?'Mark documents pending':'Verify documents','pill');docsButton.addEventListener('click',async()=>{docsButton.disabled=true;const value=row.documents_status==='verified'?'pending':'verified';try{const res=await request(`/api/admin/enquiries/${encodeURIComponent(row.id)}`,{method:'PATCH',body:JSON.stringify({documents_status:value})});if(!res.ok)throw new Error('Could not update document status.');row.documents_status=value;docs.textContent=value==='verified'?'✓ Verified':'Pending Documents';docs.className=`status-pill ${value==='verified'?'verified':'pending'}`;docsButton.textContent=value==='verified'?'Mark documents pending':'Verify documents'}catch(e){announce(e.message)}finally{docsButton.disabled=false}});
    card.append(status,docsButton);return card;
  }
  function announce(message){const live=q('#adminLiveStatus');if(live)live.textContent=message}
  function draw(data){
    // Replacing children ensures no server-derived data is present before successful bootstrap.
    content.replaceChildren();content.append(el('h2','ADMIN PORTAL • COMMAND CENTER'));
    const security=el('div','🛡 Zero-Trust Security Active ●','security');security.setAttribute('role','status');content.append(security);
    const live=el('p','', 'form-status');live.id='adminLiveStatus';live.setAttribute('aria-live','polite');content.append(live);

    const home=makeSection('Live Campus Overview','home');
    const kpis=el('div',undefined,'admin-row');
    const count=el('article',undefined,'admin-card');count.append(el('strong',String(data.today??0)),el('p','Registered today'));kpis.append(count);
    const pending=(data.enquiries||[]).filter(x=>x.status==='pending').length;const pendingCard=el('article',undefined,'admin-card');pendingCard.append(el('strong',String(pending)),el('p','Enquiries awaiting follow-up'));kpis.append(pendingCard);
    const gate=el('article',undefined,'admin-card');gate.append(el('strong','Staff Gate 3'),el('p','Campus status · ONLINE'));kpis.append(gate);home.append(kpis);
    const recent=makeSection('Recent Admission Enquiries','recent');const recentRow=el('div',undefined,'admin-row');(data.enquiries||[]).slice(0,5).forEach(row=>recentRow.append(createEnquiryCard(row)));if(!recentRow.children.length)recentRow.append(el('p','No enquiries have been received yet.'));recent.append(recentRow);home.append(recent);

    const enquiries=makeSection('Live Admission Enquiries','inquiries');const inquiryRow=el('div',undefined,'admin-row');(data.enquiries||[]).forEach(row=>inquiryRow.append(createEnquiryCard(row)));if(!inquiryRow.children.length)inquiryRow.append(el('p','No admission enquiries yet.'));enquiries.append(inquiryRow);
    const exportButton=button('Export enquiries CSV','pill');exportButton.addEventListener('click',exportCsv);enquiries.append(exportButton);

    const settings=makeSection('Quick Admin Actions','settings');const actionList=el('div',undefined,'admin-actions-list');const values=new Map((data.settings||[]).map(x=>[x.key,String(x.value)]));
    [['main_gate_feed','Main Gate Feed'],['authorize_visitor','Authorize Visitor'],['broadcast_notice','Broadcast Notice']].forEach(([key,label])=>{
      const row=el('label',label);const input=document.createElement('input');input.type='checkbox';input.dataset.setting=key;input.checked=values.get(key)==='true';input.setAttribute('aria-label',`${label} toggle`);
      input.addEventListener('change',async()=>{const prior=!input.checked;input.disabled=true;try{const res=await request('/api/admin/settings',{method:'PATCH',body:JSON.stringify({key,value:String(input.checked)})});if(!res.ok)throw new Error((await res.json().catch(()=>({}))).error||'Could not save this setting.');values.set(key,String(input.checked));announce(`${label} updated.`)}catch(error){input.checked=prior;announce(error.message)}finally{input.disabled=false}});row.append(input);actionList.append(row)
    });settings.append(actionList);
    const logout=button('Sign out securely','pill');logout.addEventListener('click',async()=>{try{await request('/api/admin/logout',{method:'POST',body:'{}'})}catch{}authenticated=false;setSheetVisible(false);content.replaceChildren(el('h2','ADMIN PORTAL • COMMAND CENTER'),el('p','Sign in to access staff tools.'));announce('Signed out.')});settings.append(logout);

    const notifications=makeSection('Live Campus Alerts & Notices','notifications');
    const noticeList=el('div',undefined,'notice-list');(data.notices||[]).forEach(notice=>{const item=el('article',undefined,'admin-card');item.append(el('strong',notice.title),el('p',notice.body));noticeList.append(item)});if(!noticeList.children.length)noticeList.append(el('p','No active campus notices.'));notifications.append(noticeList);
    const noticeForm=document.createElement('form');noticeForm.className='admin-notice-form';noticeForm.append(el('h4','Broadcast a notice'));
    const title=document.createElement('input');title.name='title';title.maxLength=120;title.placeholder='Notice title';title.required=true;
    const body=document.createElement('textarea');body.name='body';body.maxLength=1000;body.rows=3;body.placeholder='Message for families';body.required=true;
    const submit=button('Publish notice','cta','submit');noticeForm.append(title,body,submit);
    noticeForm.addEventListener('submit',async e=>{e.preventDefault();submit.disabled=true;try{const res=await request('/api/admin/notices',{method:'POST',body:JSON.stringify({title:title.value.trim(),body:body.value.trim(),audience:'all'})});const d=await res.json();if(!res.ok)throw new Error(d.error||'Notice was not published.');noticeForm.reset();announce('Notice published. Refreshing secure command data.');await refreshBootstrap()}catch(error){announce(error.message)}finally{submit.disabled=false}});notifications.append(noticeForm);

    const panes=[home,enquiries,settings,notifications];const tabs=el('nav',undefined,'bottom-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Admin portal sections');
    [['home','⌂','Home'],['inquiries','▤','Inquiries'],['settings','⚙','Settings'],['notifications','♧','Notifications']].forEach(([id,icon,label],i)=>{const b=button(`${icon} ${label}`);b.setAttribute('role','tab');b.setAttribute('aria-controls',`heading-${id}`);b.setAttribute('aria-selected',String(i===0));b.setAttribute('aria-current',i===0?'page':'false');b.addEventListener('click',()=>{panes.forEach(p=>p.hidden=p.dataset.pane!==id);tabs.querySelectorAll('button').forEach(tab=>{const selected=tab===b;tab.setAttribute('aria-selected',String(selected));tab.setAttribute('aria-current',selected?'page':'false')});b.scrollIntoView({block:'nearest',inline:'nearest'})});tabs.append(b)});
    content.append(home,enquiries,settings,notifications,tabs);
    panes.forEach(p=>p.hidden=p.dataset.pane!=='home');
  }
  async function exportCsv(){try{const res=await request('/api/admin/export.csv');if(!res.ok)throw new Error('CSV export requires a live authenticated session.');const blob=await res.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nanhe-kadam-enquiries.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(error){announce(error.message)}}
  async function refreshBootstrap(){
    const res=await request('/api/admin/bootstrap',{timeoutMs:10000});if(res.status===401){authenticated=false;setSheetVisible(false);setLoginVisible(true);throw new Error('Your secure session expired. Please sign in again.')}
    const data=await res.json();if(!res.ok)throw new Error(data.error||'Could not load command center.');draw(data);return data;
  }
  loginForm?.addEventListener('submit',async e=>{
    e.preventDefault();if(loginBusy)return;if(!window.NKPS_CONFIG?.turnstileSiteKey){loginError.textContent='Configure the Cloudflare Turnstile site key before enabling staff sign-in.';return}
    if(!turnstileField.value){loginError.textContent='Complete the Cloudflare Turnstile challenge first.';return}
    loginBusy=true;const submit=loginForm.querySelector('[type=submit]');submit.disabled=true;loginError.textContent='Verifying credentials…';
    try{
      const res=await request('/api/admin/login',{method:'POST',body:JSON.stringify({password:q('#adminPassword').value,turnstile_token:turnstileField.value}),timeoutMs:12000});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||'Sign-in failed.');
      // Only fetch or render PII after the Worker has issued its HttpOnly authenticated session.
      const bootstrap=await request('/api/admin/bootstrap',{timeoutMs:12000});if(!bootstrap.ok)throw new Error((await bootstrap.json().catch(()=>({}))).error||'Authenticated bootstrap failed.');
      const payload=await bootstrap.json();authenticated=true;draw(payload);setLoginVisible(false);setSheetVisible(true);turnstileField.value='';if(window.turnstile&&turnstileWidgetId!==null)window.turnstile.reset(turnstileWidgetId);
    }catch(error){loginError.textContent=error.message||'Unable to sign in.';turnstileField.value='';if(window.turnstile&&turnstileWidgetId!==null)window.turnstile.reset(turnstileWidgetId)}finally{loginBusy=false;submit.disabled=false}
  });
  window.NKPS_ADMIN={refresh:refreshBootstrap,signOut:()=>q('#adminContent')?.querySelector('button')?.click()};
})();