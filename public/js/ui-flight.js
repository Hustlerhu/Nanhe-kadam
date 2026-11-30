/* Admission booking, month calendar, program detail flight and mobile navigation. */
(() => {
  'use strict';
  const cfg=window.NKPS_CONFIG;
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const programs={
    playgroup:{title:'Playgroup',detail:'A joyful first step with music, movement, sensory play and caring routines that help little learners feel at home.',world:1,activity:'Families can ask our team about a typical Playgroup day and age-appropriate routines.'},
    nursery:{title:'Nursery',detail:'Language, early number sense and creative discovery are built into guided play, stories and hands-on activities.',world:1,activity:'Ask about the daily rhythm, learning themes and activity updates for Nursery.'},
    lkg:{title:'LKG',detail:'Confident foundations in literacy, numeracy, expression and exploration—nurtured through curiosity and encouragement.',world:1,activity:'Activity highlights are shared by the school team during a campus visit.'},
    smart_class:{title:'Smart Class',detail:'Interactive, age-appropriate classroom experiences support curiosity, participation and joyful learning.',world:1,activity:'Contact the school to learn about classroom technology and its use in lessons.'},
    ukg:{title:'UKG',detail:'School readiness grows through thoughtful routines, collaboration, expression and strong foundational skills.',world:1,activity:'Ask admissions about the transition from UKG into the Primary Wing.'},
    primary_wing:{title:'Primary Wing Class 1–5',detail:'A caring foundation for the next steps in learning, with classroom experiences that build confidence and independence.',world:1,activity:'The school team can share details about subjects, routines and student activities.'},
    play_arena:{title:'Safe Play Arena',detail:'Supervised active play encourages coordination, confidence, friendship and healthy movement.',world:0,activity:'Campus visits are a great time to see the supervised play spaces.'},
    gps_transport:{title:'GPS Transport & Daycare',detail:'Family-focused information about school transport, safety arrangements and care options is available from our team.',world:2,activity:'Please contact admissions for route, schedule and daycare availability details.'}
  };
  const byId=id=>document.getElementById(id);
  const classSelect=byId('classSelect'),sessionSelect=byId('sessionSelect');
  const booking=byId('bookingForm'),applyModal=byId('applicationModal'),applyForm=byId('applicationForm');
  const detail=byId('detail'),detailArt=byId('detailArt');

  function fillSelect(select,values,placeholder){if(!select)return;const first=select.options[0];select.replaceChildren();if(placeholder)select.add(new Option(placeholder,''));values.forEach(v=>select.add(new Option(v,v)));if(first&&placeholder)select.options[0].textContent=placeholder}
  fillSelect(classSelect,cfg.classes,'Select Class');fillSelect(sessionSelect,cfg.sessions,'Session');
  fillSelect(byId('applicationClass'),cfg.classes,'Select Class');
  byId('year').textContent=new Date().getFullYear();

  // Accessible custom month picker. Dates use local civil time; past dates and disabled weekdays cannot be selected.
  const calendar=byId('calendarPopover'),dateButton=byId('visitDateButton'),dateValue=byId('visitDate'),dateLabel=byId('visitDateLabel');
  let monthCursor=new Date();monthCursor.setDate(1);
  const dateFmt=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric'});
  const dateISO=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const chosenDate=()=>dateValue.value?new Date(`${dateValue.value}T12:00:00`):null;
  function renderCalendar(){
    if(!calendar)return;calendar.replaceChildren();
    const header=document.createElement('div');header.className='calendar-head';
    const prev=document.createElement('button');prev.type='button';prev.textContent='‹';prev.setAttribute('aria-label','Previous month');prev.addEventListener('click',()=>{monthCursor.setMonth(monthCursor.getMonth()-1);renderCalendar()});
    const title=document.createElement('strong');title.className='calendar-title';title.textContent=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric'}).format(monthCursor);
    const next=document.createElement('button');next.type='button';next.textContent='›';next.setAttribute('aria-label','Next month');next.addEventListener('click',()=>{monthCursor.setMonth(monthCursor.getMonth()+1);renderCalendar()});header.append(prev,title,next);calendar.append(header);
    const grid=document.createElement('div');grid.className='calendar-grid';
    ['S','M','T','W','T','F','S'].forEach((day,i)=>{const h=document.createElement('span');h.className='calendar-weekday';h.textContent=day;h.setAttribute('aria-label',['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][i]);grid.append(h)});
    const firstDay=new Date(monthCursor.getFullYear(),monthCursor.getMonth(),1).getDay();const days=new Date(monthCursor.getFullYear(),monthCursor.getMonth()+1,0).getDate();
    for(let i=0;i<firstDay;i++){const blank=document.createElement('span');blank.setAttribute('aria-hidden','true');grid.append(blank)}
    const today=new Date();today.setHours(0,0,0,0);const selected=chosenDate();
    for(let day=1;day<=days;day++){
      const d=new Date(monthCursor.getFullYear(),monthCursor.getMonth(),day);const btn=document.createElement('button');btn.type='button';btn.className='calendar-day';btn.textContent=String(day);btn.setAttribute('aria-label',dateFmt.format(d));btn.disabled=d<today||d.getDay()===0;
      btn.setAttribute('aria-pressed',String(!!selected&&dateISO(selected)===dateISO(d)));
      btn.addEventListener('click',()=>{dateValue.value=dateISO(d);dateLabel.textContent=dateFmt.format(d);calendar.hidden=true;dateButton.setAttribute('aria-expanded','false');dateButton.focus()});grid.append(btn)
    }
    calendar.append(grid);
  }
  dateButton?.addEventListener('click',()=>{const opening=calendar.hidden;calendar.hidden=!opening;dateButton.setAttribute('aria-expanded',String(opening));if(opening){const current=chosenDate();monthCursor=new Date(current||new Date());monthCursor.setDate(1);renderCalendar();calendar.querySelector('.calendar-day:not(:disabled)')?.focus()}});
  document.addEventListener('pointerdown',e=>{if(calendar&&!calendar.hidden&&!calendar.contains(e.target)&&!dateButton.contains(e.target)){calendar.hidden=true;dateButton.setAttribute('aria-expanded','false')}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&calendar&&!calendar.hidden){calendar.hidden=true;dateButton.setAttribute('aria-expanded','false');dateButton.focus()}});

  function setModalOpen(modal,open){if(!modal)return;modal.hidden=!open;if(open){modal.setAttribute('aria-hidden','false');requestAnimationFrame(()=>modal.querySelector('input:not([type=hidden]),button:not(.close),select')?.focus())}else modal.setAttribute('aria-hidden','true')}
  function buildReview(){const root=byId('applicationReview');root.replaceChildren();const entries=[['Child',byId('applicantName').value],['Class',byId('applicationClass').value],['Visit',dateValue.value?dateFmt.format(chosenDate()):'Date to be arranged'],['Session',sessionSelect.value],['Guardian',byId('guardianName').value],['Email',byId('guardianEmail').value],['Phone',byId('guardianPhone').value]];entries.forEach(([label,value])=>{const span=document.createElement('span');span.textContent=label;const strong=document.createElement('strong');strong.textContent=value||'—';root.append(span,strong)})}
  let step=0;
  const steps=[...document.querySelectorAll('.application-step')];
  function showStep(index){step=Math.max(0,Math.min(2,index));steps.forEach((section,i)=>section.hidden=i!==step);byId('applicationStepLabel').textContent=`STEP ${step+1} OF 3`;byId('applicationTitle').textContent=['Tell us about your child','How can we reach you?','Review your enquiry'][step];byId('applicationBack').hidden=step===0;byId('applicationNext').hidden=step===2;byId('applicationSubmit').hidden=step!==2;document.querySelector('.step-progress i').style.width=`${(step+1)*33.333}%`;byId('applicationError').textContent='';if(step===2)buildReview()}
  function validateStep(){const required=[...steps[step].querySelectorAll('[required]')].filter(el=>el.type!=='checkbox');for(const field of required){if(!field.reportValidity())return false}return true}
  booking?.addEventListener('submit',e=>{e.preventDefault();if(!booking.reportValidity())return;byId('applicationClass').value=classSelect.value;byId('applicationForm').dataset.selectedSession=sessionSelect.value;byId('applicationError').textContent='';showStep(0);setModalOpen(applyModal,true)});
  byId('applicationNext')?.addEventListener('click',()=>{if(!validateStep())return;if(step===1&&!byId('guardianPhone').checkValidity()){byId('guardianPhone').reportValidity();return}if(step===1){byId('applicationForm').dataset.selectedEmail=byId('guardianEmail').value}showStep(step+1)});
  byId('applicationBack')?.addEventListener('click',()=>showStep(step-1));
  byId('applicationClose')?.addEventListener('click',()=>setModalOpen(applyModal,false));
  applyModal?.addEventListener('click',e=>{if(e.target===applyModal)setModalOpen(applyModal,false)});
  applyForm?.addEventListener('submit',async e=>{
    e.preventDefault();if(!byId('guardianConsent').checked){byId('applicationError').textContent='Please confirm that you are the parent or guardian.';byId('guardianConsent').focus();return}
    const payload={applicant_name:byId('applicantName').value.trim(),guardian_name:byId('guardianName').value.trim(),email:byId('guardianEmail').value.trim(),phone:byId('guardianPhone').value.trim(),class_name:byId('applicationClass').value,visit_date:dateValue.value,session:applyForm.dataset.selectedSession||sessionSelect.value,message:byId('applicationMessage').value.trim(),guardian_consent:byId('guardianConsent').checked};
    const submit=byId('applicationSubmit'),status=byId('applicationError');submit.disabled=true;submit.textContent='Sending…';status.textContent='';
    try{if(!window.NKPS_API)throw new Error('The secure admissions service is not ready. Please try again.');const response=await window.NKPS_API.request('/api/enquiries',{method:'POST',body:JSON.stringify(payload),timeoutMs:10000});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'We could not submit your enquiry.');status.className='form-status success';status.textContent='Thank you — your enquiry has been received. Our admissions team will be in touch.';submit.hidden=true;byId('applicationBack').hidden=true;byId('applicationNext').hidden=true;setTimeout(()=>{setModalOpen(applyModal,false);applyForm.reset();dateValue.value='';dateLabel.textContent='Visit Date';submit.hidden=false;showStep(0)},1700)}catch(error){status.className='form-status';status.textContent=error.message||'We could not reach admissions. Please try again or contact the school.'}finally{submit.disabled=false;submit.textContent='Send enquiry →'}
  });

  let currentProgramKey='';
  function openDetail(card,activity=false){
    const key=card.dataset.program,program=programs[key];if(!program)return;currentProgramKey=key;
    const source=card.querySelector('.card-art');detailArt.src=source.currentSrc||source.src;detailArt.alt=source.alt;byId('detailTitle').textContent=program.title;byId('detailText').textContent=activity?program.activity:program.detail;byId('activityLog').hidden=activity;byId('activityLog').dataset.showing='false';byId('activityLog').textContent='Activity highlights';
    detail.hidden=false;detail.inert=false;detail.setAttribute('aria-hidden','false');document.body.classList.add('has-overlay');
    const target=detailArt;target.style.opacity='0';
    requestAnimationFrame(()=>{
      if(!reduceMotion&&source.complete&&source.naturalWidth){const a=source.getBoundingClientRect(),b=target.getBoundingClientRect();const clone=source.cloneNode();clone.removeAttribute('loading');Object.assign(clone.style,{position:'fixed',zIndex:'45',left:`${a.left}px`,top:`${a.top}px`,width:`${a.width}px`,height:`${a.height}px`,margin:'0',objectFit:'contain',pointerEvents:'none',transformOrigin:'top left',borderRadius:'16px',filter:'drop-shadow(0 12px 18px rgba(20,15,12,.3))'});document.body.append(clone);const dx=b.left-a.left,dy=b.top-a.top,sx=b.width/a.width,sy=b.height/a.height;const animation=clone.animate([{transform:'translate3d(0,0,0) scale(1)',borderRadius:'16px'},{transform:`translate3d(${dx}px,${dy}px,0) scale(${sx},${sy})`,borderRadius:'20px'}],{duration:900,easing:'cubic-bezier(.18,.76,.2,1)',fill:'forwards'});animation.finished.finally(()=>{clone.remove();target.style.opacity='1'})}else target.style.opacity='1';
    });
    window.NKPS_ENGINE?.switchWorld?.(program.world);byId('detailClose').focus();
  }
  function closeDetail(){detail.hidden=true;detail.inert=true;detail.setAttribute('aria-hidden','true');document.body.classList.remove('has-overlay');detailArt.style.opacity='1'}
  document.querySelectorAll('.program-card').forEach(card=>{
    card.querySelector('.explore')?.addEventListener('click',()=>openDetail(card));card.querySelector('.activity')?.addEventListener('click',()=>openDetail(card,true));
    card.addEventListener('click',e=>{if(e.target.closest('button'))return;openDetail(card)});
    card.addEventListener('pointermove',e=>{if(reduceMotion||matchMedia('(pointer:coarse)').matches)return;const r=card.getBoundingClientRect(),rx=(e.clientY-r.top)/r.height,ry=(e.clientX-r.left)/r.width;card.style.transform=`perspective(900px) rotateX(${(0.5-rx)*7}deg) rotateY(${(ry-.5)*8}deg) translate3d(0,-3px,0)`});
    card.addEventListener('pointerleave',()=>{card.style.transform=''});
  });
  byId('detailClose')?.addEventListener('click',closeDetail);detail?.addEventListener('click',e=>{if(e.target===detail)closeDetail()});
  byId('activityLog')?.addEventListener('click',()=>{const p=programs[currentProgramKey];if(!p)return;const button=byId('activityLog'),showing=button.dataset.showing!=='true';byId('detailText').textContent=showing?p.activity:p.detail;button.dataset.showing=String(showing);button.textContent=showing?'Back to program':'Activity highlights'});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!detail.hidden)closeDetail();if(!applyModal.hidden)setModalOpen(applyModal,false)}});
  const menu=byId('menuToggle'),mobileNav=byId('mobileNav');menu?.addEventListener('click',()=>{const open=mobileNav.hidden;mobileNav.hidden=!open;menu.setAttribute('aria-expanded',String(open));menu.setAttribute('aria-label',open?'Close navigation menu':'Open navigation menu')});mobileNav?.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{mobileNav.hidden=true;menu?.setAttribute('aria-expanded','false')}));
})();