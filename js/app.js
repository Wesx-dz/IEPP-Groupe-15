'use strict';
/* Gestion du Personnel — IEPP Groupe 15
   Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.
   Version de production. */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state = { user:null, csrf:null, boot:null, view:'dashboard' };
const ROLE_LABEL = { employe:'Employé', responsable:'Responsable hiérarchique', rh:'Service RH', administrateur:'Administrateur' };
const LEAVE_STATUS = { en_attente_responsable:['En attente du responsable','warn'], en_attente_rh:['En attente du service RH','info'],
  validee:['Validée','ok'], refusee:['Refusée','bad'], annulee:['Annulée',''] };
const ADMIN_STATUS = { en_attente:['En attente','warn'], en_cours:['En cours de traitement','info'],
  traitee:['Traitée','ok'], refusee:['Refusée','bad'], annulee:['Annulée',''] };
const pill = (map,s) => { const [label,cls]=map[s]||[s,'']; return `<span class="pill ${cls}">${esc(label)}</span>`; };
const fmtDate = (d) => d ? new Date(d.length<=10?d+'T00:00:00':d).toLocaleDateString('fr-DZ') : '—';
const initials = (name) => (name||'?').trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()||'?';
const fmtSize = (n) => !n ? '' : n<1024 ? n+' o' : n<1048576 ? Math.round(n/1024)+' Ko' : (n/1048576).toFixed(1).replace('.',',')+' Mo';
/* Document remis par le service RH : nom + téléchargement autorisé. */
const docCell = (kind, r) => r.treated_document_name
  ? `<div class="doc-cell"><span class="doc-name">${esc(r.treated_document_name)}</span>
     <span class="doc-meta">${esc(fmtSize(r.treated_document_size))}</span>
     <button class="btn small" data-download="${kind}:${r.id}:${esc(r.treated_document_name)}">Télécharger</button></div>`
  : '<span class="muted">—</span>';
async function downloadDocument(kind, id, name){
  const res = await fetch(`/api/${kind}-requests/${id}/document`);
  if(!res.ok){ const d = await res.json().catch(()=>({})); throw new Error(d.error||'Téléchargement impossible.'); }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href=url; a.download=name||'document';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
}
function bindDownloads(root){
  root.querySelectorAll('[data-download]').forEach(b=>b.onclick=async()=>{
    const [kind,id,...rest] = b.dataset.download.split(':');
    try{ await downloadDocument(kind, id, rest.join(':')); }
    catch(e){ showError(e); }
  });
}
/* Modale de traitement RH : joindre le document remis, puis « Traiter ». */
function traiterModal({ title, summary, onSubmit }){
  openModal(title, `<p class="muted">${summary}</p>
    <form id="traiter-form">
      <label>Document remis à l’employé (PDF, JPG ou PNG — 2 Mo maximum)</label>
      <div class="upload-box" id="upload-box">
        <div class="upload-ico" aria-hidden="true">⇪</div>
        <p>Choisissez le document à remettre à l’employé.<br>Il pourra le télécharger depuis son compte.</p>
        <button type="button" class="btn" id="upload-choose">Choisir un fichier</button>
      </div>
      <input type="file" id="upload-input" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" hidden>
      <p class="error" id="form-error"></p>
      <button class="btn teal big" id="traiter-submit" disabled>Traiter</button>
    </form>`);
  let chosen = null;
  const box=$('#upload-box'), input=$('#upload-input'), submit=$('#traiter-submit');
  const renderBox=()=>{
    if(!chosen){ box.classList.remove('has-file');
      box.innerHTML=`<div class="upload-ico" aria-hidden="true">⇪</div>
        <p>Choisissez le document à remettre à l’employé.<br>Il pourra le télécharger depuis son compte.</p>
        <button type="button" class="btn" id="upload-choose">Choisir un fichier</button>`;
      $('#upload-choose').onclick=()=>input.click(); submit.disabled=true; return; }
    const isPdf = chosen.type==='application/pdf';
    box.classList.add('has-file');
    box.innerHTML=`<div class="upload-file">
      <div class="file-ico ${isPdf?'':'img'}" aria-hidden="true">${isPdf?'PDF':'IMG'}</div>
      <div class="file-meta"><strong>${esc(chosen.name)}</strong><small>${esc(fmtSize(chosen.size))}</small></div>
      <div class="upload-actions">
        <button type="button" class="btn small" id="upload-replace">Remplacer</button>
        <button type="button" class="btn small danger" id="upload-remove">Retirer</button>
      </div></div>`;
    $('#upload-replace').onclick=()=>input.click();
    $('#upload-remove').onclick=()=>{ chosen=null; input.value=''; renderBox(); };
    submit.disabled=false;
  };
  $('#upload-choose').onclick=()=>input.click();
  input.onchange=()=>{
    const file=input.files[0]; if(!file) return;
    const fail=(m)=>{ $('#form-error').textContent=m; chosen=null; input.value=''; renderBox(); };
    if(file.size>2*1024*1024) return fail('Document trop volumineux : 2 Mo maximum.');
    if(!['application/pdf','image/jpeg','image/png'].includes(file.type)
        && !/\.(pdf|jpe?g|png)$/i.test(file.name))
      return fail('Format non accepté : joignez un document PDF, JPG ou PNG.');
    const reader=new FileReader();
    reader.onload=()=>{ chosen={ name:file.name, type:file.type, size:file.size,
      dataBase64:String(reader.result).split(',')[1]||'' };
      $('#form-error').textContent=''; renderBox(); };
    reader.onerror=()=>fail('Lecture du fichier impossible, réessayez.');
    reader.readAsDataURL(file);
  };
  $('#traiter-form').onsubmit=async(ev)=>{ ev.preventDefault();
    if(!chosen){ $('#form-error').textContent='Joignez le document avant de cliquer sur Traiter.'; return; }
    submit.disabled=true; submit.classList.add('loading'); submit.textContent='Traitement en cours…';
    try{ await onSubmit(chosen); }
    catch(e){ $('#form-error').textContent=e.message;
      submit.disabled=false; submit.classList.remove('loading'); submit.textContent='Traiter'; } };
}

