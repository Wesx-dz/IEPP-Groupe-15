# Sécurité — Gestion du Personnel — IEPP Groupe 15

Application de gestion du personnel — IEPP, Groupe 15 · réalisée par Wassin Tahi.

Version de production. Le déploiement et l’usage avec de vraies données du
personnel relèvent de la responsabilité et de l’approbation de l’IEPP Groupe 15 /
de l’organisme utilisateur : hébergement privé, HTTPS et sauvegardes requis.

## Mesures intégrées

- **Connexion par identifiant + mot de passe uniquement** : aucune liste de comptes, aucun
  sélecteur de rôle, aucun accès en un clic dans l’interface.
- **Mots de passe** hachés avec scrypt (sel aléatoire par compte), jamais stockés ni affichés en clair.
  Minimum 12 caractères pour tout nouveau mot de passe.
  L’effectif initial (7 comptes) est créé au premier démarrage avec des mots de passe
  initiaux partagés, présents dans le code source (donc dans le ZIP livré) uniquement comme
  identifiants de première connexion. **Changement forcé** à la première connexion pour
  chaque compte (12 caractères minimum, différent du mot de passe initial) : l’accès à
  l’application est bloqué côté serveur tant qu’il n’est pas fait. Les mots de passe
  initiaux doivent être remis en main propre et le ZIP ne doit pas être diffusé au-delà
  des personnes concernées avant ces changements. Le déployeur peut surcharger ceux de
  Prof via `ADMIN_IDENTIFIANT` / `ADMIN_PASSWORD` secrets avant le premier démarrage.
  Tout compte créé ou réinitialisé par l’administrateur est aussi soumis au changement forcé.
- **Sessions** par cookie `HttpOnly`, `SameSite=Lax`, `Secure` derrière HTTPS ; jeton de session
  stocké haché (SHA-256) en base, expiration 7 jours, révocation à la déconnexion et lors
  d’une réinitialisation par l’administrateur.
- **CSRF** : jeton obligatoire (`X-CSRF-Token`) sur toutes les requêtes de modification.
- **Limitation de débit** sur la connexion : 10 échecs / 15 minutes par adresse IP.
- **Autorisation côté serveur** sur chaque route : un employé ne voit que son dossier et ses
  demandes ; les congés sont validés par le service RH (l’un ou l’autre des deux RH),
  avec une première étape responsable uniquement si un responsable existe dans la structure ;
  personne ne décide sur sa propre demande, et la validation RH ne peut pas précéder
  celle du responsable quand elle s’applique.
- **Intégrité des soldes** : contrôles solde/chevauchement à l’envoi, réservation des demandes
  en cours, déduction transactionnelle exactement une fois après validation finale, doubles
  décisions rejetées.
- **Journal d’audit** : auteur, date, action et détails pour chaque décision et modification sensible.
- **Requêtes SQL paramétrées** partout (aucune concaténation de saisie utilisateur).
- **En-têtes de sécurité** : CSP stricte, `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`. Le code serveur n’est jamais servi statiquement.
- **Validation des entrées** : champs obligatoires, dates, rôles, longueurs maximales.
- **Effectif initial contrôlé** : créé une seule fois sur une base vide (jamais réinjecté
  dans une base utilisée), sans aucune donnée personnelle inventée (naissance, téléphone,
  e-mail, adresse laissés vides), demandes pré-créées cohérentes avec les soldes.

## Responsabilités de l’IEPP Groupe 15 / de l’organisme utilisateur

- Approbation du déploiement et de l’usage avec de vraies données ; désignation d’un responsable du traitement
  des données personnelles et information des employés.
- Hébergement sur réseau interne, HTTPS, pare-feu, accès administrateur restreint au serveur.
- Secrets (`ADMIN_PASSWORD`, etc.) dans le gestionnaire de secrets de l’organisme, jamais
  dans Git ou un fichier partagé. Vérifier que chaque titulaire a bien changé son mot de
  passe initial (l’administrateur voit les comptes encore en attente de changement).
- Sauvegardes chiffrées, hors serveur, restauration testée ; politique de conservation.
- Comptes nominatifs uniquement, désactivation immédiate des comptes des personnes parties,
  revue périodique des rôles (surtout RH et administrateur).
- Audit de sécurité / test d’intrusion avant la mise en service, puis à chaque
  évolution majeure. Mises à jour Node.js suivies.

## Limites connues

- Pas d’authentification à deux facteurs, pas d’intégration annuaire (LDAP/SSO) : à étudier
  avec la direction informatique de l’organisme avant déploiement.
- Notifications internes à l’application uniquement (pas d’e-mail/SMS).
- Règles par défaut (jours ouvrables vendredi/samedi exclus, 30 jours annuels, types de
  congé/documents) à confirmer et ajuster selon le règlement intérieur de l’IEPP Groupe 15.
- SQLite convient à une structure unique ; une montée en charge nationale
  demanderait une base client-serveur et une revue d’architecture.
