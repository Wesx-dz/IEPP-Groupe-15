/* Tests de l'édition Cloudflare (worker/index.js) avec un faux D1 en mémoire
   (node:sqlite derrière l'interface prepare/bind/first/all/run/batch). */
import assert from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.js';

function fakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  const wrap = (sql, args=[]) => ({
    bind: (...a) => wrap(sql, a),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => {
      const r = sqlite.prepare(sql).run(...args);
      return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
    },
    _exec: () => sqlite.prepare(sql).run(...args),
  });
  return {
    prepare: (sql) => wrap(sql),
    batch: async (stmts) => { for (const s of stmts) s._exec(); return []; },
    _sqlite: sqlite,
  };
}

/* Les mots de passe initiaux en clair ne sont jamais dans le code livré :
   les fournir au test via l'environnement, ex.
   INITIAL_PASSWORDS_JSON='{"bourahla.moncif":"…",…}' npm run test:cloudflare */
const INITIAL = JSON.parse(process.env.INITIAL_PASSWORDS_JSON || '{}');
if (Object.keys(INITIAL).length !== 6) {
  console.error('INITIAL_PASSWORDS_JSON manquant : 6 mots de passe initiaux requis pour ce test.');
  process.exit(2);
}
const ADMIN_PW = 'MotDePasseProf2026!';
const PDF_DOC = { name: 'decision-conge.pdf', type: 'application/pdf',
  dataBase64: Buffer.from('%PDF-1.4\n% document de traitement IEPP Groupe 15\n%%EOF').toString('base64') };
const BAD_DOC = { name: 'document.pdf', type: 'application/pdf',
  dataBase64: Buffer.from('ceci nest pas un pdf').toString('base64') };
const BIG_DOC = { name: 'gros.pdf', type: 'application/pdf',
  dataBase64: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2*1024*1024, 65)]).toString('base64') };
let passed = 0;
const check = (name, cond) => { assert.ok(cond, name); passed++; console.log('ok -', name); };

