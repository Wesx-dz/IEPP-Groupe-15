'use strict';
/* Tests de bout en bout — Gestion du Personnel — IEPP Groupe 15 (version de production, base temporaire) */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

let PORT = 3107;
let BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpd-test-'));
const DB = path.join(tmp, 'test.sqlite');
let passed = 0;
function ok(name, cond) { assert(cond, name); passed++; console.log('  ✓', name); }

let proc;
function startServer(opts = {}) {
  PORT = opts.port || 3107; BASE = `http://127.0.0.1:${PORT}`;
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: opts.db || DB };
  delete env.ADMIN_IDENTIFIANT; delete env.ADMIN_PASSWORD; delete env.ADMIN_NAME;
  Object.assign(env, opts.env || {});
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'server.js')],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', d => process.stderr.write('[serveur] ' + d));
  return waitHealth();
}
async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return r.json(); } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Serveur injoignable');
}
function stopServer() { return new Promise(res => { if (!proc) return res(); proc.once('exit', res); proc.kill(); }); }

function client() {
  let cookie = '', csrf = '';
  return {
    async call(method, p, body) {
      const r = await fetch(BASE + p, { method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}),
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
        body: body ? JSON.stringify(body) : undefined });
      const setCookie = r.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const data = await r.json().catch(() => ({}));
      if (data.csrfToken) csrf = data.csrfToken;
      return { status: r.status, data, headers: r.headers };
    },
    async raw(p) {
      const r = await fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} });
      return { status: r.status, headers: r.headers, text: await r.text() };
    },
    async login(identifiant, password) {
      const r = await this.call('POST', '/api/auth/login', { identifiant, password });
      assert.strictEqual(r.status, 200, 'login ' + identifiant + ' : ' + JSON.stringify(r.data));
      return r;
    },
    /* Première connexion : mot de passe initial, puis changement forcé. */
    async loginAndChange(identifiant, initialPassword, newPassword) {
      const r = await this.login(identifiant, initialPassword);
      assert.strictEqual(r.data.mustChangePassword, true, identifiant + ' : changement forcé attendu');
      const blocked = await this.call('GET', '/api/bootstrap');
      assert.strictEqual(blocked.status, 403, identifiant + ' : accès bloqué avant changement');
      const changed = await this.call('POST', '/api/auth/change-password',
        { currentPassword: initialPassword, newPassword });
      assert.strictEqual(changed.status, 200, identifiant + ' : changement ' + JSON.stringify(changed.data));
      return this;
    }
  };
}

const ROSTER = [
  ['prof', 'Admin@2026', 'Prof', 'administrateur', 'ProfNouveau2026!'],
  ['bourahla.moncif', 'Rh@2026', 'BOURAHLA MONCIF SALAH EDDINE', 'rh', 'BourahlaNouveau2026!'],
  ['mahsah.faiz', 'Rh@2026', 'MAHSAH FAIZ ADLENE', 'rh', 'MahsahNouveau2026!'],
  ['tahi.aimen', 'Employe@2026', 'TAHI AIMEN', 'employe', 'TahiNouveau2026!'],
  ['rabahallah.imad', 'Employe@2026', 'RABAHALLAH IMAD EDDINE', 'employe', 'RabahallahNouveau2026!'],
  ['guernine.achref', 'Employe@2026', 'GUERNINE ACHREF', 'employe', 'GuernineNouveau2026!'],
  ['allali.riad', 'Employe@2026', 'ALLALI RIAD', 'employe', 'AllaliNouveau2026!'],
];

const PDF_DOC = { name: 'decision-conge.pdf', type: 'application/pdf',
  dataBase64: Buffer.from('%PDF-1.4\n% document de traitement IEPP Groupe 15\n%%EOF').toString('base64') };
const PNG_DOC = { name: 'attestation.png', type: 'image/png',
  dataBase64: Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),
    Buffer.from('png-test')]).toString('base64') };
const BAD_DOC = { name: 'document.pdf', type: 'application/pdf',
  dataBase64: Buffer.from('ceci nest pas un pdf').toString('base64') };
const BIG_DOC = { name: 'gros.pdf', type: 'application/pdf',
  dataBase64: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2*1024*1024, 65)]).toString('base64') };

