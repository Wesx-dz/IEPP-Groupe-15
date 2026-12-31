# Gestion du Personnel — IEPP Groupe 15

**Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi** · تسيير الموظفين

Version de production. Le déploiement et l’usage avec de vraies données du
personnel relèvent de la responsabilité et de l’approbation de l’IEPP Groupe 15 /
de l’organisme utilisateur : hébergement privé, HTTPS et sauvegardes requis.

Application web complète de gestion du personnel : dossiers des employés, demandes de congé
avec contrôle automatique du solde et validation par le service RH (avec étape responsable
si un responsable est désigné dans la structure), demandes administratives, notifications
et journal d’audit.

## Effectif initial (premier démarrage)

Au premier démarrage sur une base vide, l’application crée une seule fois l’effectif
IEPP Groupe 15 : la structure « IEPP — Groupe 15 », 6 dossiers (matricules G15-001 à
G15-006) et 7 comptes prêts à l’emploi, avec des demandes de congé et administratives
pré-créées (janvier 2027, références CG-2027-… / DA-2027-…), leurs notifications et le
journal d’audit correspondant. Aucune donnée personnelle (date de naissance, téléphone,
e-mail, adresse) n’est inventée pour ces personnes : ces champs restent vides et
modifiables dans les dossiers.

| Nom | Rôle | Identifiant | Mot de passe initial |
|---|---|---|---|
| Prof | Administrateur | `prof` | `Admin@2026` |
| BOURAHLA MONCIF SALAH EDDINE | Service RH | `bourahla.moncif` | `Rh@2026` |
| MAHSAH FAIZ ADLENE | Service RH | `mahsah.faiz` | `Rh@2026` |
| TAHI AIMEN | Employé | `tahi.aimen` | `Employe@2026` |
| RABAHALLAH IMAD EDDINE | Employé | `rabahallah.imad` | `Employe@2026` |
| GUERNINE ACHREF | Employé | `guernine.achref` | `Employe@2026` |
| ALLALI RIAD | Employé | `allali.riad` | `Employe@2026` |

**Sécurité des mots de passe initiaux** : ce sont des identifiants de première connexion
uniquement. Ils figurent dans ce code source (et donc dans le ZIP livré) uniquement à ce
titre. Chaque mot de passe initial doit être remis **en main propre** à son titulaire, qui
doit le changer **immédiatement** à sa première connexion : le changement est forcé
(12 caractères minimum) et l’accès à l’application reste bloqué tant qu’il n’est pas fait.
Ne diffusez pas le ZIP ni cette liste au-delà des personnes concernées avant ces changements.

## Rôles

| Rôle | Droits |
|---|---|
| **Employé** | Son dossier (lecture), son solde, ses demandes de congé et de documents, suivi et notifications |
| **Responsable hiérarchique** (rôle disponible pour les comptes futurs ; aucun dans l’effectif initial) | Si un responsable existe dans la structure, première validation des congés de **sa structure** avant le service RH (jamais sa propre demande) |
| **Service RH** | Validation des congés (l’un ou l’autre des deux RH, jamais sa propre demande), dossiers du personnel, soldes, traitement des documents |
| **Administrateur** | Comptes, rôles, structures, paramètres |

Les droits sont appliqués **côté serveur** sur chaque requête, pas seulement masqués dans l’interface.

## Règles métier

- Jours ouvrables : vendredi et samedi exclus (**à confirmer selon le règlement intérieur de l’IEPP Groupe 15**).
- Contrôle du solde et des chevauchements avant l’envoi d’une demande ; les demandes en cours
  réservent leur solde.
- Circuit de congé : employé → service RH. Si un responsable est désigné dans la structure,
  il valide en première étape avant le service RH.
- Le solde n’est diminué qu’**après la validation du service RH**, exactement une fois
  (transaction + rejet des doubles décisions).
- **Traitement par le service RH** : pour terminer une demande de congé ou une
  demande administrative, le RH joint le document remis à l’employé
  (PDF, JPG ou PNG, 2 Mo maximum, format vérifié côté serveur) puis clique
  sur **Traiter**. Sans document, le traitement est refusé. Le document est
  stocké en base, lié à la demande ; l’employé concerné, le service RH et
  l’administrateur peuvent le télécharger (les autres employés : accès refusé).
  Le refus d’une demande reste motivé, sans document obligatoire.
- Tout refus exige un motif, visible par l’employé.
- Demandes administratives : en attente → en cours → traitée, ou refusée avec motif.
- Chaque décision et modification sensible est journalisée (auteur, date, détails).

## Prérequis

