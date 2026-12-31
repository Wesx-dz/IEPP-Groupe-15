/*
 * Gestion du Personnel — IEPP Groupe 15
 * Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.
 * Version de production — édition Cloudflare gratuite : Worker + assets statiques + D1.
 * Même API REST que server/server.js (le frontend index.html + css/ + js/ est inchangé).
 *
 * Secrets : ADMIN_PASSWORD (12 caractères minimum) doit être défini comme
 * secret Cloudflare par Wassin — jamais dans le code ni dans GitHub.
 * ADMIN_IDENTIFIANT est une variable (défaut : prof).
 * Les mots de passe initiaux RH/employés ci-dessous ne figurent que sous forme
 * d'empreintes PBKDF2 ; les mots de passe en clair sont remis en main propre à
 * chaque personne par Wassin et changés obligatoirement à la première connexion.
 */
const SESSION_DAYS = 7;
const ROLES = ['employe', 'responsable', 'rh', 'administrateur'];
const NOTICE = 'Version de production — Gestion du Personnel, IEPP Groupe 15.';

const SCHEMA = [
`CREATE TABLE IF NOT EXISTS structures(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS employees(
  id INTEGER PRIMARY KEY AUTOINCREMENT, matricule TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL, prenom TEXT NOT NULL, date_naissance TEXT,
  telephone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  poste TEXT NOT NULL DEFAULT '', grade TEXT NOT NULL DEFAULT '',
  date_recrutement TEXT, structure_id INTEGER NOT NULL REFERENCES structures(id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS assignments(
  id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id),
  structure_id INTEGER NOT NULL REFERENCES structures(id), poste TEXT NOT NULL DEFAULT '',
  date_debut TEXT NOT NULL, date_fin TEXT)`,
`CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('employe','responsable','rh','administrateur')),
  employee_id INTEGER UNIQUE REFERENCES employees(id),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS leave_types(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE,
  deducts_balance INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1)`,
`CREATE TABLE IF NOT EXISTS document_types(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1)`,
`CREATE TABLE IF NOT EXISTS balances(
  employee_id INTEGER NOT NULL REFERENCES employees(id), year INTEGER NOT NULL,
  acquired REAL NOT NULL DEFAULT 0 CHECK(acquired>=0),
  used REAL NOT NULL DEFAULT 0 CHECK(used>=0),
  PRIMARY KEY(employee_id, year))`,
`CREATE TABLE IF NOT EXISTS leave_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  type_id INTEGER NOT NULL REFERENCES leave_types(id),
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days REAL NOT NULL,
  motif TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN
    ('en_attente_responsable','en_attente_rh','validee','refusee','annulee')),
  refusal_motif TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  treated_document_name TEXT, treated_document_type TEXT,
  treated_document_size INTEGER, treated_document_data TEXT,
  treated_document_uploaded_at TEXT)`,
`CREATE TABLE IF NOT EXISTS admin_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  document_type_id INTEGER NOT NULL REFERENCES document_types(id),
  motif TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('en_attente','en_cours','traitee','refusee','annulee')),
  refusal_motif TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  treated_document_name TEXT, treated_document_type TEXT,
  treated_document_size INTEGER, treated_document_data TEXT,
  treated_document_uploaded_at TEXT)`,
`CREATE TABLE IF NOT EXISTS notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL, entity_type TEXT, entity_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id INTEGER REFERENCES users(id),
  actor_label TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL,
  entity_id INTEGER, details TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
`CREATE INDEX IF NOT EXISTS idx_employees_structure ON employees(structure_id)`,
`CREATE INDEX IF NOT EXISTS idx_leave_employee ON leave_requests(employee_id,status)`,
`CREATE INDEX IF NOT EXISTS idx_admin_employee ON admin_requests(employee_id,status)`,
`CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id,is_read)`,
];

/* Effectif initial IEPP Groupe 15 — créé une seule fois sur base vide.
   Aucune donnée personnelle inventée (naissance/téléphone/e-mail vides). */
const INITIAL_ROSTER = [
  { displayName:'Prof', identifiant:'prof', role:'administrateur', dossier:null, initialHash:null },
  { displayName:'BOURAHLA MONCIF SALAH EDDINE', identifiant:'bourahla.moncif', role:'rh',
    initialHash:'pbkdf2$100000$f7d0cde2d2274ad986d938db766d8ee4$0466366899cd43a5cf5a5eec3b114df3779805686d56ccf93cda61ad6eb4cb41',
    dossier:{ matricule:'G15-005', nom:'BOURAHLA', prenom:'MONCIF SALAH EDDINE', poste:'Service RH' } },
  { displayName:'MAHSAH FAIZ ADLENE', identifiant:'mahsah.faiz', role:'rh',
    initialHash:'pbkdf2$100000$a6b8fba5926e6faccb1616dd55c3b2b7$57106c4460aaaa64447f937013569f0618cfb4fc171811278647b19496a741d6',
    dossier:{ matricule:'G15-006', nom:'MAHSAH', prenom:'FAIZ ADLENE', poste:'Service RH' } },
  { displayName:'TAHI AIMEN', identifiant:'tahi.aimen', role:'employe',
    initialHash:'pbkdf2$100000$085f9e36610b6688577e4d4f4fb3ac52$559d75e737027019276fa678e05aa9871d5c53163c4c749b893c9b5294fd4d92',
    dossier:{ matricule:'G15-001', nom:'TAHI', prenom:'AIMEN', poste:'Employé' } },
  { displayName:'RABAHALLAH IMAD EDDINE', identifiant:'rabahallah.imad', role:'employe',
    initialHash:'pbkdf2$100000$80f29a72532b83294967b7fbc4128a1d$e223e316839df35f5f8e1c45220bb6d14db7d2bca39517349deef44903861501',
    dossier:{ matricule:'G15-002', nom:'RABAHALLAH', prenom:'IMAD EDDINE', poste:'Employé' } },
  { displayName:'GUERNINE ACHREF', identifiant:'guernine.achref', role:'employe',
    initialHash:'pbkdf2$100000$f4857428d0bec6036d807652c508b423$ab7d677ec2028d997404f9077e965124b02ff331a43412c4597b5dadda12ad1d',
    dossier:{ matricule:'G15-003', nom:'GUERNINE', prenom:'ACHREF', poste:'Employé' } },
  { displayName:'ALLALI RIAD', identifiant:'allali.riad', role:'employe',
    initialHash:'pbkdf2$100000$3e3e592b45ab77621a0b98380ed85414$650727d81c85095ccbc0aa01dce626ee2b9f584a4f328764c75c71687df6d8e1',
    dossier:{ matricule:'G15-004', nom:'ALLALI', prenom:'RIAD', poste:'Employé' } },
];

/* ---------- petits utilitaires ---------- */
class HttpError extends Error { constructor(status, message){ super(message); this.status=status; } }
const bad = (m) => { throw new HttpError(400, m); };
const forbidden = (m='Accès refusé pour votre rôle.') => { throw new HttpError(403, m); };
const notFound = (m='Élément introuvable.') => { throw new HttpError(404, m); };
const conflict = (m) => { throw new HttpError(409, m); };
const now = () => new Date().toISOString();
const clean = (v, max=500) => typeof v === 'string' ? v.trim().slice(0, max) : '';
function requireFields(obj, fields) { for (const f of fields) if (!clean(String(obj[f] ?? ''))) bad(`Le champ « ${f} » est obligatoire.`); }
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s||'') && !Number.isNaN(Date.parse(s+'T00:00:00Z'));
/* Jours ouvrables : week-end vendredi/samedi (à confirmer avec l'IEPP). */
function workingDays(start, end) {
  let d = new Date(start+'T00:00:00Z'); const last = new Date(end+'T00:00:00Z'); let n=0;
  while (d <= last) { const day=d.getUTCDay(); if (day!==5 && day!==6) n++; d.setUTCDate(d.getUTCDate()+1); }
  return n;
}
/* Document remis par le service RH lors du traitement (PDF/JPG/PNG, 2 Mo max),
   reçu en base64 ; type vérifié par les octets d'en-tête (magic bytes). */
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
function base64ToBytes(b64) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function bytesToBase64(bytes) {
  let bin = ''; const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}
function validateDocument(doc, required) {
  if (!doc || !doc.dataBase64) {
    if (required) bad('Joignez le document remis à l’employé (PDF, JPG ou PNG, 2 Mo maximum) avant de cliquer sur Traiter.');
    return null;
  }
  const dataBase64 = String(doc.dataBase64).replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64) || dataBase64.length % 4 === 1)
    bad('Document illisible : réessayez avec un fichier PDF, JPG ou PNG.');
  let buf; try { buf = base64ToBytes(dataBase64); }
  catch { bad('Document illisible : réessayez avec un fichier PDF, JPG ou PNG.'); }
  if (!buf.length) bad('Document vide.');
  if (buf.length > MAX_DOCUMENT_BYTES) bad('Document trop volumineux : 2 Mo maximum.');
  let type = null;
  if (buf[0]===0x25 && buf[1]===0x50 && buf[2]===0x44 && buf[3]===0x46 && buf[4]===0x2D) type = 'application/pdf';
  else if (buf[0]===0xFF && buf[1]===0xD8 && buf[2]===0xFF) type = 'image/jpeg';
  else if (buf[0]===0x89 && buf[1]===0x50 && buf[2]===0x4E && buf[3]===0x47) type = 'image/png';
  if (!type) bad('Format non accepté : joignez un document PDF, JPG ou PNG.');
  if (doc.type && doc.type !== type && !(type==='image/jpeg' && doc.type==='image/jpg'))
    bad('Le contenu du fichier ne correspond pas à son format déclaré (PDF, JPG ou PNG uniquement).');
  let name = clean(String(doc.name || 'document'), 150).split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim() || 'document';
  const ext = type==='application/pdf' ? '.pdf' : type==='image/jpeg' ? '.jpg' : '.png';
  if (!name.toLowerCase().endsWith(ext) && !(ext==='.jpg' && name.toLowerCase().endsWith('.jpeg'))) name += ext;
  return { name, type, size: buf.length, dataBase64: bytesToBase64(buf) };
}
function documentResponse(row) {
  const headers = securityHeaders(new Headers({
    'Content-Type': row.treated_document_type || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.treated_document_name || 'document')}`,
  }));
  return new Response(base64ToBytes(row.treated_document_data), { status: 200, headers });
}
const canDownloadDocument = (session, employeeId) =>
  ['administrateur','rh'].includes(session.role) || session.employee_id === employeeId;
