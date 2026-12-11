# KitchenPulse — consignes pour l'agent de code

## Le projet
Application de gestion de restaurant (commande, cuisine, service, caisse), **multi-restaurants** et
**« local d'abord »** : le restaurant doit fonctionner sans internet, grâce à un serveur local qui
se synchronise plus tard avec un serveur central. Le même code tourne aux deux endroits.
Documents de référence : `KitchenPulse_Audit_et_Plan_de_Refonte` et `Addendum1_Architecture_Local_Dabord`.

## Dossiers
- `api/` : **le nouveau backend (TypeScript)**. C'est là qu'on travaille.
- `backend/` et `frontend/` : ancienne version (Node/MySQL/React). **Ne pas modifier** sauf demande explicite.
  Le frontend sera adapté plus tard au nouveau backend.

## Environnement
- Windows, PowerShell, VS Code. Node récent, TypeScript, Express 5, zod 4, pg (SQL explicite, pas d'ORM).
- PostgreSQL dans Docker : conteneur `kp-postgres`, port **5433** sur la machine. API sur le port **3002**.
- Base de développement `kitchenpulse`, base de test `kitchenpulse_test` (les tests ne tournent QUE dessus).
- Commandes (dans `api/`) : `npm run dev`, `npm run typecheck`, `npm test`, `npm run migrate`.
  Migrer la base de test : `npm test`, qui appelle `runMigrations`
  (les connexions test sont lues dans `TEST_APP_DATABASE_URL` et `TEST_DATABASE_URL`).
- Les versions de TypeScript, zod, Express sont très récentes : en cas de doute sur une API,
  lire les types dans `node_modules` plutôt que de deviner.

### Connexions PostgreSQL
- `DATABASE_URL` : connexion de l'application, utilisée par `src/db.ts` ; le rôle runtime est `kp_app`.
- `MIGRATION_DATABASE_URL` : connexion du propriétaire des tables, facultative (par défaut `DATABASE_URL`),
  utilisée **uniquement** par `src/migrate.ts`. Les migrations restent append-only.
- `APP_DB_PASSWORD` : mot de passe facultatif appliqué à `kp_app` à la fin des migrations avec
  `ALTER ROLE kp_app WITH LOGIN PASSWORD <valeur échappée par client.escapeLiteral>` ; jamais journalisé.
- En test (`NODE_ENV=test`) : `DATABASE_URL` vient de `TEST_APP_DATABASE_URL`, `MIGRATION_DATABASE_URL`
  vient de `TEST_DATABASE_URL`. `TEST_APP_DATABASE_URL` est obligatoire ; aucun repli silencieux
  sur le propriétaire. `TEST_DATABASE_URL` fournit la connexion propriétaire de test.
- Dans `tests/helpers.ts`, les fixtures de données utilisent `ownerPool` (propriétaire) ; les appels
  d'API utilisent `appPool` (`DATABASE_URL`, `kp_app`). La suite complète tourne sous `kp_app`.

## Architecture (décisions déjà prises, ne pas les remettre en cause)
- **Un compte global** (`users`) + une **adhésion par restaurant** (`memberships`, rôle local :
  owner, manager, waiter, cook, customer). Le rôle n'est JAMAIS dans le jeton : il est lu en base à chaque requête.
- **Toutes les routes d'un restaurant** : `/api/v1/r/:slug/...`, avec les middlewares `authenticate`,
  `resolveTenant` (charge le restaurant par son slug, sans filtrer sur le statut) puis `requireRole(...)`.
Visibilité selon le statut : `active` → accessible selon le rôle ; `draft` et `pending_review` → uniquement
les membres (le propriétaire et le gérant configurent avant l'activation) ; `suspended` et `closed` → 404 pour
tous sauf le `platform_admin` ; slug inconnu ou supprimé → 404 ; non-membre d'un restaurant non actif → 404
(on ne révèle pas son existence) ; non-membre d'un restaurant actif sur une route du personnel → 403.
`requireRole(...)`.
- Toute table propre à un restaurant porte `restaurant_id` ; les références entre tables utilisent des
  **clés étrangères composites** `(restaurant_id, id)`. Toute requête métier passe par `withTenant(restaurantId, fn)`
  (transaction + `set_config('app.restaurant_id', ..., true)`), requis par la sécurité par ligne (RLS).
- Argent : **entiers en XAF** (pas de décimaux), colonnes `*_xaf`. Identifiants : UUID. Dates : `timestamptz` (UTC).
- Le total d'une commande est calculé **une seule fois côté serveur** à partir des prix en base,
  prix figés sur chaque ligne. Pas de triggers pour la logique métier (c'est ce qui avait causé un bug de total triplé).
- Machine à états des commandes : received → preparing → ready → served → closed, et cancelled depuis
  received ou preparing. Chaque transition vérifie le rôle autorisé. Une commande terminée ne change plus.
- Paiement : créé `pending` avec le montant lu en base (jamais celui du client) ; confirmé par le personnel ;
  idempotent (clé d'idempotence) ; jamais « réussi » sans confirmation.
- Mode de service par commande : `dine_in` (table obligatoire, via le jeton du QR code), `takeaway`, `delivery`.
  On peut **commander sans compte** (nom + jeton de suivi imprévisible `track_token`).
- Temps réel (Socket.io) : salles préfixées `r:{restaurantId}:kitchen|floor`, `o:{orderId}`, `u:{userId}`.
  Les événements ne portent presque aucune donnée : la base est la source de vérité.
- Synchronisation future : les tables ont `version`, `updated_at`, `deleted_at` (suppression douce) et il existe
  `sync_outbox`. Ne pas supprimer ces colonnes.

## Règles de sécurité (non négociables)
- Ne JAMAIS lire, afficher ni écrire dans un fichier `.env`. Aucun secret dans le code ni dans les journaux.
- Toute entrée est validée par un schéma zod. Requêtes SQL toujours paramétrées (`$1`, `$2`), jamais de concaténation.
- Chaque nouvelle route déclare explicitement son niveau d'accès. Les erreurs 500 ne renvoient aucun détail interne.
- Chaque nouvelle route liée à un restaurant reçoit un **test d'isolation** : un utilisateur du restaurant A
  ne peut ni lire ni modifier les données du restaurant B (réponse 403 ou 404).
- Toute nouvelle route d'un restaurant doit être enregistrée dans `tenantRoutes` ; le test d'isolation doit rester vert.
- Toute modification d'accès à une route exige de modifier consciemment `EXPECTED_POLICY` (dans `api/tests/policy.test.ts`, table écrite à la main, indépendante du registre).
- Niveaux d'accès des routes d'un restaurant : `public` (sans jeton ; le modificateur `optional` ajoute une authentification facultative — un en-tête `Authorization` présent mais invalide donne 401, jamais ignoré en silence), `authenticated` (utilisateur connecté, sans adhésion requise, ex. `GET /orders/mine` qui ne renvoie que ses propres commandes), ou liste explicite de rôles locaux.
- Paiement : le montant vient toujours de `orders.total_xaf` en base, jamais du corps de la requête (un champ `amount`/`amountXaf` est rejeté par zod strict) ; un paiement n'est `succeeded` que par confirmation du personnel, après revérification du montant dans la transaction.
- Ne jamais afficher d'informations différentes selon qu'un compte existe ou non (connexion, inscription).

### Sécurité par ligne PostgreSQL (RLS)
- Migration append-only `api/migrations/007_rls.sql`. Le rôle `kp_app` est créé s'il n'existe pas :
  `LOGIN`, sans mot de passe dans le SQL, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`.
- `kp_app` reçoit `CONNECT` sur la base courante, `USAGE` sur `public`, `SELECT/INSERT/UPDATE/DELETE`
  sur les tables, `USAGE/SELECT` sur les séquences, `ALTER DEFAULT PRIVILEGES` pour les futures tables
  et séquences. Aucun droit `CREATE`. `REVOKE ALL ON schema_migrations FROM kp_app`.
- RLS : `ENABLE ROW LEVEL SECURITY`, **sans `FORCE`**. Le propriétaire des tables contourne la RLS
  pour les migrations et la future synchronisation. Politique `kp_app_tenant_isolation`
  `FOR ALL TO kp_app`, avec `USING` et `WITH CHECK` :
  `restaurant_id = nullif(current_setting('app.restaurant_id', true), '')::uuid`.
  Sans `app.restaurant_id`, aucune ligne n'est visible et aucune écriture n'est autorisée.
- **Tables soumises à la RLS** : `dining_tables`, `categories`, `dishes`, `orders`, `order_items`,
  `payments`, `order_status_history`, `order_counters`, `sync_outbox`. **Toute** requête sur ces
  tables, y compris les routes publiques, suivi par jeton, temps réel et `track_order`, s'exécute
  dans `withTenant(restaurantId, fn)`, qui pose `app.restaurant_id` en `set_config(..., true)`
  transaction locale. Une table hors liste n'a pas pour autant le droit de contourner `withTenant`
  pour une requête métier.
- **Exceptions documentées** (non soumises à la RLS), consultées avant que le restaurant soit connu ;
  protégées par le code, les contrôles `requireRole`, le cloisonnement applicatif et les tests
  d'isolation : `users`, `sessions`, `restaurants`, `memberships`, `invitations`.
  `schema_migrations` n'est pas une table métier : aucun accès pour `kp_app`.
- **Garde de démarrage** : `checkDatabaseRoleSafety()` interroge `pg_roles` pour `current_user`.
  Si le rôle est `rolsuper` ou `rolbypassrls`, production refuse de démarrer avec une erreur explicite ;
  en développement/test, un avertissement très visible est émis. Un rôle limité est accepté.
- **Tests** : `api/tests/rls.test.ts` vérifie les droits `kp_app`, les politiques `USING/WITH CHECK`,
  les tables protégées et exceptions, les `SELECT/INSERT/UPDATE/DELETE` inter-restaurants sans effet
  ou refus, le contexte transaction local, et la garde de démarrage. Le reste de la suite tourne sous
  `kp_app`. Fixtures et injections de panne de test utilisent la connexion propriétaire uniquement
  dans les tests.

## Façon de travailler
- Une tâche à la fois, tirée de `docs/TASKS.md`. Lire ce fichier au début de chaque session.
- Les migrations SQL sont **append-only** : ne jamais modifier une migration déjà appliquée, créer `00N+1_xxx.sql`.
- Avant de dire qu'une tâche est terminée : `npm run typecheck` ET `npm test` doivent passer. Ne jamais
  supprimer, désactiver ou affaiblir un test pour le faire passer ; si un test paraît faux, le signaler.
- Ne pas ajouter de dépendance sans demander (et préférer des versions publiées il y a plus de 14 jours).
- Ne pas modifier `backend/`, `frontend/`, `docker-compose.yml`, `.gitignore` ni `opencode.json` sans demande explicite.
- Petits commits, message au format `type(scope): description` (feat, fix, test, chore). Le push est autorisé uniquement vers les branches `feat/*`.
- Code et identifiants en anglais ; messages renvoyés à l'utilisateur en français ; commentaires en français.
- Structure d'un module : `api/src/modules/<nom>/<nom>.routes.ts`, `.service.ts`, `.schemas.ts` ;
  les routes appellent les services, les services contiennent les règles et le SQL.

## État actuel
Fait : squelette (`api/`), migrations 001 (identité, restaurants, adhésions, sync_outbox), 002 (tables,
carte, commandes, paiements), 003 (sessions), module `auth` (inscription, connexion, jeton d'accès 15 min,
jeton de rafraîchissement rotatif en cookie httpOnly, déconnexion) avec 7 tests.
À faire : voir `docs/TASKS.md`.
T1 terminée (restaurants, adhésions, fiche publique, statut par l’admin plateforme).
T2 terminée (cloisonnement par restaurant, invitations, gestion des membres, registre des routes tenant).
T3 terminée (matrice d’isolation automatique depuis `tenantRoutes`, complétude du registre, fuites de données entre restaurants).
T4 terminée (carte : catégories et plats CRUD avec suppression douce, menu public groupé, cuisinier limité à la disponibilité, verrou `EXPECTED_POLICY` écrit à la main dans `api/tests/policy.test.ts`).
T5 terminée (tables et QR codes : CRUD, plafond de 200 tables, suppression douce refusée avec commandes ouvertes, régénération de jeton, résolution publique par jeton ; le waiter ne voit jamais le jeton QR).
T6 terminée (commandes : création publique à authentification facultative avec total serveur et prix figés, suivi et annulation par jeton, listes du personnel paginées, machine à états pure dans `orders.state.ts`, journal `order_status_history` et événements `sync_outbox` dans les transactions, limitation de débit en mémoire par IP et par jeton de table).
T7 terminée (paiement en caisse : montant toujours lu en base, un seul pending et un seul succeeded par commande via index uniques partiels, confirmation/annulation par le personnel, `paymentStatus` dans le suivi public sans identifiant de paiement).
T8 terminée (temps réel Socket.io : base seule source de vérité, événements minimaux sans donnée personnelle émis après le commit, salles `r:{restaurantId}:kitchen|floor` et `o:{orderId}`, révocation immédiate des salles quand une adhésion change, coupure à l'expiration du jeton ; connexion sans jeton anonyme, jeton `auth.token` présent invalide ou expiré refusé avec `unauthorized` ; aucun événement après rollback).
T9 terminée (RLS PostgreSQL : connexion runtime `kp_app`, connexion migration propriétaire `MIGRATION_DATABASE_URL`, migration `007_rls.sql`, politiques par restaurant sur les 9 tables listées, exceptions documentées, `withTenant` obligatoire, garde `checkDatabaseRoleSafety`, tests SQL et preuves temporaires restaurées).