- Node.js **≥ 22.5** (utilise `node:sqlite`). Zéro dépendance externe : aucun `npm install` requis.

## Démarrage local

```bash
npm start
# Ouvrir http://localhost:3000, se connecter en Prof (prof / Admin@2026)
# et changer immédiatement le mot de passe initial.
```

Au premier démarrage sur une base vide, l’effectif initial ci-dessus est créé une seule
fois (jamais réinjecté ensuite ; une base déjà utilisée n’est jamais modifiée par ce
mécanisme). Le déployeur peut surcharger les identifiants de Prof en définissant
secrètement `ADMIN_IDENTIFIANT` / `ADMIN_PASSWORD` (12 caractères minimum) avant le
premier démarrage ; le changement forcé à la première connexion s’applique aussi dans ce cas.


## Variables d’environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port d’écoute |
| `HOST` | `0.0.0.0` | Interface d’écoute |
| `DB_PATH` | `./data/gestion-personnel-iepp-groupe-15.sqlite` | Fichier de base SQLite |
| `ADMIN_IDENTIFIANT` | `prof` | Surcharge optionnelle de l’identifiant de Prof (premier démarrage uniquement) |
| `ADMIN_PASSWORD` | `Admin@2026` | Surcharge optionnelle du mot de passe initial de Prof (≥ 12 caractères, secret, premier démarrage uniquement) |

## Tests

```bash
npm test
```

Vérifications de bout en bout sur base temporaire : effectif initial exact (7 comptes,
6 dossiers, champs personnels vides), connexion par identifiant + mot de passe uniquement,
changement forcé du mot de passe initial avec blocage, demandes pré-créées et soldes
cohérents, circuit employé → service RH (et deux étapes si un responsable est ajouté),
solde (dépassement, chevauchement, déduction unique), refus motivé, cycle documentaire,
notifications, audit, persistance et non-réinjection après redémarrage, surcharge
`ADMIN_IDENTIFIANT` / `ADMIN_PASSWORD`.

## Structure du projet

```
server/server.js        Serveur HTTP + API REST + base SQLite (node:sqlite)
worker/index.js         Édition Cloudflare gratuite (Worker + D1), même API REST
wrangler.jsonc          Configuration Cloudflare (Worker, assets, base D1)
index.html              Interface (français, inchangée entre les deux éditions)
css/styles.css          Design formel original
js/app.js               Application frontale
tests/e2e.test.js       Tests de bout en bout (édition Node)
tests/cloudflare.test.mjs  Tests de l'édition Cloudflare (D1 simulé)
docs/                   Déploiement et sécurité
scripts/backup.sh       Sauvegarde horodatée de la base
Dockerfile, docker-compose.yml
```

## Déploiement gratuit sur Cloudflare (tout le monde peut se connecter)

Édition **Worker + assets statiques + D1** (plan gratuit), comme Mouwatana DZ :
guide pas à pas dans [`docs/CLOUDFLARE_DEPLOY.md`](docs/CLOUDFLARE_DEPLOY.md).
Différences avec l’édition Node : le mot de passe de Prof vient uniquement du
secret Cloudflare `ADMIN_PASSWORD` (jamais dans le code ni GitHub), et chaque
RH/employé a un mot de passe initial **unique** (seules les empreintes PBKDF2
sont dans le code), remis en main propre et changé à la première connexion.

## Déploiement et sécurité

Voir [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) et [`docs/SECURITY.md`](docs/SECURITY.md).
En résumé : hébergement **privé, sur le réseau interne de l’IEPP Groupe 15 /
de l’organisme utilisateur**, HTTPS obligatoire dès qu’il y a de vraies données,
sauvegardes planifiées et testées, déploiement sous la responsabilité et avec
l’approbation de l’IEPP Groupe 15 / de l’organisme utilisateur.

## Sauvegarde

```bash
./scripts/backup.sh        # copie horodatée dans ./backups (conservation 30 jours)
```

## Mise en service

1. Approbation et désignation d’un responsable du traitement par l’IEPP Groupe 15 /
   l’organisme utilisateur.
2. Hébergement privé (réseau interne ou hébergeur approuvé), HTTPS, accès réseau restreint.
3. Confirmation des règles réelles : types de congé, jours ouvrables, acquisition des soldes,
   documents administratifs.
4. Remise en main propre des mots de passe initiaux et changement immédiat par chaque
   titulaire ; complétion des dossiers (coordonnées) par le service RH ; migration
   contrôlée des dossiers existants le cas échéant.
5. Audit de sécurité / test d’intrusion, politique de mots de passe et de sauvegarde
   (sauvegardes chiffrées hors serveur, restauration testée), formation des utilisateurs.