const hex = (buf) => [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
const unhex = (s) => new Uint8Array((s.match(/.{2}/g)||[]).map(h=>parseInt(h,16)));
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
async function sha256Hex(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }
async function pbkdf2(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name:'PBKDF2', hash:'SHA-256', salt:saltBytes, iterations }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$100000$${hex(salt.buffer)}$${hex((await pbkdf2(password, salt, 100000)).buffer)}`;
}
async function verifyPassword(password, stored) {
  const parts = String(stored||'').split('$');
  if (parts.length!==4 || parts[0]!=='pbkdf2') return false;
  const hash = await pbkdf2(password, unhex(parts[2]), Number(parts[1])||100000);
  const expected = unhex(parts[3]);
  if (hash.length!==expected.length) return false;
  let diff=0; for (let i=0;i<hash.length;i++) diff |= hash[i]^expected[i];
  return diff===0;
}
function securityHeaders(headers) {
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('X-Frame-Options','DENY');
  headers.set('Referrer-Policy','no-referrer');
  headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  return headers;
}
function json(status, obj, extra={}) {
  const headers = securityHeaders(new Headers({'Content-Type':'application/json; charset=utf-8', ...extra}));
  return new Response(JSON.stringify(obj), { status, headers });
}

/* ---------- couche D1 ---------- */
function makeDb(env) {
  const DB = env.DB;
  const first = (sql, ...args) => DB.prepare(sql).bind(...args).first();
  const all = async (sql, ...args) => (await DB.prepare(sql).bind(...args).all()).results || [];
  const run = (sql, ...args) => DB.prepare(sql).bind(...args).run();
  return { DB, first, all, run,
    lastId: (r) => Number(r?.meta?.last_row_id),
    changes: (r) => Number(r?.meta?.changes ?? 0) };
}
async function setting(db, key, fallback) {
  const r = await db.first('SELECT value FROM settings WHERE key=?', key);
  return r ? r.value : fallback;
}
const setSetting = (db, key, value) => db.run(
  'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));

let schemaFor = null; // par isolate ; l'init reste idempotente en base
async function ensureInitialized(db, env) {
  if (schemaFor !== db.DB) {
    await db.DB.batch(SCHEMA.map(sql => db.DB.prepare(sql)));
    /* Migration document de traitement sur base D1 existante : ajout de
       colonnes uniquement (IF NOT EXISTS via PRAGMA), aucune donnée effacée. */
    for (const table of ['leave_requests', 'admin_requests']) {
      const cols = (await db.all(`PRAGMA table_info(${table})`)).map(c => c.name);
      for (const [col, type] of [['treated_document_name','TEXT'],['treated_document_type','TEXT'],
          ['treated_document_size','INTEGER'],['treated_document_data','TEXT'],
          ['treated_document_uploaded_at','TEXT']])
        if (!cols.includes(col)) await db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
    if (!await db.first("SELECT value FROM settings WHERE key='annual_leave_days'"))
      await setSetting(db, 'annual_leave_days', '30');
    for (const [label, ded] of [['Congé annuel',1],['Congé exceptionnel',1],['Congé maladie',0],['Congé sans solde',0],['Autorisation d’absence',1]])
      await db.run('INSERT OR IGNORE INTO leave_types(label,deducts_balance) VALUES(?,?)', label, ded);
    for (const label of ['Attestation de travail','Relevé des émoluments','Attestation de salaire','Certificat administratif','Autre document'])
      await db.run('INSERT OR IGNORE INTO document_types(label) VALUES(?)', label);
    schemaFor = db.DB;
  }
  /* Réessayé tant que l'effectif n'est pas créé (ex. secret ADMIN_PASSWORD
     ajouté après un premier déploiement). */
  await seedInitialRoster(db, env);
}

async function seedInitialRoster(db, env) {
  if (await db.first("SELECT value FROM settings WHERE key='initial_roster_seeded'")) return;
  const counts = await db.first(`SELECT (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM employees) AS employees,
    (SELECT COUNT(*) FROM structures) AS structures`);
  if (counts.users || counts.employees || counts.structures) return;
  /* Prof : mot de passe uniquement depuis le secret Cloudflare ADMIN_PASSWORD.
     Sans secret valide, on ne crée rien : définir le secret puis recharger. */
  const adminPassword = String(env.ADMIN_PASSWORD || '');
  if (adminPassword.length < 12) return;
  let adminIdentifiant = clean(String(env.ADMIN_IDENTIFIANT || 'prof'), 200).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._@-]*$/.test(adminIdentifiant)) adminIdentifiant = 'prof';

  const createdAt = now(), today = createdAt.slice(0, 10);
  const structureId = db.lastId(await db.run(
    'INSERT INTO structures(name,description,created_at) VALUES(?,?,?)',
    'IEPP — Groupe 15', 'Groupe 15', createdAt));
  const userIds = {}, employeeIds = {};
  for (const person of INITIAL_ROSTER) {
    let employeeId = null;
    if (person.dossier) {
      const d = person.dossier;
      employeeId = db.lastId(await db.run(
        `INSERT INTO employees(matricule,nom,prenom,date_naissance,telephone,email,poste,grade,date_recrutement,structure_id,created_at,updated_at)
         VALUES(?,?,?,NULL,'','',?,'',NULL,?,?,?)`,
        d.matricule, d.nom, d.prenom, d.poste, structureId, createdAt, createdAt));
      await db.run('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)',
        employeeId, structureId, d.poste, today);
      employeeIds[person.identifiant] = employeeId;
      for (const year of new Set([2027, new Date().getFullYear()]))
        await db.run('INSERT INTO balances(employee_id,year,acquired,used) VALUES(?,?,?,0)',
          employeeId, year, Number(await setting(db, 'annual_leave_days', '30')));
    }
    const isAdmin = person.role === 'administrateur';
    const identifiant = isAdmin ? adminIdentifiant : person.identifiant;
    const hash = isAdmin ? await hashPassword(adminPassword) : person.initialHash;
    userIds[person.identifiant] = db.lastId(await db.run(
      `INSERT INTO users(email,display_name,password_hash,role,employee_id,must_change_password,created_at)
       VALUES(?,?,?,?,?,1,?)`, identifiant, person.displayName, hash, person.role, employeeId, createdAt));
  }

  /* Demandes pré-créées (janvier 2027), cohérentes avec les soldes. */
  const leaveTypeId = (await db.first("SELECT id FROM leave_types WHERE label='Congé annuel'")).id;
  const docTypeId = async (label) => (await db.first('SELECT id FROM document_types WHERE label=?', label)).id;
  const seedAudit = async (identifiant, action, entityType, entityId, details, at) => {
    const actor = INITIAL_ROSTER.find(p => p.identifiant === identifiant);
    await db.run('INSERT INTO audit_log(actor_user_id,actor_label,action,entity_type,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)',
      userIds[identifiant], `${actor.displayName} (${actor.role})`, action, entityType, entityId, details, at);
  };
  const seedNotify = (identifiant, message, entityType, entityId, at) =>
    db.run('INSERT INTO notifications(user_id,message,entity_type,entity_id,created_at) VALUES(?,?,?,?,?)',
      userIds[identifiant], message, entityType, entityId, at);
  const seedLeave = async ({ reference, identifiant, start, end, motif, status, refusalMotif=null, created, updated }) => {
    const days = workingDays(start, end);
    const id = db.lastId(await db.run(
      `INSERT INTO leave_requests(reference,employee_id,type_id,start_date,end_date,working_days,motif,status,refusal_motif,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      reference, employeeIds[identifiant], leaveTypeId, start, end, days, motif, status, refusalMotif, created, updated));
    return { id, days };
  };
  const seedDoc = async ({ reference, identifiant, label, motif, status, created, updated }) =>
    db.lastId(await db.run(
      `INSERT INTO admin_requests(reference,employee_id,document_type_id,motif,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?)`, reference, employeeIds[identifiant], await docTypeId(label), motif, status, created, updated));

  const validated = await seedLeave({ reference:'CG-2027-0001', identifiant:'tahi.aimen',
    start:'2027-01-04', end:'2027-01-06', motif:'Congé annuel', status:'validee',
    created:'2026-12-20T09:00:00.000Z', updated:'2026-12-21T10:00:00.000Z' });
  await db.run('UPDATE balances SET used=used+? WHERE employee_id=? AND year=2027', validated.days, employeeIds['tahi.aimen']);
  await seedAudit('tahi.aimen','depot_demande_conge','demande_conge',validated.id,`CG-2027-0001 — ${validated.days} jour(s)`,'2026-12-20T09:00:00.000Z');
  await seedAudit('bourahla.moncif','validation_conge','demande_conge',validated.id,'CG-2027-0001 → validee','2026-12-21T10:00:00.000Z');
  await seedNotify('tahi.aimen','Votre demande de congé CG-2027-0001 : validée.','demande_conge',validated.id,'2026-12-21T10:00:00.000Z');

  const pending = await seedLeave({ reference:'CG-2027-0002', identifiant:'guernine.achref',
    start:'2027-01-18', end:'2027-01-20', motif:'Congé annuel', status:'en_attente_rh',
    created:'2026-12-28T09:00:00.000Z', updated:'2026-12-28T09:00:00.000Z' });
  await seedAudit('guernine.achref','depot_demande_conge','demande_conge',pending.id,`CG-2027-0002 — ${pending.days} jour(s)`,'2026-12-28T09:00:00.000Z');
  for (const rh of ['bourahla.moncif','mahsah.faiz'])
    await seedNotify(rh,'Demande de congé CG-2027-0002 en attente de validation du service RH (GUERNINE ACHREF).','demande_conge',pending.id,'2026-12-28T09:00:00.000Z');

  const refused = await seedLeave({ reference:'CG-2027-0003', identifiant:'allali.riad',
    start:'2027-01-11', end:'2027-01-12', motif:'Congé annuel', status:'refusee',
    refusalMotif:'Nécessités de service sur la période demandée.',
    created:'2026-12-22T09:00:00.000Z', updated:'2026-12-23T11:00:00.000Z' });
  await seedAudit('allali.riad','depot_demande_conge','demande_conge',refused.id,`CG-2027-0003 — ${refused.days} jour(s)`,'2026-12-22T09:00:00.000Z');
  await seedAudit('mahsah.faiz','refus_conge','demande_conge',refused.id,'CG-2027-0003 → refusee — Nécessités de service sur la période demandée.','2026-12-23T11:00:00.000Z');
  await seedNotify('allali.riad','Votre demande de congé CG-2027-0003 : refusée.','demande_conge',refused.id,'2026-12-23T11:00:00.000Z');

  const docInProgress = await seedDoc({ reference:'DA-2027-0001', identifiant:'rabahallah.imad',
    label:'Attestation de travail', motif:'Demande d’attestation de travail', status:'en_cours',
    created:'2026-12-27T09:00:00.000Z', updated:'2026-12-28T10:00:00.000Z' });
  await seedAudit('rabahallah.imad','depot_demande_administrative','demande_administrative',docInProgress,'DA-2027-0001 — Attestation de travail','2026-12-27T09:00:00.000Z');
  await seedAudit('bourahla.moncif','traitement_demande_administrative','demande_administrative',docInProgress,'DA-2027-0001 → en_cours','2026-12-28T10:00:00.000Z');
  for (const rh of ['bourahla.moncif','mahsah.faiz'])
    await seedNotify(rh,'Demande administrative DA-2027-0001 (Attestation de travail) en cours de traitement (RABAHALLAH IMAD EDDINE).','demande_administrative',docInProgress,'2026-12-28T10:00:00.000Z');
  await seedNotify('rabahallah.imad','Votre demande DA-2027-0001 (Attestation de travail) : en_cours.','demande_administrative',docInProgress,'2026-12-28T10:00:00.000Z');

  const docDone = await seedDoc({ reference:'DA-2027-0002', identifiant:'allali.riad',
    label:'Relevé des émoluments', motif:'Demande de relevé des émoluments', status:'traitee',
    created:'2026-12-24T09:00:00.000Z', updated:'2026-12-26T10:00:00.000Z' });
  await seedAudit('allali.riad','depot_demande_administrative','demande_administrative',docDone,'DA-2027-0002 — Relevé des émoluments','2026-12-24T09:00:00.000Z');
  await seedAudit('mahsah.faiz','traitement_demande_administrative','demande_administrative',docDone,'DA-2027-0002 → traitee','2026-12-26T10:00:00.000Z');
  await seedNotify('allali.riad','Votre demande DA-2027-0002 (Relevé des émoluments) : traitee.','demande_administrative',docDone,'2026-12-26T10:00:00.000Z');

  await seedAudit('prof','creation','structure',structureId,'IEPP — Groupe 15',createdAt);
  await setSetting(db, 'initial_roster_seeded', '1');
}

