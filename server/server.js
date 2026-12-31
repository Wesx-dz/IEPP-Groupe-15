'use strict';
/*
 * Gestion du Personnel — IEPP Groupe 15
 * Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.
 * Version de production. Déploiement et usage avec de vraies données du personnel
 * sous la responsabilité et avec l'approbation de l'IEPP Groupe 15 / de
 * l'organisme utilisateur : hébergement privé, HTTPS et sauvegardes requis.
 * Node.js >= 22.5, zéro dépendance externe, node:sqlite.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'gestion-personnel-iepp-groupe-15.sqlite');
const SESSION_DAYS = 7;
const ROLES = ['employe', 'responsable', 'rh', 'administrateur'];

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS structures(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employees(
  id INTEGER PRIMARY KEY AUTOINCREMENT, matricule TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL, prenom TEXT NOT NULL, date_naissance TEXT,
  telephone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  poste TEXT NOT NULL DEFAULT '', grade TEXT NOT NULL DEFAULT '',
  date_recrutement TEXT, structure_id INTEGER NOT NULL REFERENCES structures(id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assignments(
  id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id INTEGER NOT NULL REFERENCES employees(id),
  structure_id INTEGER NOT NULL REFERENCES structures(id), poste TEXT NOT NULL DEFAULT '',
  date_debut TEXT NOT NULL, date_fin TEXT);
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('employe','responsable','rh','administrateur')),
  employee_id INTEGER UNIQUE REFERENCES employees(id),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS leave_types(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE,
  deducts_balance INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS document_types(
  id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS balances(
  employee_id INTEGER NOT NULL REFERENCES employees(id), year INTEGER NOT NULL,
  acquired REAL NOT NULL DEFAULT 0 CHECK(acquired>=0),
  used REAL NOT NULL DEFAULT 0 CHECK(used>=0),
  PRIMARY KEY(employee_id, year));
CREATE TABLE IF NOT EXISTS leave_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  type_id INTEGER NOT NULL REFERENCES leave_types(id),
  start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days REAL NOT NULL,
  motif TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN
    ('en_attente_responsable','en_attente_rh','validee','refusee','annulee')),
  refusal_motif TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  treated_document_name TEXT, treated_document_type TEXT,
  treated_document_size INTEGER, treated_document_data TEXT,
  treated_document_uploaded_at TEXT);
CREATE TABLE IF NOT EXISTS admin_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  document_type_id INTEGER NOT NULL REFERENCES document_types(id),
  motif TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('en_attente','en_cours','traitee','refusee','annulee')),
  refusal_motif TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  treated_document_name TEXT, treated_document_type TEXT,
  treated_document_size INTEGER, treated_document_data TEXT,
  treated_document_uploaded_at TEXT);
CREATE TABLE IF NOT EXISTS notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL, entity_type TEXT, entity_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id INTEGER REFERENCES users(id),
  actor_label TEXT NOT NULL, action TEXT NOT NULL, entity_type TEXT NOT NULL,
  entity_id INTEGER, details TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_employees_structure ON employees(structure_id);
CREATE INDEX IF NOT EXISTS idx_leave_employee ON leave_requests(employee_id,status);
CREATE INDEX IF NOT EXISTS idx_admin_employee ON admin_requests(employee_id,status);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id,is_read);
`);
/* Migration douce pour les bases créées par une version antérieure. */
if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'must_change_password'))
  db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
/* Migration document de traitement (bases existantes, ex. D1/SQLite déjà
   déployées) : ajout de colonnes uniquement, aucune donnée effacée. */
for (const table of ['leave_requests', 'admin_requests']) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  for (const [col, type] of [['treated_document_name','TEXT'],['treated_document_type','TEXT'],
      ['treated_document_size','INTEGER'],['treated_document_data','TEXT'],
      ['treated_document_uploaded_at','TEXT']])
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}

