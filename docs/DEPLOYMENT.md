# Déploiement — Gestion du Personnel — IEPP Groupe 15

Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.

Version de production. Le déploiement et l’usage avec de vraies données du
personnel relèvent de la responsabilité et de l’approbation de l’IEPP Groupe 15 /
de l’organisme utilisateur : hébergement privé, HTTPS et sauvegardes requis.

## Recommandation principale : réseau interne

Les données du personnel sont sensibles. L’hébergement recommandé est un serveur **sur le
réseau interne de l’IEPP Groupe 15 / de l’organisme utilisateur**, accessible uniquement
aux employés concernés, derrière son pare-feu. C’est aussi le modèle prévu par le cahier des charges
(application accessible depuis un navigateur, sur le réseau interne).

## Option A — Docker (recommandée)

```bash
docker compose up -d --build
# http://<serveur-interne>:3000
# Optionnel, avant le premier démarrage uniquement : surcharger les
# identifiants de Prof via ADMIN_IDENTIFIANT / ADMIN_PASSWORD (secrets).
```

La base SQLite vit dans le volume Docker `gp-iepp-data` et survit aux redémarrages.

## Option B — Node.js direct

Prérequis : Node.js ≥ 22.5 sur le serveur.

```bash
export DB_PATH="/var/lib/gestion-personnel-iepp-groupe-15/base.sqlite"
# Optionnel, avant le premier démarrage uniquement :
# export ADMIN_IDENTIFIANT="prof" ADMIN_PASSWORD="un-mot-de-passe-secret-12-min"
node server/server.js
```

Pour un service permanent, utiliser systemd (Linux) ou le gestionnaire de services de
l’organisme, avec redémarrage automatique et un utilisateur système dédié sans privilèges.


## HTTPS

Dès qu’il y a de vraies données, le HTTPS est obligatoire. Placer l’application derrière un
reverse-proxy de l’organisme (Nginx, Caddy, Apache) qui termine le TLS avec un certificat
valide (interne ou public) et transmet `X-Forwarded-Proto: https` (le cookie de session
devient alors `Secure`). Ne pas exposer le port 3000 directement à Internet.

## Premier démarrage

1. Optionnel, avant le premier démarrage : définir secrètement `ADMIN_IDENTIFIANT` /
   `ADMIN_PASSWORD` (≥ 12 caractères) pour surcharger les identifiants initiaux de Prof.
2. Démarrer sur une base vide : l’effectif initial IEPP Groupe 15 est créé une seule fois
   (structure, 6 dossiers G15-001 à G15-006, 7 comptes, demandes pré-créées de janvier 2027).
   Une base déjà utilisée n’est jamais réinjectée ni modifiée par ce mécanisme.
3. Prof se connecte (`prof` / mot de passe initial) et change immédiatement son mot de passe
   (changement forcé, 12 caractères minimum, accès bloqué avant).
4. Remettre chaque mot de passe initial **en main propre** à son titulaire (2 RH, 4 employés) ;
   chacun le change dès sa première connexion. Ces mots de passe figurent dans le code source
   (donc dans le ZIP) uniquement comme identifiants de première connexion : ne pas diffuser
   le ZIP au-delà des personnes concernées avant ces changements.
5. Le service RH complète les dossiers (coordonnées laissées vides) et ajuste les soldes si besoin.
6. Vérifier `GET /api/health` : `{"ok":true,"mode":"production","adminConfigured":true}`.

Changer `ADMIN_IDENTIFIANT` / `ADMIN_PASSWORD` après le premier démarrage ne modifie pas
les comptes existants : utiliser « Mon compte → Changer mon mot de passe » dans l’application,
ou la réinitialisation par l’administrateur (qui force aussi un changement à la connexion suivante).

## Sauvegardes

```bash
./scripts/backup.sh   # copie horodatée dans ./backups, conservation 30 jours
```

- Planifier quotidiennement (cron / planificateur), copier les sauvegardes **hors du serveur**.
- Tester régulièrement une restauration complète sur une machine de test.
- Avec Docker, sauvegarder aussi le volume `gp-iepp-data`.

## Mise à jour

Sauvegarder la base, remplacer le code, redémarrer. Les tables sont créées si absentes ;
aucune migration manuelle pour les versions mineures. Vérifier `/api/health` et un parcours
complet (demande → service RH) après chaque mise à jour.

## Responsabilité de mise en service

Le déploiement et l’usage avec de vraies données du personnel relèvent de la
responsabilité et de l’approbation de l’IEPP Groupe 15 / de l’organisme
utilisateur : hébergement privé, HTTPS, règles métier confirmées (types de congé,
jours ouvrables, soldes), migration contrôlée des dossiers, audit de sécurité,
politique de sauvegarde et formation. Voir `docs/SECURITY.md`.