(async () => {
  const health = await startServer();
  ok('health ok + production + admin configuré', health.ok && health.mode === 'production' && health.adminConfigured);

  const anon = client();
  ok('anonyme rejeté (bootstrap)', (await anon.call('GET', '/api/bootstrap')).status === 401);
  ok('anonyme rejeté (employés)', (await anon.call('GET', '/api/employees')).status === 401);
  const src = await fetch(BASE + '/server/server.js');
  ok('code serveur non servi statiquement', src.status === 404);
  const home = await (await fetch(BASE + '/')).text();
  ok('version de production dans l’interface', home.includes('Version de production') && home.includes('Gestion du Personnel — IEPP Groupe 15'));
  ok('aucune mention pilote/démo/fictif/prototype/preview dans l’interface',
    !/pilote|démo|demo|fictif|prototype|preview/i.test(home));
  ok('marque IEPP Groupe 15 / Wassin Tahi', home.includes('Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi'));
  ok('login moderne : identifiant + mot de passe uniquement',
    home.includes('id="login-identifiant"') && home.includes('>Identifiant</label>')
    && home.includes('id="login-password"') && !home.includes('login-email')
    && !home.includes('Adresse e-mail'));
  ok('écran de changement forcé du mot de passe initial présent',
    home.includes('id="change-password-view"') && home.includes('12 caractères minimum'));
  const css = await (await fetch(BASE + '/css/styles.css')).text();
  ok('règle [hidden] prioritaire (une seule vue à la fois, pas de pages empilées)',
    /\[hidden\]\{display:none!important\}/.test(css));
  ok('aucune mention interdite dans l’interface',
    !/Alg.rie Poste/.test(home) && !/Alg.rie Poste/.test(css));
  const appJs = await (await fetch(BASE + '/js/app.js')).text();
  ok('bouton Traiter + upload document dans le front',
    appJs.includes('Traiter') && appJs.includes('upload-input') && !/Alg.rie Poste/.test(appJs));
  ok('aucun sélecteur/liste de comptes dans le front',
    !/role.?switch|switchRole|choisir un compte|demoLogin/i.test(appJs));
  ok('mauvais mot de passe rejeté',
    (await client().call('POST', '/api/auth/login', { identifiant: 'prof', password: 'mauvais' })).status === 401);

  /* --- Prof : première connexion, blocage, changement forcé --- */
  const prof = client();
  const profLogin = await prof.login('prof', 'Admin@2026');
  ok('Prof : connexion initiale, changement forcé signalé',
    profLogin.data.mustChangePassword === true && profLogin.data.user.displayName === 'Prof'
    && profLogin.data.user.role === 'administrateur');
  ok('Prof : accès bloqué avant changement (bootstrap, users, structures)',
    (await prof.call('GET', '/api/bootstrap')).status === 403
    && (await prof.call('GET', '/api/users')).status === 403
    && (await prof.call('POST', '/api/structures', { name: 'Bloquée' })).status === 403);
  ok('Prof : /api/auth/me accessible pendant le blocage',
    (await prof.call('GET', '/api/auth/me')).data.mustChangePassword === true);
  ok('nouveau mot de passe trop court rejeté',
    (await prof.call('POST', '/api/auth/change-password',
      { currentPassword: 'Admin@2026', newPassword: 'court' })).status === 400);
  ok('changement du mot de passe de Prof',
    (await prof.call('POST', '/api/auth/change-password',
      { currentPassword: 'Admin@2026', newPassword: 'ProfNouveau2026!' })).status === 200);
  ok('Prof : accès débloqué après changement', (await prof.call('GET', '/api/bootstrap')).status === 200);
  ok('ancien mot de passe initial de Prof rejeté',
    (await client().call('POST', '/api/auth/login', { identifiant: 'prof', password: 'Admin@2026' })).status === 401);

  /* --- Effectif exact : 7 comptes, 6 dossiers, 1 structure --- */
  const users = (await prof.call('GET', '/api/users')).data.users;
  ok('exactement 7 comptes pré-créés', users.length === 7);
  ok('noms, identifiants et rôles exacts de l’effectif',
    ROSTER.every(([identifiant, , name, role]) => {
      const u = users.find(x => x.identifiant === identifiant);
      return u && u.display_name === name && u.role === role && u.active === 1;
    }));
  ok('changement forcé en attente pour les 6 autres comptes',
    users.filter(u => u.must_change_password === 1).length === 6
    && users.find(u => u.identifiant === 'prof').must_change_password === 0);

  const structures = (await prof.call('GET', '/api/structures')).data.structures;
  ok('structure unique « IEPP — Groupe 15 »',
    structures.length === 1 && structures[0].name === 'IEPP — Groupe 15');

  const employees = (await prof.call('GET', '/api/employees')).data.employees;
  ok('exactement 6 dossiers (4 employés + 2 RH)', employees.length === 6);
  const expectedDossiers = [
    ['G15-001', 'TAHI', 'AIMEN'], ['G15-002', 'RABAHALLAH', 'IMAD EDDINE'],
    ['G15-003', 'GUERNINE', 'ACHREF'], ['G15-004', 'ALLALI', 'RIAD'],
    ['G15-005', 'BOURAHLA', 'MONCIF SALAH EDDINE'], ['G15-006', 'MAHSAH', 'FAIZ ADLENE'],
  ];
  ok('matricules G15-001..G15-006 et noms exacts',
    expectedDossiers.every(([matricule, nom, prenom]) => {
      const e = employees.find(x => x.matricule === matricule);
      return e && e.nom === nom && e.prenom === prenom && e.structure_name === 'IEPP — Groupe 15';
    }));
  ok('aucune donnée personnelle inventée (naissance/téléphone/e-mail/grade/recrutement vides)',
    employees.every(e => !e.date_naissance && !e.telephone && !e.email && !e.grade && !e.date_recrutement));
  const empId = (matricule) => employees.find(e => e.matricule === matricule).id;

  /* --- Les 6 autres comptes : connexion + changement forcé --- */
  const clients = { prof };
  for (const [identifiant, initial, , , newPassword] of ROSTER.slice(1)) {
    clients[identifiant] = await client().loginAndChange(identifiant, initial, newPassword);
  }
  ok('7 comptes : connexion initiale + changement forcé + accès débloqué', true);
  ok('mots de passe initiaux rejetés après changement',
    (await client().call('POST', '/api/auth/login', { identifiant: 'tahi.aimen', password: 'Employe@2026' })).status === 401
    && (await client().call('POST', '/api/auth/login', { identifiant: 'bourahla.moncif', password: 'Rh@2026' })).status === 401);

  const bourahla = clients['bourahla.moncif'], mahsah = clients['mahsah.faiz'];
  const tahi = clients['tahi.aimen'], rabahallah = clients['rabahallah.imad'];
  const guernine = clients['guernine.achref'], allali = clients['allali.riad'];

  /* --- Demandes pré-créées cohérentes --- */
  const leaves = (await bourahla.call('GET', '/api/leave-requests')).data.requests;
  const byRef = (ref) => leaves.find(r => r.reference === ref);
  ok('congé pré-créé validé CG-2027-0001 (TAHI, 3 jours, janvier 2027)',
    byRef('CG-2027-0001')?.status === 'validee' && byRef('CG-2027-0001').working_days === 3
    && byRef('CG-2027-0001').employee_id === empId('G15-001')
    && byRef('CG-2027-0001').start_date === '2027-01-04');
  ok('congé pré-créé en attente RH CG-2027-0002 (GUERNINE)',
    byRef('CG-2027-0002')?.status === 'en_attente_rh'
    && byRef('CG-2027-0002').employee_id === empId('G15-003'));
  ok('congé pré-créé refusé avec motif CG-2027-0003 (ALLALI)',
    byRef('CG-2027-0003')?.status === 'refusee' && !!byRef('CG-2027-0003').refusal_motif
    && byRef('CG-2027-0003').employee_id === empId('G15-004'));

  const docs = (await bourahla.call('GET', '/api/admin-requests')).data.requests;
  const docByRef = (ref) => docs.find(r => r.reference === ref);
  ok('demande administrative pré-créée en cours DA-2027-0001 (RABAHALLAH)',
    docByRef('DA-2027-0001')?.status === 'en_cours'
    && docByRef('DA-2027-0001').employee_id === empId('G15-002'));
  ok('demande administrative pré-créée traitée DA-2027-0002 (ALLALI)',
    docByRef('DA-2027-0002')?.status === 'traitee'
    && docByRef('DA-2027-0002').employee_id === empId('G15-004'));

  const balance2027 = async (matricule) =>
    (await bourahla.call('POST', `/api/employees/${empId(matricule)}/balance`, { year: 2027, acquired: 30 })).data.balance;
  const tahiBal = await balance2027('G15-001');
  ok('solde 2027 TAHI cohérent : 30 acquis, 3 pris, 27 restants',
    tahiBal.acquired === 30 && tahiBal.used === 3 && tahiBal.remaining === 27 && tahiBal.pending === 0);
  const guernineBal = await balance2027('G15-003');
  ok('solde 2027 GUERNINE : demande en attente réservée, non déduite',
    guernineBal.used === 0 && guernineBal.pending === 3 && guernineBal.available === 27);
  const allaliBal = await balance2027('G15-004');
  ok('solde 2027 ALLALI : refus sans déduction', allaliBal.used === 0 && allaliBal.pending === 0);

  ok('notifications pré-créées reçues par le service RH',
    (await bourahla.call('GET', '/api/notifications')).data.notifications
      .some(n => n.message.includes('CG-2027-0002')));
  ok('notifications pré-créées reçues par les employés',
    (await tahi.call('GET', '/api/notifications')).data.notifications
      .some(n => n.message.includes('CG-2027-0001')));
  const auditEntries = (await prof.call('GET', '/api/audit')).data.entries;
  ok('journal d’audit pré-créé (dépôts, validation, refus, traitement)',
    auditEntries.some(a => a.action === 'validation_conge' && a.details.includes('CG-2027-0001'))
    && auditEntries.some(a => a.action === 'refus_conge' && a.details.includes('CG-2027-0003'))
    && auditEntries.some(a => a.action === 'traitement_demande_administrative' && a.details.includes('DA-2027-0002')));

  /* --- Cloisonnement --- */
  ok('employé ne voit que son dossier',
    (await tahi.call('GET', '/api/employees')).data.employees.length === 1);
  ok('employé ne peut pas créer de structure',
    (await tahi.call('POST', '/api/structures', { name: 'Interdite' })).status === 403);
  ok('employé ne voit pas les comptes',
    (await tahi.call('GET', '/api/users')).status === 403);

  /* --- Circuit Employé → Service RH (aucun responsable dans l’effectif) --- */
  const boot = (await tahi.call('GET', '/api/bootstrap')).data;
  const leaveType = boot.leaveTypes.find(t => t.deducts_balance);
  const docType = boot.documentTypes[0];

  const over = await tahi.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-02-01', endDate: '2027-03-15', motif: 'Trop long' });
  ok('demande dépassant le solde bloquée', over.status === 400 && /Solde insuffisant/.test(over.data.error));

  const created = await tahi.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-02-01', endDate: '2027-02-02', motif: 'Congé annuel' });
  ok('nouvelle demande envoyée directement au service RH',
    created.status === 201 && created.data.request.status === 'en_attente_rh'
    && created.data.request.working_days === 2);
  const leaveId = created.data.request.id;
  ok('référence séquentielle CG-AAAA-NNNN', /^CG-\d{4}-\d{4}$/.test(created.data.request.reference));

  const overlap = await tahi.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-02-02', endDate: '2027-02-03', motif: 'Chevauchement' });
  ok('chevauchement bloqué', overlap.status === 409);
  ok('employé ne peut pas décider sur sa propre demande',
    (await tahi.call('POST', `/api/leave-requests/${leaveId}/decision`, { decision: 'approve' })).status === 403);
  ok('administrateur ne valide pas à la place du service RH',
    (await prof.call('POST', `/api/leave-requests/${leaveId}/decision`, { decision: 'approve' })).status === 403);
  ok('refus RH sans motif rejeté',
    (await bourahla.call('POST', `/api/leave-requests/${leaveId}/decision`, { decision: 'refuse' })).status === 400);

  ok('Traiter sans document rejeté (RH)',
    (await bourahla.call('POST', `/api/leave-requests/${leaveId}/decision`, { decision: 'approve' })).status === 400);
  ok('document au mauvais format rejeté (magic bytes)',
    (await bourahla.call('POST', `/api/leave-requests/${leaveId}/decision`,
      { decision: 'approve', document: BAD_DOC })).status === 400);
  ok('document trop volumineux rejeté (> 2 Mo)',
    (await bourahla.call('POST', `/api/leave-requests/${leaveId}/decision`,
      { decision: 'approve', document: BIG_DOC })).status === 400);
  const approved = await bourahla.call('POST', `/api/leave-requests/${leaveId}/decision`,
    { decision: 'approve', document: PDF_DOC });
  ok('Traiter avec document : congé validé par le service RH (BOURAHLA)',
    approved.status === 200 && approved.data.request.status === 'validee'
    && approved.data.request.treated_document_name === 'decision-conge.pdf'
    && approved.data.request.treated_document_type === 'application/pdf'
    && !('treated_document_data' in approved.data.request));
  const ownerDl = await tahi.raw(`/api/leave-requests/${leaveId}/document`);
  ok('employé concerné télécharge le document remis',
    ownerDl.status === 200 && ownerDl.text.startsWith('%PDF-')
    && /attachment/.test(ownerDl.headers.get('content-disposition') || ''));
  ok('autre employé : téléchargement interdit (403)',
    (await allali.raw(`/api/leave-requests/${leaveId}/document`)).status === 403);
  ok('RH et administrateur peuvent télécharger le document',
    (await mahsah.raw(`/api/leave-requests/${leaveId}/document`)).status === 200
    && (await prof.raw(`/api/leave-requests/${leaveId}/document`)).status === 200);
  ok('employé notifié avec le nom du document',
    (await tahi.call('GET', '/api/notifications')).data.notifications
      .some(n => n.message.includes('decision-conge.pdf')));
  ok('solde 2027 TAHI déduit exactement une fois (3+2=5 pris)',
    (await balance2027('G15-001')).used === 5);
  ok('double décision rejetée (autre RH)',
    (await mahsah.call('POST', `/api/leave-requests/${leaveId}/decision`, { decision: 'approve', document: PDF_DOC })).status === 409);
  ok('solde inchangé après double décision', (await balance2027('G15-001')).used === 5);

  /* L'autre RH peut aussi décider : demande pré-créée de GUERNINE. */
  const guernineDecision = await mahsah.call('POST',
    `/api/leave-requests/${byRef('CG-2027-0002').id}/decision`, { decision: 'approve', document: PDF_DOC });
  ok('validation par l’autre RH (MAHSAH) de la demande pré-créée',
    guernineDecision.status === 200 && guernineDecision.data.request.status === 'validee'
    && (await balance2027('G15-003')).used === 3);

  /* Refus motivé par le service RH. */
  const allaliLeave = await allali.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-03-01', endDate: '2027-03-02', motif: 'Congé annuel' });
  const refused = await bourahla.call('POST', `/api/leave-requests/${allaliLeave.data.request.id}/decision`,
    { decision: 'refuse', motif: 'Nécessités de service.' });
  ok('refus RH motivé accepté et clôturé',
    refused.status === 200 && refused.data.request.status === 'refusee'
    && refused.data.request.refusal_motif.includes('Nécessités de service')
    && (await balance2027('G15-004')).used === 0);

  /* Un RH dépose sa demande ; l’autre RH décide, jamais lui-même. */
  const rhLeave = await bourahla.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-04-05', endDate: '2027-04-06', motif: 'Congé annuel' });
  ok('RH dépose sa propre demande (en attente RH)',
    rhLeave.status === 201 && rhLeave.data.request.status === 'en_attente_rh');
  ok('RH ne décide pas sur sa propre demande',
    (await bourahla.call('POST', `/api/leave-requests/${rhLeave.data.request.id}/decision`, { decision: 'approve' })).status === 403);
  ok('l’autre RH valide la demande du RH',
    (await mahsah.call('POST', `/api/leave-requests/${rhLeave.data.request.id}/decision`, { decision: 'approve', document: PDF_DOC })).data.request.status === 'validee');

  /* --- Demandes administratives --- */
  const doc = await rabahallah.call('POST', '/api/admin-requests', { documentTypeId: docType.id, motif: 'Demande' });
  ok('demande administrative créée', doc.status === 201 && doc.data.request.status === 'en_attente');
  const docId = doc.data.request.id;
  ok('employé ne traite pas sa demande',
    (await rabahallah.call('POST', `/api/admin-requests/${docId}/process`, { status: 'traitee' })).status === 403);
  ok('RH passe en cours (sans document)',
    (await mahsah.call('POST', `/api/admin-requests/${docId}/process`, { status: 'en_cours' })).data.request.status === 'en_cours');
  ok('demande administrative : Traiter sans document rejeté',
    (await bourahla.call('POST', `/api/admin-requests/${docId}/process`, { status: 'traitee' })).status === 400);
  const docDone2 = await bourahla.call('POST', `/api/admin-requests/${docId}/process`,
    { status: 'traitee', document: PNG_DOC });
  ok('demande administrative traitée avec document PNG joint',
    docDone2.status === 200 && docDone2.data.request.status === 'traitee'
    && docDone2.data.request.treated_document_name === 'attestation.png');
  ok('employé télécharge le document administratif, autre employé interdit',
    (await rabahallah.raw(`/api/admin-requests/${docId}/document`)).status === 200
    && (await tahi.raw(`/api/admin-requests/${docId}/document`)).status === 403);
  ok('transition invalide rejetée',
    (await bourahla.call('POST', `/api/admin-requests/${docId}/process`, { status: 'en_cours' })).status === 409);
  ok('RH termine la demande pré-créée en cours',
    (await mahsah.call('POST', `/api/admin-requests/${docByRef('DA-2027-0001').id}/process`, { status: 'traitee', document: PDF_DOC })).data.request.status === 'traitee');

  /* --- Responsable ajouté plus tard : circuit en deux étapes --- */
  const respEmp = (await prof.call('POST', '/api/employees',
    { matricule: 'G15-007', nom: 'RESPONSABLE', prenom: 'AJOUTE', structureId: structures[0].id, poste: 'Responsable' })).data.employee;
  const otherStructure = (await prof.call('POST', '/api/structures', { name: 'Autre structure' })).data.structure;
  const resp2Emp = (await prof.call('POST', '/api/employees',
    { matricule: 'G15-008', nom: 'RESPONSABLE', prenom: 'AUTRE', structureId: otherStructure.id, poste: 'Responsable' })).data.employee;
  await prof.call('POST', '/api/users', { identifiant: 'responsable.ajoute', displayName: 'RESPONSABLE AJOUTE',
    role: 'responsable', employeeId: respEmp.id, password: 'InitialResponsable2026' });
  await prof.call('POST', '/api/users', { identifiant: 'responsable.autre', displayName: 'RESPONSABLE AUTRE',
    role: 'responsable', employeeId: resp2Emp.id, password: 'InitialResponsable2026' });
  const responsable = await client().loginAndChange('responsable.ajoute', 'InitialResponsable2026', 'ResponsableNouveau2026!');
  const responsable2 = await client().loginAndChange('responsable.autre', 'InitialResponsable2026', 'Responsable2Nouveau2026!');
  ok('comptes créés par l’admin : changement forcé à la première connexion', true);

  const twoStep = await tahi.call('POST', '/api/leave-requests',
    { typeId: leaveType.id, startDate: '2027-05-03', endDate: '2027-05-04', motif: 'Congé annuel' });
  ok('avec un responsable dans la structure : première étape responsable',
    twoStep.status === 201 && twoStep.data.request.status === 'en_attente_responsable');
  ok('RH ne peut pas sauter l’étape responsable',
    (await bourahla.call('POST', `/api/leave-requests/${twoStep.data.request.id}/decision`, { decision: 'approve' })).status === 403);
  ok('responsable d’une autre structure bloqué',
    (await responsable2.call('POST', `/api/leave-requests/${twoStep.data.request.id}/decision`, { decision: 'approve' })).status === 403);
  ok('validation responsable → en attente RH',
    (await responsable.call('POST', `/api/leave-requests/${twoStep.data.request.id}/decision`, { decision: 'approve' })).data.request.status === 'en_attente_rh');
  ok('validation finale RH après responsable',
    (await mahsah.call('POST', `/api/leave-requests/${twoStep.data.request.id}/decision`, { decision: 'approve', document: PDF_DOC })).data.request.status === 'validee');

  /* --- Persistance et idempotence du seed après redémarrage --- */
  await stopServer();
  const health2 = await startServer();
  ok('redémarrage : serveur sain', health2.ok && health2.adminConfigured);
  const prof2 = client(); await prof2.login('prof', 'ProfNouveau2026!');
  const usersAfter = (await prof2.call('GET', '/api/users')).data.users;
  ok('redémarrage : seed non réinjecté (7 comptes initiaux + 2 créés)',
    usersAfter.length === 9
    && usersAfter.filter(u => u.identifiant === 'prof').length === 1);
  const leavesAfter = (await prof2.call('GET', '/api/leave-requests')).data.requests;
  ok('redémarrage : demandes pré-créées présentes une seule fois',
    leavesAfter.filter(r => r.reference === 'CG-2027-0001').length === 1
    && leavesAfter.filter(r => r.reference === 'CG-2027-0002').length === 1);
  await stopServer();

  /* --- Surcharge ADMIN_IDENTIFIANT / ADMIN_PASSWORD pour Prof --- */
  const db2 = path.join(tmp, 'override.sqlite');
  await startServer({ port: 3108, db: db2,
    env: { ADMIN_IDENTIFIANT: 'professeur', ADMIN_PASSWORD: 'SecretProf2026!' } });
  ok('surcharge env : identifiant par défaut prof rejeté',
    (await client().call('POST', '/api/auth/login', { identifiant: 'prof', password: 'Admin@2026' })).status === 401);
  const profOverride = client();
  const overrideLogin = await profOverride.login('professeur', 'SecretProf2026!');
  ok('surcharge env : Prof se connecte avec les identifiants définis, changement forcé',
    overrideLogin.data.user.displayName === 'Prof' && overrideLogin.data.mustChangePassword === true);
  await profOverride.call('POST', '/api/auth/change-password',
    { currentPassword: 'SecretProf2026!', newPassword: 'ProfOverrideNouveau2026!' });
  ok('surcharge env : effectif complet toujours créé (7 comptes)',
    (await profOverride.call('GET', '/api/users')).data.users.length === 7);
  await stopServer();

  /* --- Migration sur base existante (ancien schéma, données conservées) --- */
  const { DatabaseSync } = require('node:sqlite');
  const oldDb = path.join(tmp, 'ancien-schema.sqlite');
  const raw = new DatabaseSync(oldDb);
  raw.exec(`CREATE TABLE structures(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE TABLE leave_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
      employee_id INTEGER NOT NULL, type_id INTEGER NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
      working_days REAL NOT NULL, motif TEXT NOT NULL, status TEXT NOT NULL, refusal_motif TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE admin_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
      employee_id INTEGER NOT NULL, document_type_id INTEGER NOT NULL, motif TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL, refusal_motif TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES('initial_roster_seeded','1');
    INSERT INTO structures(name,description,created_at) VALUES('Structure existante','à conserver','2026-12-31T00:00:00.000Z');`);
  raw.close();
  await startServer({ port: 3109, db: oldDb });
  await stopServer();
  const migrated = new DatabaseSync(oldDb, { readOnly: true });
  const leaveCols = migrated.prepare('PRAGMA table_info(leave_requests)').all().map(c => c.name);
  const adminCols = migrated.prepare('PRAGMA table_info(admin_requests)').all().map(c => c.name);
  const sentinel = migrated.prepare('SELECT name FROM structures').get();
  migrated.close();
  ok('migration : colonnes document ajoutées aux deux tables existantes',
    ['treated_document_name','treated_document_type','treated_document_size','treated_document_data']
      .every(c => leaveCols.includes(c) && adminCols.includes(c)));
  ok('migration : données existantes conservées (aucun effacement)',
    sentinel && sentinel.name === 'Structure existante');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${passed} tests réussis.`);
})().catch(async e => { console.error('\nÉCHEC :', e.message); await stopServer(); process.exit(1); });