const now = () => new Date().toISOString();
const stmt = (sql) => db.prepare(sql);
function setting(key, fallback) {
  const r = stmt('SELECT value FROM settings WHERE key=?').get(key);
  return r ? r.value : fallback;
}
function setSetting(key, value) {
  stmt('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
if (!stmt("SELECT value FROM settings WHERE key='annual_leave_days'").get()) setSetting('annual_leave_days', '30');
for (const [label, ded] of [['Congé annuel',1],['Congé exceptionnel',1],['Congé maladie',0],['Congé sans solde',0],['Autorisation d’absence',1]])
  stmt('INSERT OR IGNORE INTO leave_types(label,deducts_balance) VALUES(?,?)').run(label, ded);
for (const label of ['Attestation de travail','Relevé des émoluments','Attestation de salaire','Certificat administratif','Autre document'])
  stmt('INSERT OR IGNORE INTO document_types(label) VALUES(?)').run(label);

/* ---------- passwords / sessions ---------- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const hash = crypto.scryptSync(password, parts[1], 64);
  const expected = Buffer.from(parts[2], 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/*
 * Effectif initial IEPP Groupe 15, créé une seule fois au premier démarrage
 * sur une base vide (idempotent : jamais réinjecté ensuite).
 * Les mots de passe initiaux ci-dessous sont des identifiants de première
 * connexion uniquement : ils doivent être remis en main propre à chaque
 * personne et changés immédiatement à la première connexion (changement
 * forcé, 12 caractères minimum, accès bloqué tant qu'il n'est pas fait).
 * Aucune donnée personnelle (naissance, téléphone, e-mail, adresse) n'est
 * inventée pour ces personnes nommées : les champs restent vides et
 * modifiables dans les dossiers.
 * Surcharge possible pour l'administrateur Prof via ADMIN_IDENTIFIANT /
 * ADMIN_PASSWORD définis secrètement par le déployeur.
 */
const INITIAL_ROSTER = [
  { displayName:'Prof', identifiant:'prof', password:'Admin@2026', role:'administrateur', dossier:null },
  { displayName:'BOURAHLA MONCIF SALAH EDDINE', identifiant:'bourahla.moncif', password:'Rh@2026', role:'rh',
    dossier:{ matricule:'G15-005', nom:'BOURAHLA', prenom:'MONCIF SALAH EDDINE', poste:'Service RH' } },
  { displayName:'MAHSAH FAIZ ADLENE', identifiant:'mahsah.faiz', password:'Rh@2026', role:'rh',
    dossier:{ matricule:'G15-006', nom:'MAHSAH', prenom:'FAIZ ADLENE', poste:'Service RH' } },
  { displayName:'TAHI AIMEN', identifiant:'tahi.aimen', password:'Employe@2026', role:'employe',
    dossier:{ matricule:'G15-001', nom:'TAHI', prenom:'AIMEN', poste:'Employé' } },
  { displayName:'RABAHALLAH IMAD EDDINE', identifiant:'rabahallah.imad', password:'Employe@2026', role:'employe',
    dossier:{ matricule:'G15-002', nom:'RABAHALLAH', prenom:'IMAD EDDINE', poste:'Employé' } },
  { displayName:'GUERNINE ACHREF', identifiant:'guernine.achref', password:'Employe@2026', role:'employe',
    dossier:{ matricule:'G15-003', nom:'GUERNINE', prenom:'ACHREF', poste:'Employé' } },
  { displayName:'ALLALI RIAD', identifiant:'allali.riad', password:'Employe@2026', role:'employe',
    dossier:{ matricule:'G15-004', nom:'ALLALI', prenom:'RIAD', poste:'Employé' } },
];
function seedInitialRoster() {
  if (stmt("SELECT value FROM settings WHERE key='initial_roster_seeded'").get()) return;
  const counts = stmt(`SELECT (SELECT COUNT(*) FROM users) AS users,
    (SELECT COUNT(*) FROM employees) AS employees,
    (SELECT COUNT(*) FROM structures) AS structures`).get();
  if (counts.users || counts.employees || counts.structures) return; // base non vide : ne rien injecter

  /* Administrateur Prof : surcharge secrète possible par l'environnement. */
  let adminIdentifiant = 'prof', adminPassword = 'Admin@2026';
  const envIdentifiant = (process.env.ADMIN_IDENTIFIANT || '').trim().toLowerCase();
  const envPassword = process.env.ADMIN_PASSWORD || '';
  if (envIdentifiant) {
    if (/^[a-z0-9][a-z0-9._@-]*$/.test(envIdentifiant)) adminIdentifiant = envIdentifiant;
    else console.error('[init] ADMIN_IDENTIFIANT invalide : identifiant par défaut conservé pour Prof.');
  }
  if (envPassword) {
    if (envPassword.length >= 12) adminPassword = envPassword;
    else console.error('[init] ADMIN_PASSWORD doit contenir au moins 12 caractères : mot de passe initial par défaut conservé pour Prof.');
  }

  const createdAt = now(), today = createdAt.slice(0, 10);
  db.exec('BEGIN IMMEDIATE');
  try {
    const structureId = Number(stmt('INSERT INTO structures(name,description,created_at) VALUES(?,?,?)')
      .run('IEPP — Groupe 15', 'Groupe 15', createdAt).lastInsertRowid);
    const userIds = {}, employeeIds = {};
    for (const person of INITIAL_ROSTER) {
      let employeeId = null;
      if (person.dossier) {
        const d = person.dossier;
        employeeId = Number(stmt(`INSERT INTO employees(matricule,nom,prenom,date_naissance,telephone,email,poste,grade,date_recrutement,structure_id,created_at,updated_at)
          VALUES(?,?,?,NULL,'','',?,'',NULL,?,?,?)`)
          .run(d.matricule, d.nom, d.prenom, d.poste, structureId, createdAt, createdAt).lastInsertRowid);
        stmt('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)')
          .run(employeeId, structureId, d.poste, today);
        employeeIds[person.identifiant] = employeeId;
        /* Soldes : année des demandes pré-créées (2027) et année courante si différente. */
        for (const year of new Set([2027, new Date().getFullYear()]))
          stmt('INSERT INTO balances(employee_id,year,acquired,used) VALUES(?,?,?,0)')
            .run(employeeId, year, Number(setting('annual_leave_days', '30')));
      }
      const identifiant = person.role === 'administrateur' ? adminIdentifiant : person.identifiant;
      const password = person.role === 'administrateur' ? adminPassword : person.password;
      userIds[person.identifiant] = Number(stmt(`INSERT INTO users(email,display_name,password_hash,role,employee_id,must_change_password,created_at)
        VALUES(?,?,?,?,?,1,?)`).run(identifiant, person.displayName, hashPassword(password), person.role, employeeId, createdAt).lastInsertRowid);
    }

    /* Demandes pré-créées (janvier 2027), cohérentes avec les soldes. */
    const leaveTypeId = stmt("SELECT id FROM leave_types WHERE label='Congé annuel'").get().id;
    const docTypeId = (label) => stmt('SELECT id FROM document_types WHERE label=?').get(label).id;
    const seedAudit = (actorIdentifiant, action, entityType, entityId, details, at) => {
      const actor = INITIAL_ROSTER.find(p => p.identifiant === actorIdentifiant);
      stmt('INSERT INTO audit_log(actor_user_id,actor_label,action,entity_type,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(userIds[actorIdentifiant], `${actor.displayName} (${actor.role})`, action, entityType, entityId, details, at);
    };
    const seedNotify = (identifiant, message, entityType, entityId, at) =>
      stmt('INSERT INTO notifications(user_id,message,entity_type,entity_id,created_at) VALUES(?,?,?,?,?)')
        .run(userIds[identifiant], message, entityType, entityId, at);
    const seedLeave = ({ reference, identifiant, start, end, motif, status, refusalMotif = null, created, updated }) => {
      const days = workingDays(start, end);
      const id = Number(stmt(`INSERT INTO leave_requests(reference,employee_id,type_id,start_date,end_date,working_days,motif,status,refusal_motif,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(reference, employeeIds[identifiant], leaveTypeId, start, end, days, motif, status, refusalMotif, created, updated).lastInsertRowid);
      return { id, days };
    };
    const seedDoc = ({ reference, identifiant, label, motif, status, created, updated }) =>
      Number(stmt(`INSERT INTO admin_requests(reference,employee_id,document_type_id,motif,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?)`).run(reference, employeeIds[identifiant], docTypeId(label), motif, status, created, updated).lastInsertRowid);

    /* 1. Congé validé par le service RH : solde 2027 déduit (30 → 27). */
    const validated = seedLeave({ reference:'CG-2027-0001', identifiant:'tahi.aimen',
      start:'2027-01-04', end:'2027-01-06', motif:'Congé annuel', status:'validee',
      created:'2026-12-20T09:00:00.000Z', updated:'2026-12-21T10:00:00.000Z' });
    stmt('UPDATE balances SET used=used+? WHERE employee_id=? AND year=2027').run(validated.days, employeeIds['tahi.aimen']);
    seedAudit('tahi.aimen', 'depot_demande_conge', 'demande_conge', validated.id, `CG-2027-0001 — ${validated.days} jour(s)`, '2026-12-20T09:00:00.000Z');
    seedAudit('bourahla.moncif', 'validation_conge', 'demande_conge', validated.id, 'CG-2027-0001 → validee', '2026-12-21T10:00:00.000Z');
    seedNotify('tahi.aimen', 'Votre demande de congé CG-2027-0001 : validée.', 'demande_conge', validated.id, '2026-12-21T10:00:00.000Z');

    /* 2. Congé en attente du service RH (réserve le solde, non déduit). */
    const pending = seedLeave({ reference:'CG-2027-0002', identifiant:'guernine.achref',
      start:'2027-01-18', end:'2027-01-20', motif:'Congé annuel', status:'en_attente_rh',
      created:'2026-12-28T09:00:00.000Z', updated:'2026-12-28T09:00:00.000Z' });
    seedAudit('guernine.achref', 'depot_demande_conge', 'demande_conge', pending.id, `CG-2027-0002 — ${pending.days} jour(s)`, '2026-12-28T09:00:00.000Z');
    for (const rh of ['bourahla.moncif', 'mahsah.faiz'])
      seedNotify(rh, 'Demande de congé CG-2027-0002 en attente de validation du service RH (GUERNINE ACHREF).', 'demande_conge', pending.id, '2026-12-28T09:00:00.000Z');

    /* 3. Congé refusé avec motif par le service RH (solde inchangé). */
    const refused = seedLeave({ reference:'CG-2027-0003', identifiant:'allali.riad',
      start:'2027-01-11', end:'2027-01-12', motif:'Congé annuel', status:'refusee',
      refusalMotif:'Nécessités de service sur la période demandée.',
      created:'2026-12-22T09:00:00.000Z', updated:'2026-12-23T11:00:00.000Z' });
    seedAudit('allali.riad', 'depot_demande_conge', 'demande_conge', refused.id, `CG-2027-0003 — ${refused.days} jour(s)`, '2026-12-22T09:00:00.000Z');
    seedAudit('mahsah.faiz', 'refus_conge', 'demande_conge', refused.id, 'CG-2027-0003 → refusee — Nécessités de service sur la période demandée.', '2026-12-23T11:00:00.000Z');
    seedNotify('allali.riad', 'Votre demande de congé CG-2027-0003 : refusée.', 'demande_conge', refused.id, '2026-12-23T11:00:00.000Z');

    /* 4. Demande administrative en cours de traitement. */
    const docInProgress = seedDoc({ reference:'DA-2027-0001', identifiant:'rabahallah.imad',
      label:'Attestation de travail', motif:'Demande d’attestation de travail', status:'en_cours',
      created:'2026-12-27T09:00:00.000Z', updated:'2026-12-28T10:00:00.000Z' });
    seedAudit('rabahallah.imad', 'depot_demande_administrative', 'demande_administrative', docInProgress, 'DA-2027-0001 — Attestation de travail', '2026-12-27T09:00:00.000Z');
    seedAudit('bourahla.moncif', 'traitement_demande_administrative', 'demande_administrative', docInProgress, 'DA-2027-0001 → en_cours', '2026-12-28T10:00:00.000Z');
    for (const rh of ['bourahla.moncif', 'mahsah.faiz'])
      seedNotify(rh, 'Demande administrative DA-2027-0001 (Attestation de travail) en cours de traitement (RABAHALLAH IMAD EDDINE).', 'demande_administrative', docInProgress, '2026-12-28T10:00:00.000Z');
    seedNotify('rabahallah.imad', 'Votre demande DA-2027-0001 (Attestation de travail) : en_cours.', 'demande_administrative', docInProgress, '2026-12-28T10:00:00.000Z');

    /* 5. Demande administrative traitée. */
    const docDone = seedDoc({ reference:'DA-2027-0002', identifiant:'allali.riad',
      label:'Relevé des émoluments', motif:'Demande de relevé des émoluments', status:'traitee',
      created:'2026-12-24T09:00:00.000Z', updated:'2026-12-26T10:00:00.000Z' });
    seedAudit('allali.riad', 'depot_demande_administrative', 'demande_administrative', docDone, 'DA-2027-0002 — Relevé des émoluments', '2026-12-24T09:00:00.000Z');
    seedAudit('mahsah.faiz', 'traitement_demande_administrative', 'demande_administrative', docDone, 'DA-2027-0002 → traitee', '2026-12-26T10:00:00.000Z');
    seedNotify('allali.riad', 'Votre demande DA-2027-0002 (Relevé des émoluments) : traitee.', 'demande_administrative', docDone, '2026-12-26T10:00:00.000Z');

    seedAudit('prof', 'creation', 'structure', structureId, 'IEPP — Groupe 15', createdAt);
    setSetting('initial_roster_seeded', '1');
    db.exec('COMMIT');
    console.log('[init] Effectif initial IEPP Groupe 15 créé (7 comptes, changement de mot de passe forcé à la première connexion).');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}


/* ---------- helpers ---------- */
class HttpError extends Error { constructor(status, message){ super(message); this.status=status; } }
const bad = (m) => { throw new HttpError(400, m); };
const forbidden = (m='Accès refusé pour votre rôle.') => { throw new HttpError(403, m); };
const notFound = (m='Élément introuvable.') => { throw new HttpError(404, m); };
const conflict = (m) => { throw new HttpError(409, m); };

function clean(v, max=500) { return typeof v === 'string' ? v.trim().slice(0,max) : ''; }
function requireFields(obj, fields) { for (const f of fields) if (!clean(String(obj[f] ?? ''))) bad(`Le champ « ${f} » est obligatoire.`); }
/* Document remis par le service RH lors du traitement (PDF/JPG/PNG, 2 Mo max).
   Le contenu arrive en base64 dans le JSON ; type vérifié par les octets
   d'en-tête (magic bytes), jamais seulement par l'extension déclarée. */
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
function validateDocument(doc, required) {
  if (!doc || !doc.dataBase64) {
    if (required) bad('Joignez le document remis à l’employé (PDF, JPG ou PNG, 2 Mo maximum) avant de cliquer sur Traiter.');
    return null;
  }
  const dataBase64 = String(doc.dataBase64).replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64) || dataBase64.length % 4 === 1)
    bad('Document illisible : réessayez avec un fichier PDF, JPG ou PNG.');
  const buf = Buffer.from(dataBase64, 'base64');
  if (!buf.length) bad('Document vide.');
  if (buf.length > MAX_DOCUMENT_BYTES) bad('Document trop volumineux : 2 Mo maximum.');
  let type = null;
  if (buf.subarray(0,5).toString('latin1') === '%PDF-') type = 'application/pdf';
  else if (buf[0]===0xFF && buf[1]===0xD8 && buf[2]===0xFF) type = 'image/jpeg';
  else if (buf[0]===0x89 && buf[1]===0x50 && buf[2]===0x4E && buf[3]===0x47) type = 'image/png';
  if (!type) bad('Format non accepté : joignez un document PDF, JPG ou PNG.');
  if (doc.type && doc.type !== type && !(type==='image/jpeg' && doc.type==='image/jpg'))
    bad('Le contenu du fichier ne correspond pas à son format déclaré (PDF, JPG ou PNG uniquement).');
  let name = clean(String(doc.name || 'document'), 150).split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim() || 'document';
  const ext = type==='application/pdf' ? '.pdf' : type==='image/jpeg' ? '.jpg' : '.png';
  if (!name.toLowerCase().endsWith(ext) && !(ext==='.jpg' && name.toLowerCase().endsWith('.jpeg'))) name += ext;
  return { name, type, size: buf.length, dataBase64: buf.toString('base64') };
}
function sendDocument(res, row) {
  const buf = Buffer.from(row.treated_document_data, 'base64');
  res.writeHead(200, { 'Content-Type': row.treated_document_type || 'application/octet-stream',
    'Content-Length': buf.length,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.treated_document_name || 'document')}` });
  res.end(buf);
}
const canDownloadDocument = (session, employeeId) =>
  ['administrateur','rh'].includes(session.role) || session.employee_id === employeeId;
function validDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s||'') && !Number.isNaN(Date.parse(s+'T00:00:00Z')); }
/* Jours ouvrables : lundi–jeudi + dimanche (week-end vendredi/samedi).
   À confirmer selon le règlement intérieur de l'IEPP Groupe 15. */
function workingDays(start, end) {
  let d = new Date(start+'T00:00:00Z'); const last = new Date(end+'T00:00:00Z'); let n=0;
  while (d <= last) { const day=d.getUTCDay(); if (day!==5 && day!==6) n++; d.setUTCDate(d.getUTCDate()+1); }
  return n;
}
function audit(actor, action, entityType, entityId, details='') {
  stmt('INSERT INTO audit_log(actor_user_id,actor_label,action,entity_type,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(actor?.id ?? null, actor ? `${actor.display_name} (${actor.role})` : 'Système', action, entityType, entityId ?? null, details, now());
}
function notifyUser(userId, message, entityType, entityId) {
  if (!userId) return;
  stmt('INSERT INTO notifications(user_id,message,entity_type,entity_id,created_at) VALUES(?,?,?,?,?)')
    .run(userId, message, entityType||null, entityId||null, now());
}
function notifyRole(role, message, entityType, entityId, structureId=null) {
  let rows;
  if (structureId && role==='responsable')
    rows = stmt(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id
      WHERE u.role=? AND u.active=1 AND e.structure_id=?`).all(role, structureId);
  else rows = stmt('SELECT id FROM users WHERE role=? AND active=1').all(role);
  for (const r of rows) notifyUser(r.id, message, entityType, entityId);
}
function userForEmployee(employeeId) {
  return stmt('SELECT id FROM users WHERE employee_id=? AND active=1').get(employeeId)?.id;
}
function reference(prefix) {
  /* Références séquentielles lisibles : CG-2027-0004, DA-2027-0003, … */
  const table = prefix === 'CG' ? 'leave_requests' : 'admin_requests';
  const year = new Date().getFullYear();
  let n = stmt(`SELECT COUNT(*) AS c FROM ${table} WHERE reference LIKE ?`).get(`${prefix}-${year}-%`).c + 1;
  let ref = `${prefix}-${year}-${String(n).padStart(4, '0')}`;
  while (stmt(`SELECT id FROM ${table} WHERE reference=?`).get(ref))
    ref = `${prefix}-${year}-${String(++n).padStart(4, '0')}`;
  return ref;
}
function employeeRow(id) {
  return stmt(`SELECT e.*, s.name AS structure_name FROM employees e
    JOIN structures s ON s.id=e.structure_id WHERE e.id=?`).get(id);
}
function balanceOf(employeeId, year) {
  let b = stmt('SELECT * FROM balances WHERE employee_id=? AND year=?').get(employeeId, year);
  if (!b) {
    stmt('INSERT INTO balances(employee_id,year,acquired,used) VALUES(?,?,?,0)')
      .run(employeeId, year, Number(setting('annual_leave_days','30')));
    b = stmt('SELECT * FROM balances WHERE employee_id=? AND year=?').get(employeeId, year);
  }
  const pending = stmt(`SELECT COALESCE(SUM(lr.working_days),0) AS d FROM leave_requests lr
    JOIN leave_types lt ON lt.id=lr.type_id
    WHERE lr.employee_id=? AND lt.deducts_balance=1
      AND lr.status IN ('en_attente_responsable','en_attente_rh')
      AND substr(lr.start_date,1,4)=?`).get(employeeId, String(year)).d;
  return { year, acquired:b.acquired, used:b.used, pending,
           remaining: b.acquired - b.used, available: b.acquired - b.used - pending };
}
function publicUser(u) {
  if (!u) return null;
  return { id:u.id, identifiant:u.email, email:u.email, displayName:u.display_name, role:u.role, employeeId:u.employee_id,
    mustChangePassword: !!u.must_change_password };
}

/* rate limiting (login) */
const loginAttempts = new Map();
function rateLimited(ip) {
  const t = Date.now(); const arr = (loginAttempts.get(ip)||[]).filter(x => t-x < 15*60*1000);
  loginAttempts.set(ip, arr); return arr.length >= 10;
}
function recordLoginFail(ip){ const a=loginAttempts.get(ip)||[]; a.push(Date.now()); loginAttempts.set(ip,a); }

function parseCookies(req) {
  const out={}; for (const part of (req.headers.cookie||'').split(';')) {
    const i=part.indexOf('='); if(i>0) out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());
  } return out;
}
function currentSession(req) {
  const token = parseCookies(req).gpd_session; if (!token) return null;
  const s = stmt(`SELECT s.csrf_token, s.expires_at, u.* FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.active=1`).get(sha256(token));
  if (!s || new Date(s.expires_at) < new Date()) return null;
  return s;
}
function requireAuth(req) { const s=currentSession(req); if(!s) throw new HttpError(401,'Connexion requise.'); return s; }
function requireCsrf(req, session) {
  if (req.headers['x-csrf-token'] !== session.csrf_token) throw new HttpError(403,'Jeton CSRF invalide, rechargez la page.');
}
function requireRole(session, roles) { if (!roles.includes(session.role)) forbidden(); }
function myEmployee(session) { return session.employee_id ? employeeRow(session.employee_id) : null; }
function canSeeEmployee(session, emp) {
  if (!emp) return false;
  if (['administrateur','rh'].includes(session.role)) return true;
  if (session.role==='employe') return session.employee_id===emp.id;
  if (session.role==='responsable') { const me=myEmployee(session); return me && me.structure_id===emp.structure_id; }
  return false;
}

seedInitialRoster();

/* ---------- HTTP ---------- */
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
function sendJson(res,status,obj,extraHeaders={}) {
  const body=JSON.stringify(obj);
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),...extraHeaders});
  res.end(body);
}
function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
}
async function readBody(req) {
  const chunks=[]; let size=0;
  for await (const c of req) { size+=c.length; if(size>4*1024*1024) bad('Requête trop volumineuse (document : 2 Mo maximum).'); chunks.push(c); }
  if(!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { bad('JSON invalide.'); }
}

async function api(req,res,url) {
  const p=url.pathname, m=req.method;
  const seg=p.split('/').filter(Boolean); // api, ...
  if (p==='/api/health' && m==='GET') {
    const admin = !!stmt("SELECT id FROM users WHERE role='administrateur' AND active=1").get();
    return sendJson(res,200,{ok:true,service:'gestion-personnel-iepp-groupe-15',mode:'production',
      notice:'Version de production — Gestion du Personnel, IEPP Groupe 15.',
      adminConfigured:admin,time:now()});
  }
  if (p==='/api/auth/login' && m==='POST') {
    const ip=req.socket.remoteAddress||'unknown';
    if (rateLimited(ip)) throw new HttpError(429,'Trop de tentatives. Réessayez dans 15 minutes.');
    const b=await readBody(req);
    const identifiant=clean(b.identifiant || b.email,200).toLowerCase(), password=String(b.password||'');
    const u=stmt('SELECT * FROM users WHERE email=? AND active=1').get(identifiant);
    if(!u || !verifyPassword(password,u.password_hash)){ recordLoginFail(ip); throw new HttpError(401,'Identifiant ou mot de passe incorrect.'); }
    const token=crypto.randomBytes(32).toString('hex'), csrf=crypto.randomBytes(24).toString('hex');
    const expires=new Date(Date.now()+SESSION_DAYS*864e5).toISOString();
    stmt('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)')
      .run(sha256(token),u.id,csrf,expires,now());
    audit(u,'connexion','session',u.id);
    const secure = (req.headers['x-forwarded-proto']==='https') ? '; Secure' : '';
    return sendJson(res,200,{user:publicUser(u),csrfToken:csrf,mustChangePassword:!!u.must_change_password},
      {'Set-Cookie':`gpd_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS*86400}${secure}`});
  }

  const session=requireAuth(req);
  if (m!=='GET') requireCsrf(req,session);
  const body = m==='GET' ? {} : await readBody(req);

  /* Mot de passe initial partagé : changement forcé avant tout autre accès. */
  if (session.must_change_password
      && !((p==='/api/auth/change-password'&&m==='POST')
        || (p==='/api/auth/logout'&&m==='POST')
        || (p==='/api/auth/me'&&m==='GET')))
    throw new HttpError(403,'Vous devez changer votre mot de passe initial avant de continuer.');
  if (p==='/api/auth/me' && m==='GET')
    return sendJson(res,200,{user:publicUser(session),csrfToken:session.csrf_token,
      mustChangePassword:!!session.must_change_password});

  if (p==='/api/auth/logout' && m==='POST') {
    const token=parseCookies(req).gpd_session;
    if(token) stmt('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
    audit(session,'deconnexion','session',session.id);
    return sendJson(res,200,{ok:true},{'Set-Cookie':'gpd_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'});
  }
  if (p==='/api/auth/change-password' && m==='POST') {
    const current=String(body.currentPassword||''), next=String(body.newPassword||'');
    if(next.length<12) bad('Le nouveau mot de passe doit contenir au moins 12 caractères.');
    if(next===current) bad('Le nouveau mot de passe doit être différent du mot de passe initial.');
    const u=stmt('SELECT * FROM users WHERE id=?').get(session.id);
    if(!verifyPassword(current,u.password_hash)) throw new HttpError(401,'Mot de passe actuel incorrect.');
    stmt('UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?').run(hashPassword(next),session.id);
    stmt('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(session.id,sha256(parseCookies(req).gpd_session||''));
    audit(session,'changement_mot_de_passe','utilisateur',session.id);
    return sendJson(res,200,{ok:true});
  }
  if (p==='/api/bootstrap' && m==='GET') {
    const me=myEmployee(session);
    const year=new Date().getFullYear();
    let stats={};
    if(session.role==='administrateur'||session.role==='rh'){
      stats={employees:stmt('SELECT COUNT(*) c FROM employees WHERE active=1').get().c,
        structures:stmt('SELECT COUNT(*) c FROM structures WHERE active=1').get().c,
        leavePendingRh:stmt("SELECT COUNT(*) c FROM leave_requests WHERE status='en_attente_rh'").get().c,
        adminPending:stmt("SELECT COUNT(*) c FROM admin_requests WHERE status IN ('en_attente','en_cours')").get().c};
    } else if(session.role==='responsable'&&me){
      stats={team:stmt('SELECT COUNT(*) c FROM employees WHERE active=1 AND structure_id=?').get(me.structure_id).c,
        leavePendingManager:stmt(`SELECT COUNT(*) c FROM leave_requests lr JOIN employees e ON e.id=lr.employee_id
          LEFT JOIN users ru ON ru.employee_id=e.id
          WHERE lr.status='en_attente_responsable' AND lr.employee_id<>?
            AND (e.structure_id=? OR ru.role='responsable')`).get(me.id,me.structure_id).c};
    }
    return sendJson(res,200,{user:publicUser(session),csrfToken:session.csrf_token,
      notice:'Version de production — Gestion du Personnel, IEPP Groupe 15.',
      myEmployee:me||null, myBalance:me?balanceOf(me.id,year):null, stats,
      structures:stmt('SELECT * FROM structures WHERE active=1 ORDER BY name').all(),
      leaveTypes:stmt('SELECT * FROM leave_types WHERE active=1 ORDER BY label').all(),
      documentTypes:stmt('SELECT * FROM document_types WHERE active=1 ORDER BY label').all(),
      unreadNotifications:stmt('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0').get(session.id).c,
      settings:{annualLeaveDays:Number(setting('annual_leave_days','30'))}});
  }

  /* structures */
  if (p==='/api/structures' && m==='GET')
    return sendJson(res,200,{structures:stmt('SELECT * FROM structures ORDER BY active DESC,name').all()});
  if (p==='/api/structures' && m==='POST') {
    requireRole(session,['administrateur']); requireFields(body,['name']);
    try{
      const id=Number(stmt('INSERT INTO structures(name,description,created_at) VALUES(?,?,?)')
        .run(clean(body.name,150),clean(body.description,500),now()).lastInsertRowid);
      audit(session,'creation','structure',id,clean(body.name,150));
      return sendJson(res,201,{structure:stmt('SELECT * FROM structures WHERE id=?').get(id)});
    }catch(e){ if(String(e.message).includes('UNIQUE')) conflict('Une structure avec ce nom existe déjà.'); throw e; }
  }
  if (seg[1]==='structures' && seg[2]) {
    const id=Number(seg[2]);
    if(m==='PUT'){ requireRole(session,['administrateur']); requireFields(body,['name']);
      const r=stmt('UPDATE structures SET name=?,description=?,active=? WHERE id=?')
        .run(clean(body.name,150),clean(body.description,500),body.active===false?0:1,id);
      if(!r.changes) notFound('Structure introuvable.');
      audit(session,'modification','structure',id,clean(body.name,150));
      return sendJson(res,200,{structure:stmt('SELECT * FROM structures WHERE id=?').get(id)}); }
    if(m==='DELETE'){ requireRole(session,['administrateur']);
      const n=stmt('SELECT COUNT(*) c FROM employees WHERE structure_id=?').get(id).c;
      if(n>0) conflict('Structure contenant des employés : désactivez-la au lieu de la supprimer.');
      const r=stmt('DELETE FROM structures WHERE id=?').run(id); if(!r.changes) notFound();
      audit(session,'suppression','structure',id); return sendJson(res,200,{ok:true}); }
  }

  /* employees */
  if (p==='/api/employees' && m==='GET') {
    const q=`%${clean(url.searchParams.get('q')||'',100)}%`;
    const structureId=url.searchParams.get('structureId');
    let rows=stmt(`SELECT e.*,s.name AS structure_name FROM employees e JOIN structures s ON s.id=e.structure_id
      WHERE (e.nom LIKE ? OR e.prenom LIKE ? OR e.matricule LIKE ? OR e.poste LIKE ?)
      ${structureId?'AND e.structure_id=?':''} ORDER BY e.nom,e.prenom`)
      .all(...(structureId?[q,q,q,q,Number(structureId)]:[q,q,q,q]));
    rows=rows.filter(e=>canSeeEmployee(session,e));
    return sendJson(res,200,{employees:rows});
  }
  if (p==='/api/employees' && m==='POST') {
    requireRole(session,['rh','administrateur']);
    requireFields(body,['matricule','nom','prenom','structureId']);
    const structure=stmt('SELECT * FROM structures WHERE id=? AND active=1').get(Number(body.structureId));
    if(!structure) bad('Structure invalide.');
    if(body.dateNaissance && !validDate(body.dateNaissance)) bad('Date de naissance invalide.');
    if(body.dateRecrutement && !validDate(body.dateRecrutement)) bad('Date de recrutement invalide.');
    try{
      const id=Number(stmt(`INSERT INTO employees(matricule,nom,prenom,date_naissance,telephone,email,poste,grade,date_recrutement,structure_id,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(clean(body.matricule,50),clean(body.nom,100),clean(body.prenom,100),
        body.dateNaissance||null,clean(body.telephone,30),clean(body.email,150),clean(body.poste,150),clean(body.grade,100),
        body.dateRecrutement||null,structure.id,now(),now()).lastInsertRowid);
      stmt('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)')
        .run(id,structure.id,clean(body.poste,150),body.dateRecrutement||now().slice(0,10));
      balanceOf(id,new Date().getFullYear());
      audit(session,'creation','employe',id,clean(body.matricule,50));
      return sendJson(res,201,{employee:employeeRow(id)});
    }catch(e){ if(String(e.message).includes('UNIQUE')) conflict('Ce matricule existe déjà.'); throw e; }
  }
  if (seg[1]==='employees' && seg[2] && seg[3]==='balance' && m==='POST') {
    requireRole(session,['rh','administrateur']);
    const id=Number(seg[2]), year=Number(body.year||new Date().getFullYear()), acquired=Number(body.acquired);
    if(!employeeRow(id)) notFound('Employé introuvable.');
    if(!Number.isFinite(acquired)||acquired<0||acquired>366) bad('Solde acquis invalide.');
    const b=balanceOf(id,year);
    if(acquired<b.used) bad('Le solde acquis ne peut pas être inférieur aux jours déjà pris.');
    stmt('UPDATE balances SET acquired=? WHERE employee_id=? AND year=?').run(acquired,id,year);
    audit(session,'ajustement_solde','employe',id,`${year}: ${acquired} jours acquis`);
    return sendJson(res,200,{balance:balanceOf(id,year)});
  }
  if (seg[1]==='employees' && seg[2]) {
    const id=Number(seg[2]); const emp=employeeRow(id);
    if(m==='GET'){ if(!canSeeEmployee(session,emp)) forbidden();
      return sendJson(res,200,{employee:emp,balance:balanceOf(id,new Date().getFullYear()),
        assignments:stmt(`SELECT a.*,s.name AS structure_name FROM assignments a JOIN structures s ON s.id=a.structure_id
          WHERE a.employee_id=? ORDER BY a.date_debut DESC`).all(id)}); }
    if(m==='PUT'){ requireRole(session,['rh','administrateur']); if(!emp) notFound();
      requireFields(body,['nom','prenom','structureId']);
      const structure=stmt('SELECT * FROM structures WHERE id=?').get(Number(body.structureId));
      if(!structure) bad('Structure invalide.');
      stmt(`UPDATE employees SET nom=?,prenom=?,date_naissance=?,telephone=?,email=?,poste=?,grade=?,
        date_recrutement=?,structure_id=?,active=?,updated_at=? WHERE id=?`)
        .run(clean(body.nom,100),clean(body.prenom,100),body.dateNaissance||null,clean(body.telephone,30),
        clean(body.email,150),clean(body.poste,150),clean(body.grade,100),body.dateRecrutement||null,
        structure.id,body.active===false?0:1,now(),id);
      if(emp.structure_id!==structure.id || emp.poste!==clean(body.poste,150)){
        stmt('UPDATE assignments SET date_fin=? WHERE employee_id=? AND date_fin IS NULL').run(now().slice(0,10),id);
        stmt('INSERT INTO assignments(employee_id,structure_id,poste,date_debut) VALUES(?,?,?,?)')
          .run(id,structure.id,clean(body.poste,150),now().slice(0,10));
      }
      audit(session,'modification','employe',id,emp.matricule);
      return sendJson(res,200,{employee:employeeRow(id)}); }
    if(m==='DELETE'){ requireRole(session,['rh','administrateur']); if(!emp) notFound();
      stmt('UPDATE employees SET active=0,updated_at=? WHERE id=?').run(now(),id);
      audit(session,'desactivation','employe',id,emp.matricule);
      return sendJson(res,200,{ok:true}); }
  }

  /* users */
  if (p==='/api/users' && m==='GET') { requireRole(session,['administrateur']);
    return sendJson(res,200,{users:stmt(`SELECT u.id,u.email,u.email AS identifiant,u.display_name,u.role,u.employee_id,u.must_change_password,u.active,u.created_at,
      e.nom,e.prenom,e.matricule FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.display_name`).all()}); }
  if (p==='/api/users' && m==='POST') { requireRole(session,['administrateur']);
    body.identifiant = clean(body.identifiant || body.email, 200).toLowerCase();
    requireFields(body,['identifiant','displayName','role','password']);
    if(!/^[a-z0-9][a-z0-9._@-]*$/.test(body.identifiant)) bad('Identifiant invalide (lettres, chiffres, . _ - @).');
    if(!ROLES.includes(body.role)) bad('Rôle invalide.');
    if(String(body.password).length<12) bad('Mot de passe initial : 12 caractères minimum.');
    const employeeId=body.employeeId?Number(body.employeeId):null;
    if(employeeId && !employeeRow(employeeId)) bad('Employé invalide.');
    if(body.role!=='administrateur' && !employeeId) bad('Ce rôle doit être lié à un dossier employé.');
    try{
      const id=Number(stmt('INSERT INTO users(email,display_name,password_hash,role,employee_id,must_change_password,created_at) VALUES(?,?,?,?,?,1,?)')
        .run(body.identifiant,clean(body.displayName,150),hashPassword(String(body.password)),body.role,employeeId,now()).lastInsertRowid);
      audit(session,'creation','utilisateur',id,`${body.identifiant} (${body.role})`);
      return sendJson(res,201,{user:{id,identifiant:body.identifiant,email:body.identifiant,role:body.role}});
    }catch(e){ if(String(e.message).includes('UNIQUE')) conflict('Identifiant ou employé déjà lié à un compte.'); throw e; } }
  if (seg[1]==='users' && seg[2] && m==='PUT') { requireRole(session,['administrateur']);
    const id=Number(seg[2]); const u=stmt('SELECT * FROM users WHERE id=?').get(id); if(!u) notFound();
    const role=body.role||u.role; if(!ROLES.includes(role)) bad('Rôle invalide.');
    if(id===session.id && (role!=='administrateur'||body.active===false)) bad('Vous ne pouvez pas retirer votre propre accès administrateur.');
    stmt('UPDATE users SET role=?,active=?,display_name=? WHERE id=?')
      .run(role,body.active===false?0:1,clean(body.displayName||u.display_name,150),id);
    if(body.newPassword){ if(String(body.newPassword).length<12) bad('Mot de passe : 12 caractères minimum.');
      stmt('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?').run(hashPassword(String(body.newPassword)),id);
      stmt('DELETE FROM sessions WHERE user_id=?').run(id); }
    audit(session,'modification','utilisateur',id,role);
    return sendJson(res,200,{ok:true}); }

  /* leave requests */
  const leaveSelect=`SELECT lr.id,lr.reference,lr.employee_id,lr.type_id,lr.start_date,lr.end_date,
    lr.working_days,lr.motif,lr.status,lr.refusal_motif,lr.created_at,lr.updated_at,
    lr.treated_document_name,lr.treated_document_type,lr.treated_document_size,lr.treated_document_uploaded_at,
    lt.label AS type_label,lt.deducts_balance,
    e.nom,e.prenom,e.matricule,e.structure_id,s.name AS structure_name,ru.role AS requester_role
    FROM leave_requests lr JOIN leave_types lt ON lt.id=lr.type_id
    JOIN employees e ON e.id=lr.employee_id JOIN structures s ON s.id=e.structure_id
    LEFT JOIN users ru ON ru.employee_id=e.id`;
  function canSeeLeave(lr){
    if(['administrateur','rh'].includes(session.role)) return true;
    if(session.employee_id===lr.employee_id) return true;
    if(session.role==='responsable'){ const me=myEmployee(session); return me&&(me.structure_id===lr.structure_id||lr.requester_role==='responsable'); }
    return false;
  }
  if (p==='/api/leave-requests' && m==='GET') {
    let rows=stmt(`${leaveSelect} ORDER BY lr.created_at DESC`).all().filter(canSeeLeave);
    const status=url.searchParams.get('status'); if(status) rows=rows.filter(r=>r.status===status);
    return sendJson(res,200,{requests:rows});
  }
  if (p==='/api/leave-requests' && m==='POST') {
    const me=myEmployee(session); if(!me) forbidden('Votre compte n’est lié à aucun dossier employé.');
    requireFields(body,['typeId','startDate','endDate','motif']);
    if(!validDate(body.startDate)||!validDate(body.endDate)) bad('Dates invalides.');
    if(body.endDate<body.startDate) bad('La date de fin doit être postérieure ou égale à la date de début.');
    const type=stmt('SELECT * FROM leave_types WHERE id=? AND active=1').get(Number(body.typeId));
    if(!type) bad('Type de congé invalide.');
    const days=workingDays(body.startDate,body.endDate);
    if(days<=0) bad('La période ne contient aucun jour ouvrable (vendredi/samedi exclus).');
    const overlap=stmt(`SELECT id FROM leave_requests WHERE employee_id=?
      AND status IN ('en_attente_responsable','en_attente_rh','validee')
      AND start_date<=? AND end_date>=?`).get(me.id,body.endDate,body.startDate);
    if(overlap) conflict('Cette période chevauche une demande existante.');
    if(type.deducts_balance){
      const bal=balanceOf(me.id,Number(body.startDate.slice(0,4)));
      if(days>bal.available) bad(`Solde insuffisant : ${bal.available} jour(s) disponible(s), ${days} demandé(s).`);
    }
    const ref=reference('CG');
    /* Circuit : s'il existe un responsable dans la structure (autre que le
       demandeur), validation en deux étapes responsable → service RH.
       Sinon — cas de l'effectif initial IEPP Groupe 15 — la demande part
       directement au service RH, qui valide ou refuse avec motif. */
    const responsables=stmt(`SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id
      WHERE u.role='responsable' AND u.active=1 AND u.id<>?
        AND (e.structure_id=? OR ?='responsable')`).all(session.id,me.structure_id,session.role);
    const initialStatus = responsables.length ? 'en_attente_responsable' : 'en_attente_rh';
    const id=Number(stmt(`INSERT INTO leave_requests(reference,employee_id,type_id,start_date,end_date,working_days,motif,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(ref,me.id,type.id,body.startDate,body.endDate,days,clean(body.motif,500),initialStatus,now(),now()).lastInsertRowid);
    audit(session,'depot_demande_conge','demande_conge',id,`${ref} — ${days} jour(s)`);
    if(initialStatus==='en_attente_responsable'){
      for(const r of responsables)
        notifyUser(r.id,`Nouvelle demande de congé ${ref} à valider (${me.prenom} ${me.nom}).`,'demande_conge',id);
    } else notifyRole('rh',`Demande de congé ${ref} en attente de validation du service RH (${me.prenom} ${me.nom}).`,'demande_conge',id);
    return sendJson(res,201,{request:stmt(`${leaveSelect} WHERE lr.id=?`).get(id)});
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='cancel' && m==='POST') {
    const id=Number(seg[2]); const lr=stmt(`${leaveSelect} WHERE lr.id=?`).get(id); if(!lr) notFound();
    if(session.employee_id!==lr.employee_id) forbidden('Seul le demandeur peut annuler sa demande.');
    if(!['en_attente_responsable','en_attente_rh'].includes(lr.status)) conflict('Cette demande ne peut plus être annulée.');
    stmt("UPDATE leave_requests SET status='annulee',updated_at=? WHERE id=?").run(now(),id);
    audit(session,'annulation_demande_conge','demande_conge',id,lr.reference);
    return sendJson(res,200,{ok:true});
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='document' && m==='GET') {
    const row=stmt(`SELECT employee_id,treated_document_name,treated_document_type,treated_document_data
      FROM leave_requests WHERE id=?`).get(Number(seg[2]));
    if(!row) notFound('Demande introuvable.');
    if(!canDownloadDocument(session,row.employee_id)) forbidden('Document réservé à l’employé concerné, au service RH et à l’administrateur.');
    if(!row.treated_document_data) notFound('Aucun document joint à cette demande.');
    return sendDocument(res,row);
  }
  if (seg[1]==='leave-requests' && seg[2] && seg[3]==='decision' && m==='POST') {
    const id=Number(seg[2]);
    const decision=body.decision, motif=clean(body.motif,500);
    if(!['approve','refuse'].includes(decision)) bad('Décision invalide.');
    if(decision==='refuse' && !motif) bad('Le motif de refus est obligatoire.');
    const preCheck=stmt(`${leaveSelect} WHERE lr.id=?`).get(id);
    if(preCheck && preCheck.status==='en_attente_rh' && session.role==='rh'
        && !(session.employee_id && session.employee_id===preCheck.employee_id))
      validateDocument(body.document, decision==='approve');
    else if(body.document) validateDocument(body.document, false);
    const treatedDocument = validateDocument(body.document, false);
    db.exec('BEGIN IMMEDIATE');
    try{
      const lr=stmt(`${leaveSelect} WHERE lr.id=?`).get(id); if(!lr) notFound('Demande introuvable.');
      if(session.employee_id && session.employee_id===lr.employee_id) forbidden('Vous ne pouvez pas décider sur votre propre demande.');
      let nextStatus;
      if(lr.status==='en_attente_responsable'){
        if(session.role!=='responsable') forbidden('Première validation réservée au responsable hiérarchique.');
        const me=myEmployee(session);
        /* Un responsable ne valide jamais sa propre demande (bloqué plus haut) :
           c'est l'autre responsable qui fait la première étape, même s'il est
           dans une autre structure. Pour un employé ordinaire, le responsable
           doit appartenir à la même structure. */
        if(!me||(me.structure_id!==lr.structure_id && lr.requester_role!=='responsable'))
          forbidden('Cet employé n’appartient pas à votre structure.');
        nextStatus = decision==='approve' ? 'en_attente_rh' : 'refusee';
      } else if(lr.status==='en_attente_rh'){
        if(session.role!=='rh') forbidden('Validation finale réservée au service RH.');
        nextStatus = decision==='approve' ? 'validee' : 'refusee';
        if(decision==='approve' && lr.deducts_balance){
          const year=Number(lr.start_date.slice(0,4)); const bal=balanceOf(lr.employee_id,year);
          /* pending includes this request; check against remaining after other pendings */
          if(lr.working_days > bal.remaining - (bal.pending - lr.working_days))
            conflict('Solde insuffisant au moment de la validation finale.');
          stmt('UPDATE balances SET used=used+? WHERE employee_id=? AND year=?').run(lr.working_days,lr.employee_id,year);
        }
      } else conflict('Cette demande a déjà été décidée.');
      const r=treatedDocument
        ? stmt(`UPDATE leave_requests SET status=?,refusal_motif=?,updated_at=?,
            treated_document_name=?,treated_document_type=?,treated_document_size=?,
            treated_document_data=?,treated_document_uploaded_at=? WHERE id=? AND status=?`)
          .run(nextStatus,decision==='refuse'?motif:null,now(),treatedDocument.name,treatedDocument.type,
            treatedDocument.size,treatedDocument.dataBase64,now(),id,lr.status)
        : stmt('UPDATE leave_requests SET status=?,refusal_motif=?,updated_at=? WHERE id=? AND status=?')
          .run(nextStatus,decision==='refuse'?motif:null,now(),id,lr.status);
      if(!r.changes) conflict('Cette demande a déjà été décidée.');
      audit(session,decision==='approve'?'validation_conge':'refus_conge','demande_conge',id,
        `${lr.reference} → ${nextStatus}${motif?' — '+motif:''}${treatedDocument?' — document : '+treatedDocument.name:''}`);
      db.exec('COMMIT');
      const empUser=userForEmployee(lr.employee_id);
      notifyUser(empUser,`Votre demande de congé ${lr.reference} : ${nextStatus==='validee'?'validée et traitée — document disponible : '+(treatedDocument?treatedDocument.name:''):nextStatus==='refusee'?'refusée':'en attente de validation du service RH'}.`,'demande_conge',id);
      if(nextStatus==='en_attente_rh') notifyRole('rh',`Demande de congé ${lr.reference} en attente de validation finale.`,'demande_conge',id);
      return sendJson(res,200,{request:stmt(`${leaveSelect} WHERE lr.id=?`).get(id)});
    }catch(e){ try{db.exec('ROLLBACK');}catch{} throw e; }
  }

  /* administrative requests */
  const adminSelect=`SELECT ar.id,ar.reference,ar.employee_id,ar.document_type_id,ar.motif,ar.status,
    ar.refusal_motif,ar.created_at,ar.updated_at,
    ar.treated_document_name,ar.treated_document_type,ar.treated_document_size,ar.treated_document_uploaded_at,
    dt.label AS document_label,e.nom,e.prenom,e.matricule,e.structure_id,s.name AS structure_name
    FROM admin_requests ar JOIN document_types dt ON dt.id=ar.document_type_id
    JOIN employees e ON e.id=ar.employee_id JOIN structures s ON s.id=e.structure_id`;
  if (p==='/api/admin-requests' && m==='GET') {
    let rows=stmt(`${adminSelect} ORDER BY ar.created_at DESC`).all()
      .filter(r=>['administrateur','rh'].includes(session.role)||session.employee_id===r.employee_id);
    const status=url.searchParams.get('status'); if(status) rows=rows.filter(r=>r.status===status);
    return sendJson(res,200,{requests:rows});
  }
  if (p==='/api/admin-requests' && m==='POST') {
    const me=myEmployee(session); if(!me) forbidden('Votre compte n’est lié à aucun dossier employé.');
    requireFields(body,['documentTypeId']);
    const type=stmt('SELECT * FROM document_types WHERE id=? AND active=1').get(Number(body.documentTypeId));
    if(!type) bad('Type de document invalide.');
    const ref=reference('DA');
    const id=Number(stmt(`INSERT INTO admin_requests(reference,employee_id,document_type_id,motif,status,created_at,updated_at)
      VALUES(?,?,?,?,'en_attente',?,?)`).run(ref,me.id,type.id,clean(body.motif,500),now(),now()).lastInsertRowid);
    audit(session,'depot_demande_administrative','demande_administrative',id,`${ref} — ${type.label}`);
    notifyRole('rh',`Nouvelle demande administrative ${ref} (${type.label}) de ${me.prenom} ${me.nom}.`,'demande_administrative',id);
    return sendJson(res,201,{request:stmt(`${adminSelect} WHERE ar.id=?`).get(id)});
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='document' && m==='GET') {
    const row=stmt(`SELECT employee_id,treated_document_name,treated_document_type,treated_document_data
      FROM admin_requests WHERE id=?`).get(Number(seg[2]));
    if(!row) notFound('Demande introuvable.');
    if(!canDownloadDocument(session,row.employee_id)) forbidden('Document réservé à l’employé concerné, au service RH et à l’administrateur.');
    if(!row.treated_document_data) notFound('Aucun document joint à cette demande.');
    return sendDocument(res,row);
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='process' && m==='POST') {
    requireRole(session,['rh']);
    const id=Number(seg[2]), status=body.status, motif=clean(body.motif,500);
    if(!['en_cours','traitee','refusee'].includes(status)) bad('État invalide.');
    if(status==='refusee'&&!motif) bad('Le motif de refus est obligatoire.');
    const ar=stmt(`${adminSelect} WHERE ar.id=?`).get(id); if(!ar) notFound();
    if(session.employee_id===ar.employee_id) forbidden('Vous ne pouvez pas traiter votre propre demande.');
    const allowed={en_attente:['en_cours','traitee','refusee'],en_cours:['traitee','refusee']};
    if(!(allowed[ar.status]||[]).includes(status)) conflict('Transition d’état non autorisée.');
    const treatedDocument=validateDocument(body.document, status==='traitee');
    const r=treatedDocument
      ? stmt(`UPDATE admin_requests SET status=?,refusal_motif=?,updated_at=?,
          treated_document_name=?,treated_document_type=?,treated_document_size=?,
          treated_document_data=?,treated_document_uploaded_at=? WHERE id=? AND status=?`)
        .run(status,status==='refusee'?motif:null,now(),treatedDocument.name,treatedDocument.type,
          treatedDocument.size,treatedDocument.dataBase64,now(),id,ar.status)
      : stmt('UPDATE admin_requests SET status=?,refusal_motif=?,updated_at=? WHERE id=? AND status=?')
        .run(status,status==='refusee'?motif:null,now(),id,ar.status);
    if(!r.changes) conflict('Cette demande a déjà été traitée.');
    audit(session,'traitement_demande_administrative','demande_administrative',id,`${ar.reference} → ${status}${motif?' — '+motif:''}${treatedDocument?' — document : '+treatedDocument.name:''}`);
    notifyUser(userForEmployee(ar.employee_id),`Votre demande ${ar.reference} (${ar.document_label}) : ${status}${treatedDocument?' — document disponible : '+treatedDocument.name:''}.`,'demande_administrative',id);
    return sendJson(res,200,{request:stmt(`${adminSelect} WHERE ar.id=?`).get(id)});
  }
  if (seg[1]==='admin-requests' && seg[2] && seg[3]==='cancel' && m==='POST') {
    const id=Number(seg[2]); const ar=stmt(`${adminSelect} WHERE ar.id=?`).get(id); if(!ar) notFound();
    if(session.employee_id!==ar.employee_id) forbidden();
    if(ar.status!=='en_attente') conflict('Seule une demande en attente peut être annulée.');
    stmt("UPDATE admin_requests SET status='annulee',updated_at=? WHERE id=?").run(now(),id);
    audit(session,'annulation_demande_administrative','demande_administrative',id,ar.reference);
    return sendJson(res,200,{ok:true});
  }

  /* types & settings */
  if (p==='/api/leave-types' && m==='POST') { requireRole(session,['administrateur','rh']); requireFields(body,['label']);
    try{ const id=Number(stmt('INSERT INTO leave_types(label,deducts_balance) VALUES(?,?)')
      .run(clean(body.label,100),body.deductsBalance===false?0:1).lastInsertRowid);
      audit(session,'creation','type_conge',id,clean(body.label,100));
      return sendJson(res,201,{id}); }catch(e){ if(String(e.message).includes('UNIQUE')) conflict('Type déjà existant.'); throw e; } }
  if (p==='/api/document-types' && m==='POST') { requireRole(session,['administrateur','rh']); requireFields(body,['label']);
    try{ const id=Number(stmt('INSERT INTO document_types(label) VALUES(?)').run(clean(body.label,150)).lastInsertRowid);
      audit(session,'creation','type_document',id,clean(body.label,150));
      return sendJson(res,201,{id}); }catch(e){ if(String(e.message).includes('UNIQUE')) conflict('Type déjà existant.'); throw e; } }
  if (p==='/api/settings' && m==='PUT') { requireRole(session,['administrateur']);
    const days=Number(body.annualLeaveDays);
    if(!Number.isFinite(days)||days<0||days>366) bad('Nombre de jours annuel invalide.');
    setSetting('annual_leave_days',days);
    audit(session,'modification_parametres','parametres',null,`annual_leave_days=${days}`);
    return sendJson(res,200,{settings:{annualLeaveDays:days}}); }

  /* notifications & audit */
  if (p==='/api/notifications' && m==='GET')
    return sendJson(res,200,{notifications:stmt('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(session.id)});
  if (p==='/api/notifications/read-all' && m==='POST') {
    stmt('UPDATE notifications SET is_read=1 WHERE user_id=?').run(session.id);
    return sendJson(res,200,{ok:true}); }
  if (seg[1]==='notifications' && seg[2] && seg[3]==='read' && m==='POST') {
    stmt('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?').run(Number(seg[2]),session.id);
    return sendJson(res,200,{ok:true}); }
  if (p==='/api/audit' && m==='GET') { requireRole(session,['administrateur','rh']);
    return sendJson(res,200,{entries:stmt('SELECT * FROM audit_log ORDER BY created_at DESC,id DESC LIMIT 300').all()}); }

  notFound('Route API introuvable.');
}

const STATIC = { '/':'index.html', '/index.html':'index.html', '/css/styles.css':'css/styles.css', '/js/app.js':'js/app.js' };
const server=http.createServer(async(req,res)=>{
  securityHeaders(res);
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')) return await api(req,res,url);
    const file=STATIC[url.pathname];
    if(!file || !['GET','HEAD'].includes(req.method)){ res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}); return res.end('Introuvable'); }
    const full=path.join(ROOT,file);
    const data=fs.readFileSync(full);
    res.writeHead(200,{'Content-Type':MIME[path.extname(full)]||'application/octet-stream','Cache-Control':'no-cache','Content-Length':data.length});
    res.end(req.method==='HEAD' ? undefined : data);
  }catch(e){
    const status=e instanceof HttpError?e.status:500;
    if(status>=500) console.error(e);
    if(!res.headersSent) sendJson(res,status,{error:status>=500?'Erreur interne du serveur.':e.message});
  }
});
if(require.main===module){
  server.listen(PORT,HOST,()=>console.log(`Gestion du Personnel — IEPP Groupe 15 (version de production) : http://${HOST}:${PORT} — base : ${DB_PATH}`));
}
module.exports={server,db};