async function api(path, opts={}) {
  const res = await fetch(path, { method:opts.method||'GET',
    headers:{'Content-Type':'application/json', ...(state.csrf?{'X-CSRF-Token':state.csrf}:{})},
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
const REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function restartAnim(el, cls){ if(!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function animateCounters(root){
  (root||document).querySelectorAll('.num[data-count]').forEach(el=>{
    const target=Number(el.dataset.count);
    if(!Number.isFinite(target)) return;
    if(REDUCED_MOTION){ el.textContent=target; return; }
    const start=performance.now(), dur=850;
    const tick=(now)=>{ const t=Math.min(1,(now-start)/dur), eased=1-Math.pow(1-t,3);
      el.textContent=Math.round(target*eased); if(t<1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}
function showError(e){ const el=$('#app-error'); el.textContent = e?.message || String(e||''); if(el.textContent) restartAnim(el,'toast-pop'); }
function showSuccess(m){ const el=$('#app-success'); el.textContent=m||''; if(m) restartAnim(el,'toast-pop');
  setTimeout(()=>{ if(el.textContent===m) el.textContent=''; },5000); }
async function act(fn, successMsg){ showError(''); try{ const r=await fn(); if(successMsg) showSuccess(successMsg); return r; }catch(e){ showError(e); throw e; } }

function openModal(title, html){ $('#modal-title').textContent=title; $('#modal-body').innerHTML=html;
  const m=$('#modal'); m.classList.remove('closing'); m.hidden=false; }
function closeModal(){ const m=$('#modal'); if(m.hidden) return;
  if(REDUCED_MOTION){ m.hidden=true; $('#modal-body').innerHTML=''; return; }
  m.classList.add('closing');
  setTimeout(()=>{ m.hidden=true; m.classList.remove('closing'); $('#modal-body').innerHTML=''; },180); }
$('#modal-close').onclick=closeModal;
$('#modal').addEventListener('click',e=>{ if(e.target.id==='modal') closeModal(); });

async function loadBootstrap(){
  const b = await api('/api/bootstrap');
  state.boot=b; state.user=b.user; state.csrf=b.csrfToken;
  $('#login-view').hidden=true; $('#change-password-view').hidden=true; $('#app-view').hidden=false;
  $('#side-name').textContent=b.user.displayName;
  $('#side-avatar').textContent=initials(b.user.displayName);
  $('#topbar-avatar').textContent=initials(b.user.displayName);
  $('#side-role').textContent=(ROLE_LABEL[b.user.role]||b.user.role)+' · '+(b.user.identifiant||b.user.email||'');
  const badge=$('#notif-badge');
  badge.hidden=!b.unreadNotifications; badge.textContent=b.unreadNotifications||'';
  if(b.unreadNotifications) restartAnim(badge,'pop');
  renderNav();
}
function navGroups(){
  const r=state.user.role;
  const groups=[['Menu',[['dashboard','Tableau de bord']]]];
  if(state.boot.myEmployee) groups.push(['Mon espace',
    [['dossier','Mon dossier'],['conges','Mes congés'],['documents','Mes documents']]]);
  const gestion=[];
  if(r==='responsable') gestion.push(['validation','Congés à valider'],['personnel','Personnel de ma structure']);
  if(r==='rh') gestion.push(['validation','Validations RH'],['personnel','Dossiers du personnel']);
  if(r==='administrateur') gestion.push(['personnel','Dossiers du personnel'],['structures','Structures'],
    ['comptes','Comptes et rôles'],['parametres','Paramètres']);
  if(r==='rh'||r==='administrateur') gestion.push(['audit','Journal d’audit']);
  if(gestion.length) groups.push(['Gestion',gestion]);
  groups.push(['Compte',[['notifications','Notifications'],['compte','Mon compte']]]);
  return groups;
}
const NAV_ICON={dashboard:'▦',dossier:'◎',conges:'◐',documents:'▤',validation:'✓',personnel:'♟',
  structures:'▧',comptes:'⚿',parametres:'⚙',audit:'☰',notifications:'♪',compte:'●'};
function renderNav(){
  $('#main-nav').innerHTML = navGroups().map(([group,items]) =>
    `<p class="nav-group">${esc(group)}</p>` + items.map(([v,label]) =>
    `<button data-view="${v}" class="${state.view===v?'active':''}"><span class="nav-ico" aria-hidden="true">${NAV_ICON[v]||'•'}</span>${esc(label)}</button>`).join('')
  ).join('');
  document.querySelectorAll('#main-nav button').forEach(b=>b.onclick=()=>showView(b.dataset.view));
}
async function showView(view){
  state.view=view; renderNav(); showError(''); const gs=$('#global-search'); if(gs) gs.value='';
  const titles={dashboard:'Tableau de bord',dossier:'Mon dossier',conges:'Mes congés',documents:'Mes demandes administratives',
    validation:'Demandes à traiter',personnel:'Personnel',structures:'Structures',comptes:'Comptes et rôles',
    parametres:'Paramètres',audit:'Journal d’audit',notifications:'Notifications',compte:'Mon compte'};
  $('#view-title').textContent=titles[view]||view;
  const c=$('#view-content');
  c.classList.remove('view-enter');
  c.innerHTML='<div class="skeleton" aria-label="Chargement"><div class="skeleton-bar short"></div><div class="skeleton-bar wide"></div><div class="skeleton-bar mid"></div><div class="skeleton-bar"></div></div>';
  try{ await VIEWS[view](c); restartAnim(c,'view-enter'); animateCounters(c); }
  catch(e){ showError(e); c.innerHTML=''; }
}

const VIEWS = {
  async dashboard(c){
    const b=state.boot, s=b.stats||{};
    let cards='';
    const card=(num,label,extra='',ico='▦',tone='')=>`<div class="card">
      <div class="kpi-head"><span class="kpi-ico ${tone}" aria-hidden="true">${ico}</span></div>
      <div class="num" data-count="${esc(num)}">${esc(num)}</div><div class="card-label">${esc(label)}</div>${extra}</div>`;
    const balanceBar=b.myBalance&&b.myBalance.acquired>0
      ? `<div class="progress" role="img" aria-label="Solde de congé restant"><div class="progress-bar" style="width:${Math.max(0,Math.min(100,Math.round(b.myBalance.remaining/b.myBalance.acquired*100)))}%"></div></div><div class="progress-label">${esc(b.myBalance.remaining)} / ${esc(b.myBalance.acquired)} jours restants</div>` : '';
    if(b.myBalance) cards+=card(b.myBalance.remaining,'jours de congé restants ('+b.myBalance.year+')',balanceBar,'◐','teal')
      +card(b.myBalance.available,'jours disponibles (demandes en cours déduites)','','✓')
      +card(b.myBalance.used,'jours déjà pris','','▤','navy');
    if(s.employees!==undefined) cards+=card(s.employees,'employés actifs','','♟')
      +card(s.structures,'structures','','▧','navy')
      +card(s.leavePendingRh,'congés en attente du service RH','','◐','amber')
      +card(s.adminPending,'demandes administratives à traiter','','▤','teal');
    if(s.team!==undefined) cards+=card(s.team,'employés dans ma structure','','♟')
      +card(s.leavePendingManager,'congés en attente de ma validation','','◐','amber');
    const quick=[];
    if(b.myEmployee) quick.push(['conges','Nouvelle demande de congé'],['documents','Demander un document']);
    if(['responsable','rh'].includes(b.user.role)) quick.push(['validation','Demandes à traiter']);
    if(['rh','administrateur'].includes(b.user.role)) quick.push(['personnel','Dossiers du personnel']);
    if(b.user.role==='administrateur') quick.push(['comptes','Comptes et rôles'],['structures','Structures']);
    c.innerHTML=`<div class="hero-panel"><h3>Bienvenue, ${esc(b.user.displayName)}</h3>
      <p>Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.
      Circuit de validation : employé → service RH (avec étape responsable si un responsable est désigné dans la structure).
      Le solde de congé n’est diminué qu’après la validation du service RH.</p>
      <div class="quick-actions">${quick.map(([v,l])=>`<button class="btn" data-quick="${v}">${esc(l)}</button>`).join('')}</div>
      <p class="muted">${esc(b.notice)}</p></div>
      <div class="cards">${cards||'<div class="card">Bienvenue.</div>'}</div>`;
    c.querySelectorAll('[data-quick]').forEach(btn=>btn.onclick=()=>showView(btn.dataset.quick));
  },
  async dossier(c){
    const e=state.boot.myEmployee, bal=state.boot.myBalance;
    if(!e){ c.innerHTML='<div class="panel">Aucun dossier employé lié à ce compte.</div>'; return; }
    const {assignments}=await api('/api/employees/'+e.id);
    c.innerHTML=`<div class="grid2"><div class="panel"><h3>${esc(e.prenom)} ${esc(e.nom)}</h3>
      <dl class="kv"><dt>Matricule</dt><dd>${esc(e.matricule)}</dd><dt>Poste</dt><dd>${esc(e.poste||'—')}</dd>
      <dt>Grade</dt><dd>${esc(e.grade||'—')}</dd><dt>Structure</dt><dd>${esc(e.structure_name)}</dd>
      <dt>Recrutement</dt><dd>${fmtDate(e.date_recrutement)}</dd><dt>Téléphone</dt><dd>${esc(e.telephone||'—')}</dd>
      <dt>E-mail</dt><dd>${esc(e.email||'—')}</dd></dl></div>
      <div class="panel"><h3>Solde de congé ${bal.year}</h3><dl class="kv">
      <dt>Jours acquis</dt><dd>${bal.acquired}</dd><dt>Jours pris</dt><dd>${bal.used}</dd>
      <dt>En cours de validation</dt><dd>${bal.pending}</dd><dt>Restants</dt><dd><strong>${bal.remaining}</strong></dd>
      <dt>Disponibles</dt><dd><strong>${bal.available}</strong></dd></dl></div></div>
      <div class="panel"><h3>Historique des affectations</h3>${table(['Structure','Poste','Début','Fin'],
        assignments.map(a=>[esc(a.structure_name),esc(a.poste||'—'),fmtDate(a.date_debut),a.date_fin?fmtDate(a.date_fin):'En cours']))}</div>`;
  },
  async conges(c){
    const {requests}=await api('/api/leave-requests');
    const mine=requests.filter(r=>r.employee_id===state.boot.myEmployee?.id);
    c.innerHTML=`<div class="toolbar"><button class="btn primary" id="new-leave">Nouvelle demande de congé</button>
      <span class="muted">Jours ouvrables : vendredi et samedi exclus (à confirmer avec l’IEPP).</span></div>
      <div class="panel">${table(['Référence','Type','Période','Jours','Motif','État','Document remis',''],
        mine.map(r=>[esc(r.reference),esc(r.type_label),fmtDate(r.start_date)+' → '+fmtDate(r.end_date),r.working_days,
          esc(r.motif)+(r.refusal_motif?`<br><span class="error">Refus : ${esc(r.refusal_motif)}</span>`:''),
          pill(LEAVE_STATUS,r.status), docCell('leave',r),
          ['en_attente_responsable','en_attente_rh'].includes(r.status)?`<button class="btn small danger" data-cancel="${r.id}">Annuler</button>`:'']))}</div>`;
    bindDownloads(c);
    $('#new-leave').onclick=()=>{
      openModal('Nouvelle demande de congé',`<form id="leave-form">
        <label>Type de congé<select name="typeId" required>${state.boot.leaveTypes.map(t=>`<option value="${t.id}">${esc(t.label)}${t.deducts_balance?'':' (sans déduction du solde)'}</option>`).join('')}</select></label>
        <div class="form-grid"><label>Date de début<input type="date" name="startDate" required></label>
        <label>Date de fin<input type="date" name="endDate" required></label></div>
        <label>Motif<textarea name="motif" required maxlength="500"></textarea></label>
        <p class="error" id="form-error"></p><button class="btn primary big">Envoyer la demande</button></form>`);
      $('#leave-form').onsubmit=async(ev)=>{ ev.preventDefault();
        const f=new FormData(ev.target);
        try{ await api('/api/leave-requests',{method:'POST',body:{typeId:Number(f.get('typeId')),
          startDate:f.get('startDate'),endDate:f.get('endDate'),motif:f.get('motif')}});
          closeModal(); await loadBootstrap(); showView('conges'); showSuccess('Demande de congé envoyée.');
        }catch(e){ $('#form-error').textContent=e.message; } };
    };
    c.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=async()=>{
      await act(()=>api(`/api/leave-requests/${b.dataset.cancel}/cancel`,{method:'POST',body:{}}),'Demande annulée.');
      await loadBootstrap(); showView('conges'); });
  },
  async documents(c){
    const {requests}=await api('/api/admin-requests');
    const mine=requests.filter(r=>r.employee_id===state.boot.myEmployee?.id);
    c.innerHTML=`<div class="toolbar"><button class="btn primary" id="new-doc">Nouvelle demande de document</button></div>
      <div class="panel">${table(['Référence','Document demandé','Motif','État','Document remis','Déposée le',''],
        mine.map(r=>[esc(r.reference),esc(r.document_label),
          esc(r.motif||'—')+(r.refusal_motif?`<br><span class="error">Refus : ${esc(r.refusal_motif)}</span>`:''),
          pill(ADMIN_STATUS,r.status), docCell('admin',r), fmtDate(r.created_at),
          r.status==='en_attente'?`<button class="btn small danger" data-cancel="${r.id}">Annuler</button>`:'']))}</div>`;
    bindDownloads(c);
    $('#new-doc').onclick=()=>{
      openModal('Demande administrative',`<form id="doc-form">
        <label>Document<select name="documentTypeId" required>${state.boot.documentTypes.map(t=>`<option value="${t.id}">${esc(t.label)}</option>`).join('')}</select></label>
        <label>Motif / précision<textarea name="motif" maxlength="500"></textarea></label>
        <p class="error" id="form-error"></p><button class="btn primary big">Envoyer au service RH</button></form>`);
      $('#doc-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
        try{ await api('/api/admin-requests',{method:'POST',body:{documentTypeId:Number(f.get('documentTypeId')),motif:f.get('motif')}});
          closeModal(); showView('documents'); showSuccess('Demande envoyée au service RH.');
        }catch(e){ $('#form-error').textContent=e.message; } };
    };
    c.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=async()=>{
      await act(()=>api(`/api/admin-requests/${b.dataset.cancel}/cancel`,{method:'POST',body:{}}),'Demande annulée.');
      showView('documents'); });
  },
  async validation(c){
    const role=state.user.role;
    const [{requests:leaves},{requests:docs}]=await Promise.all([api('/api/leave-requests'),api('/api/admin-requests')]);
    const stage=role==='responsable'?'en_attente_responsable':'en_attente_rh';
    const pending=leaves.filter(r=>r.status===stage && r.employee_id!==state.boot.myEmployee?.id);
    const person=(r)=>`<div class="person-cell"><div class="avatar" aria-hidden="true">${esc(initials(r.prenom+' '+r.nom))}</div>
      <div><strong>${esc(r.prenom+' '+r.nom)}</strong><small>${esc(r.matricule)} · ${esc(r.structure_name)}</small></div></div>`;
    let html=`<div class="panel"><h3>Congés en attente de ${role==='responsable'?'ma validation':'traitement par le service RH'}</h3>
      ${table(['Référence','Employé','Type','Période','Jours','Motif','Décision'],
      pending.map(r=>[esc(r.reference),person(r),esc(r.type_label),
        fmtDate(r.start_date)+' → '+fmtDate(r.end_date),r.working_days,esc(r.motif),
        `<div class="row-actions">${role==='rh'
          ? `<button class="btn small teal" data-traiter-leave="${r.id}">Traiter</button>`
          : `<button class="btn small teal" data-approve="${r.id}">Accepter</button>`}
         <button class="btn small danger" data-refuse="${r.id}">Refuser</button></div>`]))}</div>`;
    if(role==='rh'){
      const todo=docs.filter(r=>['en_attente','en_cours'].includes(r.status)&&r.employee_id!==state.boot.myEmployee?.id);
      html+=`<div class="panel"><h3>Demandes administratives à traiter</h3>
        ${table(['Référence','Employé','Document demandé','Motif','État','Action'],
        todo.map(r=>[esc(r.reference),person(r),esc(r.document_label),esc(r.motif||'—'),pill(ADMIN_STATUS,r.status),
          `<div class="row-actions">${r.status==='en_attente'?`<button class="btn small" data-doc="${r.id}:en_cours">En cours</button>`:''}
           <button class="btn small teal" data-traiter-doc="${r.id}">Traiter</button>
           <button class="btn small danger" data-docrefuse="${r.id}">Refuser</button></div>`]))}</div>`;
      const doneLeaves=leaves.filter(r=>r.status==='validee').slice(0,10);
      const doneDocs=docs.filter(r=>r.status==='traitee').slice(0,10);
      if(doneLeaves.length||doneDocs.length){
        html+=`<div class="panel"><h3>Demandes traitées récemment</h3>
          ${table(['Référence','Employé','Demande','État','Document remis'],
          [...doneLeaves.map(r=>[esc(r.reference),person(r),'Congé — '+esc(r.type_label),pill(LEAVE_STATUS,r.status),docCell('leave',r)]),
           ...doneDocs.map(r=>[esc(r.reference),person(r),esc(r.document_label),pill(ADMIN_STATUS,r.status),docCell('admin',r)])])}</div>`;
      }
    }
    c.innerHTML=html;
    bindDownloads(c);
    const decide=async(id,decision,motif,document)=>{
      await act(()=>api(`/api/leave-requests/${id}/decision`,{method:'POST',body:{decision,motif,document}}),
        decision==='approve'?(role==='rh'?'Demande traitée : congé validé, document remis à l’employé.':'Demande acceptée.'):'Demande refusée.');
      closeModal(); await loadBootstrap(); showView('validation'); };
    c.querySelectorAll('[data-approve]').forEach(b=>b.onclick=()=>decide(b.dataset.approve,'approve',''));
    c.querySelectorAll('[data-traiter-leave]').forEach(b=>b.onclick=()=>{
      const r=pending.find(x=>x.id==b.dataset.traiterLeave);
      traiterModal({ title:'Traiter la demande de congé '+r.reference,
        summary:`${r.prenom} ${r.nom} — ${r.type_label}, du ${fmtDate(r.start_date)} au ${fmtDate(r.end_date)} (${r.working_days} jour(s)). Joignez le document remis à l’employé, puis cliquez sur Traiter : le congé sera validé et le solde déduit.`,
        onSubmit:(document)=>decide(r.id,'approve','',document) });
    });
    c.querySelectorAll('[data-refuse]').forEach(b=>b.onclick=()=>motifModal('Motif de refus (obligatoire)',m=>decide(b.dataset.refuse,'refuse',m)));
    c.querySelectorAll('[data-doc]').forEach(b=>b.onclick=async()=>{
      const [id,status]=b.dataset.doc.split(':');
      await act(()=>api(`/api/admin-requests/${id}/process`,{method:'POST',body:{status}}),'Demande mise à jour.');
      await loadBootstrap(); showView('validation'); });
    c.querySelectorAll('[data-traiter-doc]').forEach(b=>b.onclick=()=>{
      const r=docs.find(x=>x.id==b.dataset.traiterDoc);
      traiterModal({ title:'Traiter la demande '+r.reference,
        summary:`${r.prenom} ${r.nom} — ${r.document_label}. Joignez le document remis à l’employé, puis cliquez sur Traiter pour terminer la demande.`,
        onSubmit:async(document)=>{
          await act(()=>api(`/api/admin-requests/${r.id}/process`,{method:'POST',body:{status:'traitee',document}}),
            'Demande traitée : document remis à l’employé.');
          closeModal(); await loadBootstrap(); showView('validation'); } });
    });
    c.querySelectorAll('[data-docrefuse]').forEach(b=>b.onclick=()=>motifModal('Motif de refus (obligatoire)',async m=>{
      await act(()=>api(`/api/admin-requests/${b.dataset.docrefuse}/process`,{method:'POST',body:{status:'refusee',motif:m}}),'Demande refusée.');
      await loadBootstrap(); showView('validation'); }));
  },
  async personnel(c){
    const canEdit=['rh','administrateur'].includes(state.user.role);
    c.innerHTML=`<div class="toolbar"><label>Recherche<input id="emp-q" placeholder="Nom, matricule, poste…"></label>
      <label>Structure<select id="emp-structure"><option value="">Toutes</option>
      ${state.boot.structures.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      ${canEdit?'<button class="btn primary" id="new-emp">Nouvel employé</button>':''}</div>
      <div class="panel" id="emp-list"></div>`;
    const load=async()=>{
      const q=encodeURIComponent($('#emp-q').value), st=$('#emp-structure').value;
      const {employees}=await api(`/api/employees?q=${q}${st?'&structureId='+st:''}`);
      $('#emp-list').innerHTML=table(['Matricule','Employé','Poste','Grade','Structure','État',''],
        employees.map(e=>[esc(e.matricule),
          `<div class="person-cell"><div class="avatar" aria-hidden="true">${esc(initials(e.prenom+' '+e.nom))}</div>
           <div><strong>${esc(e.prenom+' '+e.nom)}</strong><small>${esc(e.email||e.telephone||'—')}</small></div></div>`,
          esc(e.poste||'—'),esc(e.grade||'—'),esc(e.structure_name),
          e.active?'<span class="pill ok">Actif</span>':'<span class="pill bad">Inactif</span>',
          `<button class="btn small" data-view-emp="${e.id}">Dossier</button>${canEdit?` <button class="btn small" data-edit-emp="${e.id}">Modifier</button>`:''}`]));
      c.querySelectorAll('[data-view-emp]').forEach(b=>b.onclick=()=>employeeModal(Number(b.dataset.viewEmp),false));
      c.querySelectorAll('[data-edit-emp]').forEach(b=>b.onclick=()=>employeeModal(Number(b.dataset.editEmp),true));
    };
    $('#emp-q').oninput=load; $('#emp-structure').onchange=load;
    if(canEdit) $('#new-emp').onclick=()=>employeeModal(null,true);
    await load();
  },
  async structures(c){
    const {structures}=await api('/api/structures');
    c.innerHTML=`<div class="toolbar"><button class="btn primary" id="new-structure">Nouvelle structure</button></div>
      <div class="panel">${table(['Nom','Description','État',''],structures.map(s=>[esc(s.name),esc(s.description||'—'),
        s.active?'<span class="pill ok">Active</span>':'<span class="pill bad">Inactive</span>',
        `<button class="btn small" data-edit="${s.id}">Modifier</button>`]))}</div>`;
    const form=(s)=>{ openModal(s?'Modifier la structure':'Nouvelle structure',`<form id="st-form">
      <label>Nom<input name="name" required value="${esc(s?.name||'')}"></label>
      <label>Description<textarea name="description">${esc(s?.description||'')}</textarea></label>
      ${s?`<label><input type="checkbox" name="active" ${s.active?'checked':''} style="width:auto"> Structure active</label>`:''}
      <p class="error" id="form-error"></p><button class="btn primary big">Enregistrer</button></form>`);
      $('#st-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
        try{ await api(s?'/api/structures/'+s.id:'/api/structures',{method:s?'PUT':'POST',
          body:{name:f.get('name'),description:f.get('description'),active:s?!!f.get('active'):true}});
          closeModal(); await loadBootstrap(); showView('structures'); showSuccess('Structure enregistrée.');
        }catch(e){ $('#form-error').textContent=e.message; } }; };
    $('#new-structure').onclick=()=>form(null);
    c.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>form(structures.find(s=>s.id==b.dataset.edit)));
  },
  async comptes(c){
    const [{users},{employees}]=await Promise.all([api('/api/users'),api('/api/employees')]);
    c.innerHTML=`<div class="toolbar"><button class="btn primary" id="new-user">Nouveau compte</button></div>
      <div class="panel">${table(['Nom','Identifiant','Rôle','Employé lié','État',''],users.map(u=>[
        esc(u.display_name),esc(u.identifiant||u.email),esc(ROLE_LABEL[u.role]||u.role),
        u.employee_id?esc(u.prenom+' '+u.nom+' ('+u.matricule+')'):'—',
        (u.active?'<span class="pill ok">Actif</span>':'<span class="pill bad">Inactif</span>')
          +(u.must_change_password?' <span class="pill warn">Mot de passe initial à changer</span>':''),
        `<button class="btn small" data-edit-user="${u.id}">Modifier</button>`]))}</div>`;
    $('#new-user').onclick=()=>{ openModal('Nouveau compte',`<form id="user-form">
      <label>Nom affiché<input name="displayName" required></label>
      <label>Identifiant<input type="text" name="identifiant" required autocapitalize="none" spellcheck="false" placeholder="ex. employe11"></label>
      <label>Rôle<select name="role">${Object.entries(ROLE_LABEL).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label>
      <label>Dossier employé lié<select name="employeeId"><option value="">Aucun (administrateur uniquement)</option>
        ${employees.map(e=>`<option value="${e.id}">${esc(e.prenom+' '+e.nom+' ('+e.matricule+')')}</option>`).join('')}</select></label>
      <label>Mot de passe initial (12 caractères minimum)<input type="password" name="password" required minlength="12"></label>
      <p class="muted small">À remettre en main propre : le titulaire devra le changer dès sa première connexion.</p>
      <p class="error" id="form-error"></p><button class="btn primary big">Créer le compte</button></form>`);
      $('#user-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
        try{ await api('/api/users',{method:'POST',body:{displayName:f.get('displayName'),identifiant:f.get('identifiant'),
          role:f.get('role'),employeeId:f.get('employeeId')?Number(f.get('employeeId')):null,password:f.get('password')}});
          closeModal(); showView('comptes'); showSuccess('Compte créé.');
        }catch(e){ $('#form-error').textContent=e.message; } }; };
    c.querySelectorAll('[data-edit-user]').forEach(b=>b.onclick=()=>{
      const u=users.find(x=>x.id==b.dataset.editUser);
      openModal('Modifier le compte',`<form id="user-edit">
        <label>Nom affiché<input name="displayName" value="${esc(u.display_name)}" required></label>
        <label>Rôle<select name="role">${Object.entries(ROLE_LABEL).map(([v,l])=>`<option value="${v}" ${u.role===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <label><input type="checkbox" name="active" ${u.active?'checked':''} style="width:auto"> Compte actif</label>
        <label>Nouveau mot de passe (optionnel, 12 min.)<input type="password" name="newPassword" minlength="12"></label>
        <p class="error" id="form-error"></p><button class="btn primary big">Enregistrer</button></form>`);
      $('#user-edit').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
        try{ await api('/api/users/'+u.id,{method:'PUT',body:{displayName:f.get('displayName'),role:f.get('role'),
          active:!!f.get('active'),newPassword:f.get('newPassword')||undefined}});
          closeModal(); showView('comptes'); showSuccess('Compte mis à jour.');
        }catch(e){ $('#form-error').textContent=e.message; } }; });
  },
  async parametres(c){
    c.innerHTML=`<div class="grid2">
      <div class="panel"><h3>Paramètres généraux</h3><form id="settings-form">
        <label>Jours de congé annuel par défaut<input type="number" name="annualLeaveDays" min="0" max="366"
          value="${state.boot.settings.annualLeaveDays}" required></label>
        <p class="muted">Appliqué aux nouveaux soldes annuels. À confirmer avec l’IEPP.</p>
        <button class="btn primary">Enregistrer</button></form></div>
      <div class="panel"><h3>Types de congé</h3><ul>${state.boot.leaveTypes.map(t=>`<li>${esc(t.label)}${t.deducts_balance?'':' (sans déduction)'}</li>`).join('')}</ul>
        <form id="lt-form"><label>Nouveau type<input name="label" required></label>
        <label><input type="checkbox" name="deducts" checked style="width:auto"> Déduit du solde</label>
        <button class="btn">Ajouter</button></form></div>
      <div class="panel"><h3>Types de documents</h3><ul>${state.boot.documentTypes.map(t=>`<li>${esc(t.label)}</li>`).join('')}</ul>
        <form id="dt-form"><label>Nouveau document<input name="label" required></label>
        <button class="btn">Ajouter</button></form></div></div>`;
    $('#settings-form').onsubmit=async(ev)=>{ ev.preventDefault();
      await act(()=>api('/api/settings',{method:'PUT',body:{annualLeaveDays:Number(new FormData(ev.target).get('annualLeaveDays'))}}),'Paramètres enregistrés.');
      await loadBootstrap(); };
    $('#lt-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
      await act(()=>api('/api/leave-types',{method:'POST',body:{label:f.get('label'),deductsBalance:!!f.get('deducts')}}),'Type ajouté.');
      await loadBootstrap(); showView('parametres'); };
    $('#dt-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
      await act(()=>api('/api/document-types',{method:'POST',body:{label:f.get('label')}}),'Document ajouté.');
      await loadBootstrap(); showView('parametres'); };
  },
  async audit(c){
    const {entries}=await api('/api/audit');
    c.innerHTML=`<div class="panel">${table(['Date','Auteur','Action','Élément','Détails'],
      entries.map(a=>[new Date(a.created_at).toLocaleString('fr-DZ'),esc(a.actor_label),esc(a.action),
        esc(a.entity_type)+(a.entity_id?' #'+a.entity_id:''),esc(a.details||'—')]))}</div>`;
  },
  async notifications(c){
    const {notifications}=await api('/api/notifications');
    c.innerHTML=`<div class="toolbar"><button class="btn" id="read-all">Tout marquer comme lu</button></div>
      <div class="panel">${table(['Date','Message','État'],notifications.map(n=>[
        new Date(n.created_at).toLocaleString('fr-DZ'),esc(n.message),
        n.is_read?'Lue':'<span class="pill warn">Non lue</span>']))}</div>`;
    $('#read-all').onclick=async()=>{ await act(()=>api('/api/notifications/read-all',{method:'POST',body:{}}));
      await loadBootstrap(); showView('notifications'); };
  },
  async compte(c){
    c.innerHTML=`<div class="panel" style="max-width:520px"><h3>Changer mon mot de passe</h3>
      <form id="pw-form"><label>Mot de passe actuel<input type="password" name="current" required autocomplete="current-password"></label>
      <label>Nouveau mot de passe (12 caractères minimum)<input type="password" name="next" required minlength="12" autocomplete="new-password"></label>
      <p class="error" id="form-error"></p><button class="btn primary">Changer le mot de passe</button></form></div>`;
    $('#pw-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
      try{ await api('/api/auth/change-password',{method:'POST',body:{currentPassword:f.get('current'),newPassword:f.get('next')}});
        ev.target.reset(); showSuccess('Mot de passe changé.');
      }catch(e){ $('#form-error').textContent=e.message; } };
  }
};
function table(headers, rows){
  if(!rows.length) return '<div class="empty-state"><div class="empty-ico" aria-hidden="true">◐</div><p>Aucun élément.</p></div>';
  return `<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r=>`<tr>${r.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function motifModal(title, onSubmit){
  openModal(title,`<form id="motif-form"><label>Motif<textarea name="motif" required maxlength="500"></textarea></label>
    <p class="error" id="form-error"></p><button class="btn danger big">Confirmer le refus</button></form>`);
  $('#motif-form').onsubmit=async(ev)=>{ ev.preventDefault();
    const motif=new FormData(ev.target).get('motif');
    if(!String(motif).trim()){ $('#form-error').textContent='Le motif est obligatoire.'; return; }
    closeModal(); await onSubmit(motif); };
}
async function employeeModal(id, editable){
  let emp=null, balance=null, assignments=[];
  if(id){ const d=await api('/api/employees/'+id); emp=d.employee; balance=d.balance; assignments=d.assignments; }
  const ro=editable?'':'disabled';
  openModal(emp?`Dossier — ${emp.prenom} ${emp.nom}`:'Nouvel employé',`<form id="emp-form">
    <div class="form-grid">
    <label>Matricule<input name="matricule" required ${emp?'disabled':''} value="${esc(emp?.matricule||'')}"></label>
    <label>Structure<select name="structureId" required ${ro}>${state.boot.structures.map(s=>
      `<option value="${s.id}" ${emp?.structure_id===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>Nom<input name="nom" required ${ro} value="${esc(emp?.nom||'')}"></label>
    <label>Prénom<input name="prenom" required ${ro} value="${esc(emp?.prenom||'')}"></label>
    <label>Date de naissance<input type="date" name="dateNaissance" ${ro} value="${esc(emp?.date_naissance||'')}"></label>
    <label>Date de recrutement<input type="date" name="dateRecrutement" ${ro} value="${esc(emp?.date_recrutement||'')}"></label>
    <label>Poste<input name="poste" ${ro} value="${esc(emp?.poste||'')}"></label>
    <label>Grade<input name="grade" ${ro} value="${esc(emp?.grade||'')}"></label>
    <label>Téléphone<input name="telephone" ${ro} value="${esc(emp?.telephone||'')}"></label>
    <label>E-mail<input type="email" name="email" ${ro} value="${esc(emp?.email||'')}"></label>
    ${editable&&emp?`<label><input type="checkbox" name="active" ${emp.active?'checked':''} style="width:auto"> Dossier actif</label>`:''}
    </div>
    ${balance?`<p><strong>Solde ${balance.year} :</strong> ${balance.acquired} acquis, ${balance.used} pris, ${balance.remaining} restants, ${balance.available} disponibles.</p>`:''}
    ${assignments.length?`<h4>Affectations</h4>${table(['Structure','Poste','Début','Fin'],
      assignments.map(a=>[esc(a.structure_name),esc(a.poste||'—'),fmtDate(a.date_debut),a.date_fin?fmtDate(a.date_fin):'En cours']))}`:''}
    <p class="error" id="form-error"></p>
    ${editable?'<button class="btn primary big">Enregistrer</button>':''}</form>
    ${editable&&emp?`<hr><form id="balance-form"><label>Ajuster les jours acquis (${balance.year})
      <input type="number" name="acquired" min="0" max="366" value="${balance.acquired}" required></label>
      <button class="btn">Mettre à jour le solde</button></form>`:''}`);
  if(editable){
    $('#emp-form').onsubmit=async(ev)=>{ ev.preventDefault(); const f=new FormData(ev.target);
      const body={matricule:f.get('matricule'),nom:f.get('nom'),prenom:f.get('prenom'),
        dateNaissance:f.get('dateNaissance')||null,dateRecrutement:f.get('dateRecrutement')||null,
        poste:f.get('poste'),grade:f.get('grade'),telephone:f.get('telephone'),email:f.get('email'),
        structureId:Number(f.get('structureId')),active:emp?!!f.get('active'):true};
      try{ await api(emp?'/api/employees/'+emp.id:'/api/employees',{method:emp?'PUT':'POST',body});
        closeModal(); showView('personnel'); showSuccess('Dossier enregistré.');
      }catch(e){ $('#form-error').textContent=e.message; } };
    if(emp) $('#balance-form').onsubmit=async(ev)=>{ ev.preventDefault();
      try{ await api(`/api/employees/${emp.id}/balance`,{method:'POST',
        body:{year:balance.year,acquired:Number(new FormData(ev.target).get('acquired'))}});
        closeModal(); showSuccess('Solde mis à jour.');
      }catch(e){ showError(e); } };
  }
}

$('#toggle-password').onclick=()=>{
  const input=$('#login-password'), show=input.type==='password';
  input.type=show?'text':'password';
  $('#toggle-password').textContent=show?'Masquer':'Afficher';
  $('#toggle-password').setAttribute('aria-label',show?'Masquer le mot de passe':'Afficher le mot de passe');
  input.focus();
};
$('#login-form').onsubmit=async(ev)=>{
  ev.preventDefault(); $('#login-error').textContent='';
  const identifiant=$('#login-identifiant').value.trim(), password=$('#login-password').value;
  if(!identifiant||!password){ $('#login-error').textContent='Entrez votre identifiant et votre mot de passe.'; return; }
  const submit=$('#login-submit'); submit.disabled=true; submit.classList.add('loading'); submit.textContent='Connexion en cours…';
  try{
    const d=await api('/api/auth/login',{method:'POST',body:{identifiant,password}});
    state.csrf=d.csrfToken; state.user=d.user;
    $('#login-password').value='';
    if(d.mustChangePassword){ showChangePassword(password); return; }
    await loadBootstrap(); showView('dashboard');
  }catch(e){ $('#login-error').textContent=e.message; }
  finally{ submit.disabled=false; submit.classList.remove('loading'); submit.textContent='Se connecter'; }
};
function showChangePassword(currentPassword=''){
  $('#login-view').hidden=true; $('#app-view').hidden=true; $('#change-password-view').hidden=false;
  $('#cp-error').textContent=''; $('#cp-current').value=currentPassword;
  $('#cp-next').value=''; $('#cp-confirm').value='';
  (currentPassword?$('#cp-next'):$('#cp-current')).focus();
}
$('#change-password-form').onsubmit=async(ev)=>{
  ev.preventDefault(); $('#cp-error').textContent='';
  const current=$('#cp-current').value, next=$('#cp-next').value, confirm=$('#cp-confirm').value;
  const shakeCp=()=>{};
  if(next.length<12){ $('#cp-error').textContent='Le nouveau mot de passe doit contenir au moins 12 caractères.'; shakeCp(); return; }
  if(next!==confirm){ $('#cp-error').textContent='La confirmation ne correspond pas au nouveau mot de passe.'; shakeCp(); return; }
  const submit=$('#cp-submit'); submit.disabled=true; submit.classList.add('loading');
  try{
    await api('/api/auth/change-password',{method:'POST',body:{currentPassword:current,newPassword:next}});
    $('#cp-current').value=''; $('#cp-next').value=''; $('#cp-confirm').value='';
    await loadBootstrap(); showView('dashboard'); showSuccess('Mot de passe changé. Bienvenue !');
  }catch(e){ $('#cp-error').textContent=e.message; shakeCp(); }
  finally{ submit.disabled=false; submit.classList.remove('loading'); }
};
async function doLogout(){
  try{ await api('/api/auth/logout',{method:'POST',body:{}}); }catch{}
  state={user:null,csrf:null,boot:null,view:'dashboard'};
  $('#app-view').hidden=true; $('#change-password-view').hidden=true; $('#login-view').hidden=false;
}
$('#cp-logout').onclick=doLogout;
$('#logout-btn').onclick=doLogout;
$('#notif-btn').onclick=()=>showView('notifications');
$('#global-search').addEventListener('input',(ev)=>{
  const q=ev.target.value.trim().toLowerCase();
  document.querySelectorAll('#view-content tbody tr').forEach(tr=>{
    tr.style.display=!q||tr.textContent.toLowerCase().includes(q)?'':'none'; });
});

(async()=>{
  try{
    const me=await api('/api/auth/me');
    state.csrf=me.csrfToken; state.user=me.user;
    if(me.mustChangePassword){ showChangePassword(); return; }
    await loadBootstrap(); showView('dashboard');
  }catch{ $('#login-view').hidden=false; $('#app-view').hidden=true; $('#change-password-view').hidden=true; }
})();