/* ---------- helpers métier (miroir de server/server.js) ---------- */
async function audit(db, actor, action, entityType, entityId, details='') {
  await db.run('INSERT INTO audit_log(actor_user_id,actor_label,action,entity_type,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)',
    actor?.id ?? null, actor ? `${actor.display_name} (${actor.role})` : 'Système',
    action, entityType, entityId ?? null, details, now());
}
async function notifyUser(db, userId, message, entityType, entityId) {
  if (!userId) return;
  await db.run('INSERT INTO notifications(user_id,message,entity_type,entity_id,created_at) VALUES(?,?,?,?,?)',
    userId, message, entityType||null, entityId||null, now());
}
async function notifyRole(db, role, message, entityType, entityId, structureId=null) {
  let rows;
  if (structureId && role==='responsable')
    rows = await db.all(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id
      WHERE u.role=? AND u.active=1 AND e.structure_id=?`, role, structureId);
  else rows = await db.all('SELECT id FROM users WHERE role=? AND active=1', role);
  for (const r of rows) await notifyUser(db, r.id, message, entityType, entityId);
}
const userForEmployee = async (db, employeeId) =>
  (await db.first('SELECT id FROM users WHERE employee_id=? AND active=1', employeeId))?.id;
async function reference(db, prefix) {
  const table = prefix === 'CG' ? 'leave_requests' : 'admin_requests';
  const year = new Date().getFullYear();
  let n = (await db.first(`SELECT COUNT(*) AS c FROM ${table} WHERE reference LIKE ?`, `${prefix}-${year}-%`)).c + 1;
  let ref = `${prefix}-${year}-${String(n).padStart(4,'0')}`;
  while (await db.first(`SELECT id FROM ${table} WHERE reference=?`, ref))
    ref = `${prefix}-${year}-${String(++n).padStart(4,'0')}`;
  return ref;
}
const employeeRow = (db, id) => db.first(
  `SELECT e.*, s.name AS structure_name FROM employees e
   JOIN structures s ON s.id=e.structure_id WHERE e.id=?`, id);
async function balanceOf(db, employeeId, year) {
  let b = await db.first('SELECT * FROM balances WHERE employee_id=? AND year=?', employeeId, year);
  if (!b) {
    await db.run('INSERT INTO balances(employee_id,year,acquired,used) VALUES(?,?,?,0)',
      employeeId, year, Number(await setting(db,'annual_leave_days','30')));
    b = await db.first('SELECT * FROM balances WHERE employee_id=? AND year=?', employeeId, year);
  }
  const pending = (await db.first(`SELECT COALESCE(SUM(lr.working_days),0) AS d FROM leave_requests lr
    JOIN leave_types lt ON lt.id=lr.type_id
    WHERE lr.employee_id=? AND lt.deducts_balance=1
      AND lr.status IN ('en_attente_responsable','en_attente_rh')
      AND substr(lr.start_date,1,4)=?`, employeeId, String(year))).d;
  return { year, acquired:b.acquired, used:b.used, pending,
           remaining:b.acquired-b.used, available:b.acquired-b.used-pending };
}
const publicUser = (u) => u ? { id:u.id, identifiant:u.email, email:u.email,
  displayName:u.display_name, role:u.role, employeeId:u.employee_id,
  mustChangePassword: !!u.must_change_password } : null;

/* Limitation des tentatives de connexion (best effort, par isolate). */
const loginAttempts = new Map();
function rateLimited(ip) {
  const t = Date.now();
  const arr = (loginAttempts.get(ip)||[]).filter(x => t-x < 15*60*1000);
  loginAttempts.set(ip, arr); return arr.length >= 10;
}
function recordLoginFail(ip) {
  const a = loginAttempts.get(ip)||[]; a.push(Date.now()); loginAttempts.set(ip, a);
}
function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie')||'').split(';')) {
    const i = part.indexOf('=');
    if (i>0) out[part.slice(0,i).trim()] = decodeURIComponent(part.slice(i+1).trim());
  }
  return out;
}
async function currentSession(db, request) {
  const token = parseCookies(request).gpd_session; if (!token) return null;
  const s = await db.first(`SELECT s.csrf_token, s.expires_at, u.* FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.active=1`, await sha256Hex(token));
  if (!s || new Date(s.expires_at) < new Date()) return null;
  return s;
}
const requireRole = (session, roles) => { if (!roles.includes(session.role)) forbidden(); };
const myEmployee = (db, session) => session.employee_id ? employeeRow(db, session.employee_id) : Promise.resolve(null);
async function canSeeEmployee(db, session, emp) {
  if (!emp) return false;
  if (['administrateur','rh'].includes(session.role)) return true;
  if (session.role==='employe') return session.employee_id===emp.id;
  if (session.role==='responsable') { const me = await myEmployee(db, session); return !!me && me.structure_id===emp.structure_id; }
  return false;
}
const isUniqueError = (e) => String(e?.message||e).includes('UNIQUE');

/* ---------- API REST (mêmes routes que server/server.js) ---------- */
async function api(request, env, url) {
  const db = makeDb(env);
  await ensureInitialized(db, env);
  const p = url.pathname, m = request.method;
  const seg = p.split('/').filter(Boolean);

  if (p==='/api/health' && m==='GET') {
    const admin = !!await db.first("SELECT id FROM users WHERE role='administrateur' AND active=1");
    return json(200, { ok:true, service:'gestion-personnel-iepp-groupe-15', platform:'cloudflare-worker-d1',
      mode:'production', notice:NOTICE, adminConfigured:admin, time:now() });
  }
  if (p==='/api/auth/login' && m==='POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    if (rateLimited(ip)) throw new HttpError(429,'Trop de tentatives. Réessayez dans 15 minutes.');
    const b = await request.json().catch(()=>({}));
    const identifiant = clean(b.identifiant || b.email, 200).toLowerCase();
    const password = String(b.password||'');
    const u = await db.first('SELECT * FROM users WHERE email=? AND active=1', identifiant);
    if (!u || !await verifyPassword(password, u.password_hash)) {
      recordLoginFail(ip); throw new HttpError(401,'Identifiant ou mot de passe incorrect.');
    }
    const token = randomHex(32), csrf = randomHex(24);
    const expires = new Date(Date.now()+SESSION_DAYS*864e5).toISOString();
    await db.run('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)',
      await sha256Hex(token), u.id, csrf, expires, now());
    await audit(db, u, 'connexion', 'session', u.id);
    return json(200, { user:publicUser(u), csrfToken:csrf, mustChangePassword:!!u.must_change_password },
      { 'Set-Cookie':`gpd_session=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS*86400}` });
  }

  const session = await currentSession(db, request);
  if (!session) throw new HttpError(401,'Connexion requise.');
  if (m!=='GET' && request.headers.get('x-csrf-token') !== session.csrf_token)
    throw new HttpError(403,'Jeton CSRF invalide, rechargez la page.');
  if (m!=='GET' && Number(request.headers.get('content-length')||0) > 4*1024*1024)
    bad('Requête trop volumineuse (document : 2 Mo maximum).');
  const body = m==='GET' ? {} : await request.json().catch(()=>({}));

  if (session.must_change_password
      && !((p==='/api/auth/change-password'&&m==='POST')
        || (p==='/api/auth/logout'&&m==='POST')
        || (p==='/api/auth/me'&&m==='GET')))
    throw new HttpError(403,'Vous devez changer votre mot de passe initial avant de continuer.');
  if (p==='/api/auth/me' && m==='GET')
    return json(200, { user:publicUser(session), csrfToken:session.csrf_token,
      mustChangePassword:!!session.must_change_password });
  if (p==='/api/auth/logout' && m==='POST') {
    const token = parseCookies(request).gpd_session;
    if (token) await db.run('DELETE FROM sessions WHERE token_hash=?', await sha256Hex(token));
    await audit(db, session, 'deconnexion', 'session', session.id);
    return json(200, { ok:true },
      { 'Set-Cookie':'gpd_session=; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=0' });
  }
  if (p==='/api/auth/change-password' && m==='POST') {
    const current = String(body.currentPassword||''), next = String(body.newPassword||'');
    if (next.length<12) bad('Le nouveau mot de passe doit contenir au moins 12 caractères.');
    if (next===current) bad('Le nouveau mot de passe doit être différent du mot de passe initial.');
    const u = await db.first('SELECT * FROM users WHERE id=?', session.id);
    if (!await verifyPassword(current, u.password_hash)) throw new HttpError(401,'Mot de passe actuel incorrect.');
    await db.run('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?',
      await hashPassword(next), session.id);
    await db.run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?',
      session.id, await sha256Hex(parseCookies(request).gpd_session||''));
    await audit(db, session, 'changement_mot_de_passe', 'utilisateur', session.id);
    return json(200, { ok:true });
  }
  if (p==='/api/bootstrap' && m==='GET') {
    const me = await myEmployee(db, session);
    const year = new Date().getFullYear();
    let stats = {};
    if (session.role==='administrateur' || session.role==='rh') {
      stats = { employees:(await db.first('SELECT COUNT(*) c FROM employees WHERE active=1')).c,
        structures:(await db.first('SELECT COUNT(*) c FROM structures WHERE active=1')).c,
        leavePendingRh:(await db.first("SELECT COUNT(*) c FROM leave_requests WHERE status='en_attente_rh'")).c,
        adminPending:(await db.first("SELECT COUNT(*) c FROM admin_requests WHERE status IN ('en_attente','en_cours')")).c };
    } else if (session.role==='responsable' && me) {
      stats = { team:(await db.first('SELECT COUNT(*) c FROM employees WHERE active=1 AND structure_id=?', me.structure_id)).c,
        leavePendingManager:(await db.first(`SELECT COUNT(*) c FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id
          LEFT JOIN users ru ON ru.employee_id=e.id
          WHERE lr.status='en_attente_responsable' AND lr.employee_id<>?
            AND (e.structure_id=? OR ru.role='responsable')`, me.id, me.structure_id)).c };
    }
    return json(200, { user:publicUser(session), csrfToken:session.csrf_token, notice:NOTICE,
      myEmployee:me||null, myBalance:me?await balanceOf(db,me.id,year):null, stats,
      structures:await db.all('SELECT * FROM structures WHERE active=1 ORDER BY name'),
      leaveTypes:await db.all('SELECT * FROM leave_types WHERE active=1 ORDER BY label'),
      documentTypes:await db.all('SELECT * FROM document_types WHERE active=1 ORDER BY label'),
      unreadNotifications:(await db.first('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', session.id)).c,
      settings:{ annualLeaveDays:Number(await setting(db,'annual_leave_days','30')) } });
  }

  /* structures */
  if (p==='/api/structures' && m==='GET')
    return json(200, { structures:await db.all('SELECT * FROM structures ORDER BY active DESC,name') });
  if (p==='/api/structures' && m==='POST') {
    requireRole(session,['administrateur']); requireFields(body,['name']);
    try {
      const id = db.lastId(await db.run('INSERT INTO structures(name,description,created_at) VALUES(?,?,?)',
        clean(body.name,150), clean(body.description,500), now()));
      await audit(db, session, 'creation', 'structure', id, clean(body.name,150));
      return json(201, { structure:await db.first('SELECT * FROM structures WHERE id=?', id) });
    } catch(e) { if (isUniqueError(e)) conflict('Une structure avec ce nom existe déjà.'); throw e; }
  }
  if (seg[1]==='structures' && seg[2]) {
    const id = Number(seg[2]);
    if (m==='PUT') { requireRole(session,['administrateur']); requireFields(body,['name']);
      const r = await db.run('UPDATE structures SET name=?,description=?,active=? WHERE id=?',
        clean(body.name,150), clean(body.description,500), body.active===false?0:1, id);
      if (!db.changes(r)) notFound('Structure introuvable.');
      await audit(db, session, 'modification', 'structure', id, clean(body.name,150));
      return json(200, { structure:await db.first('SELECT * FROM structures WHERE id=?', id) }); }
    if (m==='DELETE') { requireRole(session,['administrateur']);
      const n = (await db.first('SELECT COUNT(*) c FROM employees WHERE structure_id=?', id)).c;
      if (n>0) conflict('Structure contenant des employés : désactivez-la au lieu de la supprimer.');
      const r = await db.run('DELETE FROM structures WHERE id=?', id);
      if (!db.changes(r)) notFound();
      await audit(db, session, 'suppression', 'structure', id);
      return json(200, { ok:true }); }
  }

  /* employees */
  if (p==='/api/employees' && m==='GET') {
    const q = `%${clean(url.searchParams.get('q')||'',100)}%`;
    const structureId = url.searchParams.get('structureId');
    let rows = await db.all(`SELECT e.*,s.name AS structure_name FROM employees e JOIN structures s ON s.id=e.structure_id
      WHERE (e.nom LIKE ? OR e.prenom LIKE ? OR e.matricule LIKE ? OR e.poste LIKE ?)
      ${structureId?'AND e.structure_id=?':''} ORDER BY e.nom,e.prenom`,
      ...(structureId?[q,q,q,q,Number(structureId)]:[q,q,q,q]));
    const visible = [];
    for (const e of rows) if (await canSeeEmployee(db, session, e)) visible.push(e);
    return json(200, { employees:visible });
  }
  if (p==='/api/employees' && m==='POST') {
    requireRole(session,['rh','administrateur']);
    requireFields(body,['matricule','nom','prenom','structureId']);
    const structure = await db.first('SELECT * FROM structures WHERE id=? AND active=1', Number(body.structureId));
    if (!structure) bad('Structure invalide.');
    if (body.dateNaissance && !validDate(body.dateNaissance)) bad('Date de naissance invalide.');
    if (body.dateRecrutement && !validDate(body.dateRecrutement)) bad('Date de recrutement invalide.');
    try {
      const id = db.lastId(await db.run(
        `INSERT INTO employees(matricule,nom,prenom,date_naissance,telephone,email,poste,grade,date_recrutement,structure_id,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        clean(body.matricule,50), clean(body.nom,100), clean(body.prenom,100),
        body.dateNaissance||null, clean(body.telephone,30), clean(body.email,150),
        clean(body.poste,150), clean(body.grade,100), body.dateRecrutement||null,
        structure.id, now(), now()));
      await db.run('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)',
        id, structure.id, clean(body.poste,150), body.dateRecrutement||now().slice(0,10));
      await balanceOf(db, id, new Date().getFullYear());
      await audit(db, session, 'creation', 'employe', id, clean(body.matricule,50));
      return json(201, { employee:await employeeRow(db,id) });
    } catch(e) { if (isUniqueError(e)) conflict('Ce matricule existe déjà.'); throw e; }
  }
  if (seg[1]==='employees' && seg[2] && seg[3]==='balance' && m==='POST') {
    requireRole(session,['rh','administrateur']);
    const id = Number(seg[2]), year = Number(body.year||new Date().getFullYear()), acquired = Number(body.acquired);
    if (!await employeeRow(db,id)) notFound('Employé introuvable.');
    if (!Number.isFinite(acquired)||acquired<0||acquired>366) bad('Solde acquis invalide.');
    const b = await balanceOf(db,id,year);
    if (acquired<b.used) bad('Le solde acquis ne peut pas être inférieur aux jours déjà pris.');
    await db.run('UPDATE balances SET acquired=? WHERE employee_id=? AND year=?', acquired, id, year);
    await audit(db, session, 'ajustement_solde', 'employe', id, `${year}: ${acquired} jours acquis`);
    return json(200, { balance:await balanceOf(db,id,year) });
  }
  if (seg[1]==='employees' && seg[2]) {
    const id = Number(seg[2]); const emp = await employeeRow(db,id);
    if (m==='GET') { if (!await canSeeEmployee(db,session,emp)) forbidden();
      return json(200, { employee:emp, balance:await balanceOf(db,id,new Date().getFullYear()),
        assignments:await db.all(`SELECT a.*,s.name AS structure_name FROM assignments a JOIN structures s ON s.id=a.structure_id
          WHERE a.employee_id=? ORDER BY a.date_debut DESC`, id) }); }
    if (m==='PUT') { requireRole(session,['rh','administrateur']); if (!emp) notFound();
      requireFields(body,['nom','prenom','structureId']);
      const structure = await db.first('SELECT * FROM structures WHERE id=?', Number(body.structureId));
      if (!structure) bad('Structure invalide.');
      await db.run(`UPDATE employees SET nom=?,prenom=?,date_naissance=?,telephone=?,email=?,poste=?,grade=?,
        date_recrutement=?,structure_id=?,active=?,updated_at=? WHERE id=?`,
        clean(body.nom,100), clean(body.prenom,100), body.dateNaissance||null, clean(body.telephone,30),
        clean(body.email,150), clean(body.poste,150), clean(body.grade,100), body.dateRecrutement||null,
        structure.id, body.active===false?0:1, now(), id);
      if (emp.structure_id!==structure.id || emp.poste!==clean(body.poste,150)) {
        await db.run('UPDATE assignments SET date_fin=? WHERE employee_id=? AND date_fin IS NULL', now().slice(0,10), id);
        await db.run('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)',
          id, structure.id, clean(body.poste,150), now().slice(0,10));
      }
      await audit(db, session, 'modification', 'employe', id, emp.matricule);
      return json(200, { employee:await employeeRow(db,id) }); }
    if (m==='DELETE') { requireRole(session,['rh','administrateur']); if (!emp) notFound();
      await db.run('UPDATE employees SET active=0,updated_at=? WHERE id=?', now(), id);
      await audit(db, session, 'desactivation', 'employe', id, emp.matricule);
      return json(200, { ok:true }); }
  }

  /* users */
  if (p==='/api/users' && m==='GET') { requireRole(session,['administrateur']);
    return json(200, { users:await db.all(`SELECT u.id,u.email,u.email AS identifiant,u.display_name,u.role,u.employee_id,u.must_change_password,u.active,u.created_at,
      e.nom,e.prenom,e.matricule FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.display_name`) }); }
  if (p==='/api/users' && m==='POST') { requireRole(session,['administrateur']);
    body.identifiant = clean(body.identifiant || body.email, 200).toLowerCase();
    requireFields(body,['identifiant','displayName','role','password']);
    if (!/^[a-z0-9][a-z0-9._@-]*$/.test(body.identifiant)) bad('Identifiant invalide (lettres, chiffres, . _ - @).');
    if (!ROLES.includes(body.role)) bad('Rôle invalide.');
    if (String(body.password).length<12) bad('Mot de passe initial : 12 caractères minimum.');
    const employeeId = body.employeeId?Number(body.employeeId):null;
    if (employeeId && !await employeeRow(db,employeeId)) bad('Employé invalide.');
    if (body.role!=='administrateur' && !employeeId) bad('Ce rôle doit être lié à un dossier employé.');
    try {
      const id = db.lastId(await db.run(
        'INSERT INTO users(email,display_name,password_hash,role,employee_id,must_change_password,created_at) VALUES(?,?,?,?,?,1,?)',
        body.identifiant, clean(body.displayName,150), await hashPassword(String(body.password)), body.role, employeeId, now()));
      await audit(db, session, 'creation', 'utilisateur', id, `${body.identifiant} (${body.role})`);
      return json(201, { user:{ id, identifiant:body.identifiant, email:body.identifiant, role:body.role } });
    } catch(e) { if (isUniqueError(e)) conflict('Identifiant ou employé déjà lié à un compte.'); throw e; } }
  if (seg[1]==='users' && seg[2] && m==='PUT') { requireRole(session,['administrateur']);
    const id = Number(seg[2]);
    const u = await db.first('SELECT * FROM users WHERE id=?', id); if (!u) notFound();
    const role = body.role||u.role; if (!ROLES.includes(role)) bad('Rôle invalide.');
    if (id===session.id && (role!=='administrateur'||body.active===false))
      bad('Vous ne pouvez pas retirer votre propre accès administrateur.');
    if (body.newPassword && String(body.newPassword).length<12) bad('Mot de passe : 12 caractères minimum.');
    await db.run('UPDATE users SET role=?,active=?,display_name=? WHERE id=?',
      role, body.active===false?0:1, clean(body.displayName||u.display_name,150), id);
    if (body.newPassword) {
      await db.run('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?',
        await hashPassword(String(body.newPassword)), id);
      await db.run('DELETE FROM sessions WHERE user_id=?', id);
    }
    await audit(db, session, 'modification', 'utilisateur', id, role);
    return json(200, { ok:true }); }

  /* leave requests */
  const leaveSelect = `SELECT lr.id,lr.reference,lr.employee_id,lr.type_id,lr.start_date,lr.end_date,
    lr.working_days,lr.motif,lr.status,lr.refusal_motif,lr.created_at,lr.updated_at,
    lr.treated_document_name,lr.treated_document_type,lr.treated_document_size,lr.treated_document_uploaded_at,
    lt.label AS type_label,lt.deducts_balance,
    e.nom,e.prenom,e.matricule,e.structure_id,s.name AS structure_name,ru.role AS requester_role
    FROM leave_requests lr JOIN leave_types lt ON lt.id=lr.type_id
    JOIN employees e ON e.id=lr.employee_id JOIN structures s ON s.id=e.structure_id
    LEFT JOIN users ru ON ru.employee_id=e.id`;
  async function canSeeLeave(lr) {
    if (['administrateur','rh'].includes(session.role)) return true;
    if (session.employee_id===lr.employee_id) return true;
    if (session.role==='responsable') {
      const me = await myEmployee(db, session);
      return !!me && (me.structure_id===lr.structure_id || lr.requester_role==='responsable');
    }
    return false;
  }
  if (p==='/api/leave-requests' && m==='GET') {
    let rows = [];
    for (const r of await db.all(`${leaveSelect} ORDER BY lr.created_at DESC`))
      if (await canSeeLeave(r)) rows.push(r);
    const status = url.searchParams.get('status');
    if (status) rows = rows.filter(r=>r.status===status);
    return json(200, { requests:rows });
  }
  if (p==='/api/leave-requests' && m==='POST') {
    const me = await myEmployee(db, session);
    if (!me) forbidden('Votre compte n’est lié à aucun dossier employé.');
    requireFields(body,['typeId','startDate','endDate','motif']);
    if (!validDate(body.startDate)||!validDate(body.endDate)) bad('Dates invalides.');
    if (body.endDate<body.startDate) bad('La date de fin doit être postérieure ou égale à la date de début.');
    const type = await db.first('SELECT * FROM leave_types WHERE id=? AND active=1', Number(body.typeId));
    if (!type) bad('Type de congé invalide.');
    const days = workingDays(body.startDate, body.endDate);
    if (days<=0) bad('La période ne contient aucun jour ouvrable (vendredi/samedi exclus).');
    const overlap = await db.first(`SELECT id FROM leave_requests WHERE employee_id=?
      AND status IN ('en_attente_responsable','en_attente_rh','validee')
      AND start_date<=? AND end_date>=?`, me.id, body.endDate, body.startDate);
    if (overlap) conflict('Cette période chevauche une demande existante.');
    if (type.deducts_balance) {
      const bal = await balanceOf(db, me.id, Number(body.startDate.slice(0,4)));
      if (days>bal.available) bad(`Solde insuffisant : ${bal.available} jour(s) disponible(s), ${days} demandé(s).`);
    }
    const ref = await reference(db,'CG');
    /* Circuit : responsable dans la structure → deux étapes ; sinon
       (effectif initial IEPP Groupe 15) directement au service RH. */
    const responsables = await db.all(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id
      WHERE u.role='responsable' AND u.active=1 AND u.id<>?
        AND (e.structure_id=? OR ?='responsable')`, session.id, me.structure_id, session.role);
    const initialStatus = responsables.length ? 'en_attente_responsable' : 'en_attente_rh';
    const id = db.lastId(await db.run(
      `INSERT INTO leave_requests(reference,employee_id,type_id,start_date,end_date,working_days,motif,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ref, me.id, type.id, body.startDate, body.endDate, days, clean(body.motif,500), initialStatus, now(), now()));
    await audit(db, session, 'depot_demande_conge', 'demande_conge', id, `${ref} — ${days} jour(s)`);
    if (initialStatus==='en_attente_responsable') {
      for (const r of responsables)
        await notifyUser(db, r.id, `Nouvelle demande de congé ${ref} à valider (${me.prenom} ${me.nom}).`, 'demande_conge', id);
    } else await notifyRole(db, 'rh',
      `Demande de congé ${ref} en attente de validation du service RH (${me.prenom} ${me.nom}).`, 'demande_conge', id);
    return json(201, { request:await db.first(`${leaveSelect} WHERE lr.id=?`, id) });
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='cancel' && m==='POST') {
    const id = Number(seg[2]);
    const lr = await db.first(`${leaveSelect} WHERE lr.id=?`, id); if (!lr) notFound();
    if (session.employee_id!==lr.employee_id) forbidden('Seul le demandeur peut annuler sa demande.');
    if (!['en_attente_responsable','en_attente_rh'].includes(lr.status))
      conflict('Cette demande ne peut plus être annulée.');
    await db.run("UPDATE leave_requests SET status='annulee',updated_at=? WHERE id=? AND status=?", now(), id, lr.status);
    await audit(db, session, 'annulation_demande_conge', 'demande_conge', id, lr.reference);
    return json(200, { ok:true });
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='document' && m==='GET') {
    const row = await db.first(`SELECT employee_id,treated_document_name,treated_document_type,treated_document_data
      FROM leave_requests WHERE id=?`, Number(seg[2]));
    if (!row) notFound('Demande introuvable.');
    if (!canDownloadDocument(session, row.employee_id))
      forbidden('Document réservé à l’employé concerné, au service RH et à l’administrateur.');
    if (!row.treated_document_data) notFound('Aucun document joint à cette demande.');
    return documentResponse(row);
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='decision' && m==='POST') {
    const id = Number(seg[2]);
    const decision = body.decision, motif = clean(body.motif,500);
    if (!['approve','refuse'].includes(decision)) bad('Décision invalide.');
    if (decision==='refuse' && !motif) bad('Le motif de refus est obligatoire.');
    const lr = await db.first(`${leaveSelect} WHERE lr.id=?`, id);
    const treatedDocument = validateDocument(body.document,
      !!(lr && lr.status==='en_attente_rh' && session.role==='rh' && decision==='approve'
        && !(session.employee_id && session.employee_id===lr.employee_id)));
    if (!lr) notFound('Demande introuvable.');
    if (session.employee_id && session.employee_id===lr.employee_id)
      forbidden('Vous ne pouvez pas décider sur votre propre demande.');
    let nextStatus;
    if (lr.status==='en_attente_responsable') {
      if (session.role!=='responsable') forbidden('Première validation réservée au responsable hiérarchique.');
      const me = await myEmployee(db, session);
      if (!me || (me.structure_id!==lr.structure_id && lr.requester_role!=='responsable'))
        forbidden('Cet employé n’appartient pas à votre structure.');
      nextStatus = decision==='approve' ? 'en_attente_rh' : 'refusee';
    } else if (lr.status==='en_attente_rh') {
      if (session.role!=='rh') forbidden('Validation finale réservée au service RH.');
      nextStatus = decision==='approve' ? 'validee' : 'refusee';
      if (decision==='approve' && lr.deducts_balance) {
        const year = Number(lr.start_date.slice(0,4));
        const bal = await balanceOf(db, lr.employee_id, year);
        if (lr.working_days > bal.remaining - (bal.pending - lr.working_days))
          conflict('Solde insuffisant au moment de la validation finale.');
      }
    } else conflict('Cette demande a déjà été décidée.');
    /* Mise à jour conditionnelle : une seule décision gagne, le solde n'est
       déduit qu'après, exactement une fois. */
    const r = treatedDocument
      ? await db.run(`UPDATE leave_requests SET status=?,refusal_motif=?,updated_at=?,
          treated_document_name=?,treated_document_type=?,treated_document_size=?,
          treated_document_data=?,treated_document_uploaded_at=? WHERE id=? AND status=?`,
        nextStatus, decision==='refuse'?motif:null, now(), treatedDocument.name, treatedDocument.type,
        treatedDocument.size, treatedDocument.dataBase64, now(), id, lr.status)
      : await db.run('UPDATE leave_requests SET status=?,refusal_motif=?,updated_at=? WHERE id=? AND status=?',
        nextStatus, decision==='refuse'?motif:null, now(), id, lr.status);
    if (!db.changes(r)) conflict('Cette demande a déjà été décidée.');
    if (nextStatus==='validee' && lr.deducts_balance)
      await db.run('UPDATE balances SET used=used+? WHERE employee_id=? AND year=?',
        lr.working_days, lr.employee_id, Number(lr.start_date.slice(0,4)));
    await audit(db, session, decision==='approve'?'validation_conge':'refus_conge', 'demande_conge', id,
      `${lr.reference} → ${nextStatus}${motif?' — '+motif:''}${treatedDocument?' — document : '+treatedDocument.name:''}`);
    await notifyUser(db, await userForEmployee(db, lr.employee_id),
      `Votre demande de congé ${lr.reference} : ${nextStatus==='validee'?'validée et traitée — document disponible : '+(treatedDocument?treatedDocument.name:''):nextStatus==='refusee'?'refusée':'en attente de validation du service RH'}.`,
      'demande_conge', id);
    if (nextStatus==='en_attente_rh')
      await notifyRole(db, 'rh', `Demande de congé ${lr.reference} en attente de validation finale.`, 'demande_conge', id);
    return json(200, { request:await db.first(`${leaveSelect} WHERE lr.id=?`, id) });
  }

  /* administrative requests */
  const adminSelect = `SELECT ar.id,ar.reference,ar.employee_id,ar.document_type_id,ar.motif,ar.status,
    ar.refusal_motif,ar.created_at,ar.updated_at,
    ar.treated_document_name,ar.treated_document_type,ar.treated_document_size,ar.treated_document_uploaded_at,
    dt.label AS document_label,e.nom,e.prenom,e.matricule,e.structure_id,s.name AS structure_name
    FROM admin_requests ar JOIN document_types dt ON dt.id=ar.document_type_id
    JOIN employees e ON e.id=ar.employee_id JOIN structures s ON s.id=e.structure_id`;
  if (p==='/api/admin-requests' && m==='GET') {
    let rows = (await db.all(`${adminSelect} ORDER BY ar.created_at DESC`))
      .filter(r=>['administrateur','rh'].includes(session.role)||session.employee_id===r.employee_id);
    const status = url.searchParams.get('status');
    if (status) rows = rows.filter(r=>r.status===status);
    return json(200, { requests:rows });
  }
  if (p==='/api/admin-requests' && m==='POST') {
    const me = await myEmployee(db, session);
    if (!me) forbidden('Votre compte n’est lié à aucun dossier employé.');
    requireFields(body,['documentTypeId']);
    const type = await db.first('SELECT * FROM document_types WHERE id=? AND active=1', Number(body.documentTypeId));
    if (!type) bad('Type de document invalide.');
    const ref = await reference(db,'DA');
    const id = db.lastId(await db.run(
      `INSERT INTO admin_requests(reference,employee_id,document_type_id,motif,status,created_at,updated_at)
       VALUES(?,?,?,?,'en_attente',?,?)`, ref, me.id, type.id, clean(body.motif,500), now(), now()));
    await audit(db, session, 'depot_demande_administrative', 'demande_administrative', id, `${ref} — ${type.label}`);
    await notifyRole(db, 'rh', `Nouvelle demande administrative ${ref} (${type.label}) de ${me.prenom} ${me.nom}.`,
      'demande_administrative', id);
    return json(201, { request:await db.first(`${adminSelect} WHERE ar.id=?`, id) });
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='document' && m==='GET') {
    const row = await db.first(`SELECT employee_id,treated_document_name,treated_document_type,treated_document_data
      FROM admin_requests WHERE id=?`, Number(seg[2]));
    if (!row) notFound('Demande introuvable.');
    if (!canDownloadDocument(session, row.employee_id))
      forbidden('Document réservé à l’employé concerné, au service RH et à l’administrateur.');
    if (!row.treated_document_data) notFound('Aucun document joint à cette demande.');
    return documentResponse(row);
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='process' && m==='POST') {
    requireRole(session,['rh']);
    const id = Number(seg[2]), status = body.status, motif = clean(body.motif,500);
    if (!['en_cours','traitee','refusee'].includes(status)) bad('État invalide.');
    if (status==='refusee' && !motif) bad('Le motif de refus est obligatoire.');
    const ar = await db.first(`${adminSelect} WHERE ar.id=?`, id); if (!ar) notFound();
    if (session.employee_id===ar.employee_id) forbidden('Vous ne pouvez pas traiter votre propre demande.');
    const allowed = { en_attente:['en_cours','traitee','refusee'], en_cours:['traitee','refusee'] };
    if (!(allowed[ar.status]||[]).includes(status)) conflict('Transition d’état non autorisée.');
    const treatedDocument = validateDocument(body.document, status==='traitee');
    const r = treatedDocument
      ? await db.run(`UPDATE admin_requests SET status=?,refusal_motif=?,updated_at=?,
          treated_document_name=?,treated_document_type=?,treated_document_size=?,
          treated_document_data=?,treated_document_uploaded_at=? WHERE id=? AND status=?`,
        status, status==='refusee'?motif:null, now(), treatedDocument.name, treatedDocument.type,
        treatedDocument.size, treatedDocument.dataBase64, now(), id, ar.status)
      : await db.run('UPDATE admin_requests SET status=?,refusal_motif=?,updated_at=? WHERE id=? AND status=?',
        status, status==='refusee'?motif:null, now(), id, ar.status);
    if (!db.changes(r)) conflict('Cette demande a déjà été traitée.');
    await audit(db, session, 'traitement_demande_administrative', 'demande_administrative', id,
      `${ar.reference} → ${status}${motif?' — '+motif:''}${treatedDocument?' — document : '+treatedDocument.name:''}`);
    await notifyUser(db, await userForEmployee(db, ar.employee_id),
      `Votre demande ${ar.reference} (${ar.document_label}) : ${status}${treatedDocument?' — document disponible : '+treatedDocument.name:''}.`, 'demande_administrative', id);
    return json(200, { request:await db.first(`${adminSelect} WHERE ar.id=?`, id) });
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='cancel' && m==='POST') {
    const id = Number(seg[2]);
    const ar = await db.first(`${adminSelect} WHERE ar.id=?`, id); if (!ar) notFound();
    if (session.employee_id!==ar.employee_id) forbidden();
    if (ar.status!=='en_attente') conflict('Seule une demande en attente peut être annulée.');
    await db.run("UPDATE admin_requests SET status='annulee',updated_at=? WHERE id=? AND status='en_attente'", now(), id);
    await audit(db, session, 'annulation_demande_administrative', 'demande_administrative', id, ar.reference);
    return json(200, { ok:true });
  }

  /* types & settings */
  if (p==='/api/leave-types' && m==='POST') { requireRole(session,['administrateur','rh']); requireFields(body,['label']);
    try { const id = db.lastId(await db.run('INSERT INTO leave_types(label,deducts_balance) VALUES(?,?)',
        clean(body.label,100), body.deductsBalance===false?0:1));
      await audit(db, session, 'creation', 'type_conge', id, clean(body.label,100));
      return json(201, { id });
    } catch(e) { if (isUniqueError(e)) conflict('Type déjà existant.'); throw e; } }
  if (p==='/api/document-types' && m==='POST') { requireRole(session,['administrateur','rh']); requireFields(body,['label']);
    try { const id = db.lastId(await db.run('INSERT INTO document_types(label) VALUES(?)', clean(body.label,150)));
      await audit(db, session, 'creation', 'type_document', id, clean(body.label,150));
      return json(201, { id });
    } catch(e) { if (isUniqueError(e)) conflict('Type déjà existant.'); throw e; } }
  if (p==='/api/settings' && m==='PUT') { requireRole(session,['administrateur']);
    const days = Number(body.annualLeaveDays);
    if (!Number.isFinite(days)||days<0||days>366) bad('Nombre de jours annuel invalide.');
    await setSetting(db, 'annual_leave_days', days);
    await audit(db, session, 'modification_parametres', 'parametres', null, `annual_leave_days=${days}`);
    return json(200, { settings:{ annualLeaveDays:days } }); }

  /* notifications & audit */
  if (p==='/api/notifications' && m==='GET')
    return json(200, { notifications:await db.all(
      'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100', session.id) });
  if (p==='/api/notifications/read-all' && m==='POST') {
    await db.run('UPDATE notifications SET is_read=1 WHERE user_id=?', session.id);
    return json(200, { ok:true }); }
  if (seg[1]==='notifications' && seg[2] && seg[3]==='read' && m==='POST') {
    await db.run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', Number(seg[2]), session.id);
    return json(200, { ok:true }); }
  if (p==='/api/audit' && m==='GET') { requireRole(session,['administrateur','rh']);
    return json(200, { entries:await db.all('SELECT * FROM audit_log ORDER BY created_at DESC,id DESC LIMIT 300') }); }

  notFound('Route API introuvable.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!env.DB) return json(500, { error:'Base de données D1 non liée (binding DB manquant).' });
        return await api(request, env, url);
      }
      if (env.ASSETS) {
        const res = await env.ASSETS.fetch(request);
        const headers = securityHeaders(new Headers(res.headers));
        return new Response(res.body, { status:res.status, headers });
      }
      return new Response('Introuvable', { status:404, headers:securityHeaders(new Headers()) });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status>=500) console.error(e);
      return json(status, { error: status>=500 ? 'Erreur interne du serveur.' : e.message });
    }
  }
};
