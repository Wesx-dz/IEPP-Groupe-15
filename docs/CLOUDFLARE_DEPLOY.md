# Déploiement gratuit sur Cloudflare — Gestion du Personnel, IEPP Groupe 15

Édition **Worker + assets statiques + D1** (plan gratuit Cloudflare), comme
Mouwatana DZ. Une fois déployée, tout le monde peut se connecter depuis
n’importe quel téléphone ou ordinateur avec son identifiant et son mot de passe.

Adresse prévue (si ton sous-domaine workers.dev est toujours `wesx-dz`) :

```
https://gestion-personnel-iepp-groupe-15.wesx-dz.workers.dev/
```

> ⚠️ **Adresse publique** : n’importe qui peut ouvrir la page de connexion
> (mais seuls les 7 comptes peuvent entrer). Les mots de passe initiaux sont
> **uniques par personne**, remis en main propre, et chacun doit le changer à
> sa première connexion. N’ajoute pas de données sensibles du personnel
> au-delà de l’effectif initial tant que l’IEPP n’a pas approuvé l’application
> et son hébergement privé.

## Étape 1 — Mettre le code sur GitHub

1. Crée un nouveau dépôt GitHub, par exemple `gestion-personnel-iepp-groupe-15`
   (**privé** de préférence).
2. Envoie-y tout le contenu du ZIP (décompressé), y compris `worker/`,
   `wrangler.jsonc`, `index.html`, `css/`, `js/`, `_headers`, `docs/`.
3. Ne mets **jamais** de mot de passe dans GitHub.

## Étape 2 — Créer la base de données D1

1. Ouvre [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages**
   → **D1 SQL Database** → **Create database**.
2. Nom exact : `gestion-personnel-db`
3. Après création, copie le **Database ID** affiché sur la page de la base
   (une longue suite de chiffres et de lettres).

## Étape 3 — Coller le Database ID dans wrangler.jsonc

Dans GitHub, ouvre `wrangler.jsonc`, clique sur le crayon (modifier), et
remplace :

```
"database_id": "REMPLACE_PAR_TON_DATABASE_ID"
```

par ton vrai ID, par exemple :

```
"database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

Vérifie aussi que le nom du projet est bien :

```
"name": "gestion-personnel-iepp-groupe-15"
```

Enregistre (Commit changes). Ne touche pas au reste du fichier, et ne mets
**aucun mot de passe** dedans.

## Étape 4 — Créer le projet Worker connecté au dépôt

1. Cloudflare → **Workers & Pages** → **Create** → **Workers** →
   **Import a repository** (connecter GitHub si demandé).
2. Choisis le dépôt `gestion-personnel-iepp-groupe-15`.
3. Réglages de build exacts :

   | Champ | Valeur |
   |---|---|
   | Project name | `gestion-personnel-iepp-groupe-15` |
   | Root directory | *(vide)* |
   | Build command | `mkdir -p dist && cp index.html dist/ && cp -r css js dist/ && (cp _headers dist/ 2>/dev/null \|\| true)` |
   | Deploy command | `npx wrangler deploy` |
   | Version command | `npx wrangler versions upload` |

4. Lance le premier déploiement et attends qu’il soit vert.

## Étape 5 — Définir le secret ADMIN_PASSWORD (mot de passe de Prof)

C’est **toi** qui choisis le mot de passe de Prof. Il ne doit exister que dans
Cloudflare, jamais dans GitHub ni dans un message.

1. Ouvre ton Worker `gestion-personnel-iepp-groupe-15` → **Settings** →
   **Variables and secrets** → **Add**.
2. Type : **Secret**. Nom exact : `ADMIN_PASSWORD`
3. Valeur : un mot de passe de **12 caractères minimum**, que toi seule connais.
4. Enregistre, puis **redéploie** (Deployments → Retry deployment, ou pousse un
   petit changement sur GitHub).

> Sans ce secret, l’application ne crée aucun compte : c’est volontaire.
> L’identifiant de Prof est `prof` (variable `ADMIN_IDENTIFIANT` déjà dans
> `wrangler.jsonc`).

## Étape 6 — Vérifier

1. Ouvre : `https://gestion-personnel-iepp-groupe-15.wesx-dz.workers.dev/api/health`
   Tu dois voir `"ok":true` et `"adminConfigured":true`.
   Si `adminConfigured` est `false` : le secret `ADMIN_PASSWORD` n’est pas
   encore pris en compte → vérifie l’étape 5 et redéploie.
2. Ouvre l’adresse principale, connecte-toi avec `prof` + ton mot de passe
   secret. L’application te demandera de **changer ce mot de passe** tout de
   suite (12 caractères minimum) : fais-le.
3. Vérifie les dossiers (Personnel), les congés et les demandes pré-créées.

## Étape 7 — Donner leurs accès aux 6 autres personnes

Chaque personne a un mot de passe initial **unique**, que Muse te donne en
privé. Donne à chacun **uniquement le sien**, en main propre (pas la liste
complète, pas dans un groupe). À leur première connexion, ils devront le
changer immédiatement.

| Nom | Identifiant |
|---|---|
| BOURAHLA MONCIF SALAH EDDINE (RH) | `bourahla.moncif` |
| MAHSAH FAIZ ADLENE (RH) | `mahsah.faiz` |
| TAHI AIMEN | `tahi.aimen` |
| RABAHALLAH IMAD EDDINE | `rabahallah.imad` |
| GUERNINE ACHREF | `guernine.achref` |
| ALLALI RIAD | `allali.riad` |

## En cas de problème

- **Page blanche / erreur de build** : vérifie le Build command de l’étape 4
  (copie exacte) et que `index.html`, `css/`, `js/` sont à la racine du dépôt.
- **`adminConfigured:false`** : secret `ADMIN_PASSWORD` absent, trop court
  (moins de 12 caractères), ou déploiement pas relancé après l’ajout.
- **Erreur de base de données** : vérifie que le binding s’appelle exactement
  `DB`, que la base s’appelle `gestion-personnel-db`, et que le
  `database_id` dans `wrangler.jsonc` est le bon.
- **Mot de passe initial perdu avant première connexion** : Prof peut définir
  un nouveau mot de passe initial dans **Comptes et rôles → Modifier**
  (le titulaire devra le changer à la connexion).

## Notes

- Plan gratuit : largement suffisant pour le Groupe 15 (7 comptes).
- La base D1 se crée et se remplit toute seule au premier accès
  (effectif initial + demandes pré-créées), une seule fois.
- Pour de vraies données sensibles du personnel, l’approbation de l’IEPP et
  un hébergement privé restent nécessaires (voir `docs/SECURITY.md`).

## Mise à jour d'un déploiement existant

Remplace dans GitHub les fichiers modifiés (au minimum `index.html`,
`css/styles.css`, `js/app.js`, `worker/index.js`), puis commit : Cloudflare
redéploie automatiquement. La base D1 existante est conservée telle quelle :
les nouvelles colonnes (document de traitement) sont ajoutées automatiquement
au premier accès, sans effacer ni réinjecter les comptes et demandes existants.
Ne touche pas à `wrangler.jsonc` (ton `database_id` y est déjà).