const env = { DB: fakeD1(), ADMIN_IDENTIFIANT: 'prof', ADMIN_PASSWORD: ADMIN_PW };
const base = 'https://gestion-personnel-iepp-groupe-15.wesx-dz.workers.dev';
async function call(method, path, { body, cookie, csrf } = {}) {
  const headers = { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.7' };
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  const res = await worker.fetch(new Request(base + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  const rawText = await res.text();
  const data = (() => { try { return JSON.parse(rawText); } catch { return {}; } })();
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, data, setCookie, text: rawText, headers: res.headers,
           cookie: setCookie.split(';')[0] || cookie };
}
async function login(identifiant, password) {
  const r = await call('POST', '/api/auth/login', { body: { identifiant, password } });
  return { ...r, csrf: r.data.csrfToken };
}
async function loginAndChange(identifiant, initial, next) {
  const s = await login(identifiant, initial);
  assert.equal(s.status, 200, `login ${identifiant}`);
  assert.equal(s.data.mustChangePassword, true, `changement forcé ${identifiant}`);
  const blocked = await call('GET', '/api/bootstrap', s);
  assert.equal(blocked.status, 403, `accès bloqué avant changement ${identifiant}`);
  const ch = await call('POST', '/api/auth/change-password',
    { ...s, body: { currentPassword: initial, newPassword: next } });
  assert.equal(ch.status, 200, `changement ${identifiant}`);
  return s;
}

/* health + seed */
let r = await call('GET', '/api/health');
check('health ok + adminConfigured', r.status === 200 && r.data.ok && r.data.adminConfigured === true);
check('health platform cloudflare', r.data.platform === 'cloudflare-worker-d1');
const q = (sql) => env.DB._sqlite.prepare(sql).get();
check('7 comptes créés', q('SELECT COUNT(*) c FROM users').c === 7);
check('6 dossiers créés', q('SELECT COUNT(*) c FROM employees').c === 6);
check('1 structure IEPP Groupe 15', q("SELECT COUNT(*) c FROM structures WHERE name='IEPP — Groupe 15'").c === 1);
check('demandes pré-créées', q('SELECT COUNT(*) c FROM leave_requests').c === 3
  && q('SELECT COUNT(*) c FROM admin_requests').c === 2);
check('aucune donnée personnelle inventée',
  q("SELECT COUNT(*) c FROM employees WHERE date_naissance IS NOT NULL OR telephone<>'' OR email<>''").c === 0);
check('solde TAHI 2027 déduit (27 restants)',
  q(`SELECT b.acquired-b.used AS r FROM balances b JOIN employees e ON e.id=b.employee_id
     WHERE e.matricule='G15-001' AND b.year=2027`).r === 27);
r = await call('GET', '/api/health');
check('seed idempotent (toujours 7 comptes)', q('SELECT COUNT(*) c FROM users').c === 7);

/* mauvais mot de passe / anonyme */
r = await login('tahi.aimen', 'mauvais-mot-de-passe');
check('mauvais mot de passe rejeté', r.status === 401);
r = await call('GET', '/api/bootstrap');
check('anonyme rejeté', r.status === 401);

/* Prof : secret, cookie sécurisé, changement forcé */
const prof = await login('prof', ADMIN_PW);
check('prof login avec le secret', prof.status === 200 && prof.data.user.role === 'administrateur');
check('cookie HttpOnly Secure SameSite=Lax',
  /HttpOnly/.test(prof.setCookie) && /Secure/.test(prof.setCookie) && /SameSite=Lax/.test(prof.setCookie));
check('prof bloqué avant changement',
  (await call('GET', '/api/bootstrap', prof)).status === 403);
await call('POST', '/api/auth/change-password',
  { ...prof, body: { currentPassword: ADMIN_PW, newPassword: 'NouveauMotDePasseProf2026!' } });
r = await call('GET', '/api/users', prof);
check('prof voit les 7 comptes', r.status === 200 && r.data.users.length === 7);
check('noms exacts du roster',
  ['Prof','BOURAHLA MONCIF SALAH EDDINE','MAHSAH FAIZ ADLENE','TAHI AIMEN',
   'RABAHALLAH IMAD EDDINE','GUERNINE ACHREF','ALLALI RIAD']
   .every(n => r.data.users.some(u => u.display_name === n)));

/* chaque RH/employé : mot de passe initial unique + changement forcé */
const sessions = {};
for (const [identifiant, initial] of Object.entries(INITIAL)) {
  sessions[identifiant] = await loginAndChange(identifiant, initial, `Perso-${identifiant}-2026!`);
  passed++; console.log('ok - login + changement forcé', identifiant);
  const relogin = await login(identifiant, initial);
  check(`ancien mot de passe initial rejeté (${identifiant})`, relogin.status === 401);
}
check('mots de passe initiaux tous uniques',
  new Set(Object.values(INITIAL)).size === 6);

/* circuit congé : employé -> RH, solde déduit une fois */
const allali = sessions['allali.riad'], rh = sessions['bourahla.moncif'];
let boot = await call('GET', '/api/bootstrap', allali);
check('bootstrap employé + solde', boot.status === 200 && boot.data.myBalance.remaining >= 28);
const year = new Date().getFullYear();
const before = boot.data.myBalance;
const typeId = boot.data.leaveTypes.find(t => t.label === 'Congé annuel').id;
r = await call('POST', '/api/leave-requests', { ...allali, body: {
  typeId, startDate: `${year}-03-02`, endDate: `${year}-03-03`, motif: 'Congé annuel' } });
check('demande de congé créée en attente RH',
  r.status === 201 && r.data.request.status === 'en_attente_rh');
const leaveId = r.data.request.id, days = r.data.request.working_days;
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...allali, body: { decision: 'approve' } });
check('employé ne peut pas valider (403)', r.status === 403);
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...rh, body: { decision: 'approve' } });
check('Traiter sans document rejeté (RH)', r.status === 400);
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...rh, body: { decision: 'approve', document: BAD_DOC } });
check('document au mauvais format rejeté (magic bytes)', r.status === 400);
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...rh, body: { decision: 'approve', document: BIG_DOC } });
check('document trop volumineux rejeté (> 2 Mo)', r.status === 400);
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...rh, body: { decision: 'approve', document: PDF_DOC } });
check('Traiter avec document : validation RH + document joint',
  r.status === 200 && r.data.request.status === 'validee'
  && r.data.request.treated_document_name === 'decision-conge.pdf'
  && !('treated_document_data' in r.data.request));
r = await call('GET', `/api/leave-requests/${leaveId}/document`, allali);
check('employé concerné télécharge le document remis',
  r.status === 200 && r.text.startsWith('%PDF-')
  && /attachment/.test(r.headers.get('content-disposition') || ''));
r = await call('GET', `/api/leave-requests/${leaveId}/document`, sessions['tahi.aimen']);
check('autre employé : téléchargement interdit (403)', r.status === 403);
r = await call('GET', `/api/leave-requests/${leaveId}/document`, prof);
check('administrateur peut télécharger le document', r.status === 200);
boot = await call('GET', '/api/bootstrap', allali);
check('solde déduit exactement une fois',
  boot.data.myBalance.used === before.used + days
  && boot.data.myBalance.remaining === before.remaining - days);
r = await call('POST', `/api/leave-requests/${leaveId}/decision`,
  { ...sessions['mahsah.faiz'], body: { decision: 'approve', document: PDF_DOC } });
check('double décision rejetée (409)', r.status === 409);
boot = await call('GET', '/api/bootstrap', allali);
check('solde inchangé après double décision',
  boot.data.myBalance.remaining === before.remaining - days);

/* refus avec motif obligatoire + pas d'auto-validation RH */
const guernine = sessions['guernine.achref'];
r = await call('GET', '/api/leave-requests?status=en_attente_rh', rh);
const pendingSeed = r.data.requests.find(x => x.reference === 'CG-2027-0002');
check('demande pré-créée en attente RH visible', !!pendingSeed);
r = await call('POST', `/api/leave-requests/${pendingSeed.id}/decision`,
  { ...rh, body: { decision: 'refuse' } });
check('refus sans motif rejeté', r.status === 400);
r = await call('POST', `/api/leave-requests/${pendingSeed.id}/decision`,
  { ...rh, body: { decision: 'refuse', motif: 'Nécessités de service.' } });
check('refus avec motif accepté', r.status === 200 && r.data.request.status === 'refusee');

/* demande administrative traitée par RH */
r = await call('POST', '/api/admin-requests', { ...guernine, body: {
  documentTypeId: (await call('GET', '/api/bootstrap', guernine)).data.documentTypes[0].id,
  motif: 'Attestation' } });
check('demande administrative créée', r.status === 201 && r.data.request.status === 'en_attente');
const docId = r.data.request.id;
r = await call('POST', `/api/admin-requests/${docId}/process`,
  { ...sessions['mahsah.faiz'], body: { status: 'traitee' } });
check('demande administrative : Traiter sans document rejeté', r.status === 400);
r = await call('POST', `/api/admin-requests/${docId}/process`,
  { ...sessions['mahsah.faiz'], body: { status: 'traitee', document: PDF_DOC } });
check('demande administrative traitée par RH avec document',
  r.status === 200 && r.data.request.status === 'traitee'
  && r.data.request.treated_document_name === 'decision-conge.pdf');
r = await call('GET', `/api/admin-requests/${docId}/document`, guernine);
check('employé télécharge le document administratif', r.status === 200 && r.text.startsWith('%PDF-'));
r = await call('GET', `/api/admin-requests/${docId}/document`, allali);
check('autre employé : document administratif interdit (403)', r.status === 403);

/* CSRF + logout */
r = await call('POST', '/api/admin-requests', { cookie: guernine.cookie, body: { documentTypeId: 1 } });
check('POST sans CSRF rejeté', r.status === 403);
r = await call('POST', '/api/auth/logout', { ...guernine, body: {} });
check('logout', r.status === 200);
r = await call('GET', '/api/bootstrap', guernine);
check('session invalidée après logout', r.status === 401);

/* sans secret ADMIN_PASSWORD : rien n'est créé, health le signale */
const env2 = { DB: fakeD1(), ADMIN_IDENTIFIANT: 'prof' };
const res2 = await worker.fetch(new Request(base + '/api/health'), env2);
const health2 = await res2.json();
check('sans secret : adminConfigured false, aucun compte',
  health2.adminConfigured === false
  && env2.DB._sqlite.prepare('SELECT COUNT(*) c FROM users').get().c === 0);

/* CSS : règle [hidden] prioritaire + aucun texte interdit */
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');
const homeHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
check('règle [hidden] prioritaire (pas de pages empilées)',
  /\[hidden\]\{display:none!important\}/.test(css));
check('aucune mention interdite dans les fichiers livrés',
  ![css, homeHtml, appJs].some(t => /Alg.rie Poste/.test(t)));
check('bouton Traiter + upload document dans le front',
  appJs.includes('Traiter') && appJs.includes('upload-input'));

/* migration sur D1 existante (ancien schéma, données conservées) */
const env3 = { DB: fakeD1(), ADMIN_IDENTIFIANT: 'prof', ADMIN_PASSWORD: ADMIN_PW };
env3.DB._sqlite.exec(`CREATE TABLE structures(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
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
await worker.fetch(new Request(base + '/api/health'), env3);
const leaveCols = env3.DB._sqlite.prepare('PRAGMA table_info(leave_requests)').all().map(c => c.name);
const adminCols = env3.DB._sqlite.prepare('PRAGMA table_info(admin_requests)').all().map(c => c.name);
check('migration D1 : colonnes document ajoutées aux deux tables',
  ['treated_document_name','treated_document_type','treated_document_size','treated_document_data']
    .every(c => leaveCols.includes(c) && adminCols.includes(c)));
check('migration D1 : données existantes conservées',
  env3.DB._sqlite.prepare('SELECT name FROM structures').get().name === 'Structure existante');

console.log(`\n${passed} checks passed (cloudflare worker + D1 mock).`);
