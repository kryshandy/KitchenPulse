# KitchenPulse - Documentation Projet

## Vue d'ensemble

KitchenPulse est une **application de gestion de restaurant multi-restaurants** conçue pour fonctionner **sans internet** (mode local-first). Le serveur local fonctionne en mode autonome et se synchronise plus tard avec un serveur central.

Le même code tourne aussi bien en développement qu'en production grâce à l'architecture locale-first.

**Statut actuel** : Branche `feat/web-app` avec fusion de `feat/ui-claude` (refonte UI 2026).

## Installation

### Prérequis

- [Docker](https://www.docker.com/) (Docker Desktop ou Docker Engine + Compose)
- [Node.js](https://nodejs.org/) v20 LTS
- [Git](https://git-scm.com/)

### Installation rapide

Consultez la documentation d'installation détaillée :

```bash
# Voir docs/INSTALLATION.md pour les instructions complètes
cat docs/INSTALLATION.md
```

**Résumé** :

1. Lancer Docker : `docker compose up -d`
2. Le serveur démarre sur le port 3002
3. Accéder à l'application via `http://ADRESSE_IP:3002`

### Fichier de configuration

Copiez `.env.example` en `.env` et renseignez les variables :

```bash
cp .env.example .env
```

Les variables importantes :
- `POSTGRES_PASSWORD` - Mot de passe propriétaire de base de données
- `APP_DB_PASSWORD` - Mot de passe compte applicatif
- `JWT_ACCESS_SECRET` - Secret JWT (32+ caractères)
- `APP_PORT` - Port du service (défaut: 3002)
- `COOKIE_SECURE` - `false` en HTTP local, `true` en HTTPS
- `TRUST_PROXY` - `0` en réseau local direct

### Base de données

La première exécution applique automatiquement les migrations (fichiers `api/migrations/`). La base de développement s'appelle `kitchenpulse`.

### Premiers comptes

Après le démarrage, créez le premier compte propriétaire :

```powershell
# Windows PowerShell
.\scripts\premier-compte.ps1
```

Ou en Linux/macOS :
```bash
chmod +x ./scripts/premier-compte.sh
./scripts/premier-compte.sh
```

Ensuite, activez le restaurant :

```powershell
.\scripts\activer-restaurant.ps1 -Email proprietaire@exemple.com -Slug mon-restaurant
```

## Architecture

### Multi-restaurants

Chaque restaurant dispose de son propre slug et peut être configuré indépendamment. Les rôles locaux (owner, manager, waiter, cook, customer) sont stockés en base et lus à chaque requête (jamais dans le jeton JWT).

### Sécurité par ligne (RLS)

PostgreSQL RLS (Row Level Security) isole les données par restaurant. Toute requête métier passe par `withTenant(restaurantId, fn)` qui pose `app.restaurant_id` en configuration transactionnelle.

### Mode local-first

- L'application fonctionne sans internet
- Les données sont stockées en base PostgreSQL locale
- La synchronisation avec un serveur central peut être ajoutée plus tard
- Les sauvegardes sont automatiques chaque nuit à 02:00 (heure UTC+1)

## Structure du projet

```
KitchenPulse/
├── api/                    # Nouveau backend TypeScript (Express 5, PostgreSQL)
│   ├── src/
│   │   ├── modules/        # Modules fonctionnels
│   │   ├── db.ts           # Connexion base de données
│   │   └── migrate.ts      # Gestionnaire de migrations
│   ├── migrations/         # Migrations SQL append-only
│   ├── package.json
│   └── tsconfig*.json
├── docs/                   # Documentation
│   ├── INSTALLATION.md     # Installation détaillée
│   ├── API.md              # Documentation API complète
│   ├── TASKS.md           # Liste des tâches en cours
│   └── ...
├── scripts/                # Scripts utilitaires PowerShell/Bash
│   ├── activer-restaurant.ps1
│   ├── premier-compte.ps1
│   ├── backup.sh
│   ├── backup-scheduler.sh
│   └── restore.sh
├── web/                    # Nouveau frontend React + Vite (branch feat/web-app)
│   ├── src/
│   │   ├── components/     # Composants UI (Icon, Button, Toast, etc.)
│   │   ├── pages/          # Pages client & admin
│   │   └── styles/         # Styles CSS avec tokens
│   ├── package.json
│   └── vite.config.ts
├── docker-compose.yml      # Configuration Docker (1 conteneur app + 1 db)
├── docker-compose.dev.yml  # Configuration développement
├── .env.example           # Exemple de configuration
├── .gitignore             # Ignore .env, sauvegardes, node_modules
└── AGENTS.md              # Instructions pour les agents IA
```

## État des fonctionnalités

### Terminé (Tâches complétées)

| Tâche | Description |
|-------|-------------|
| T1 | Restaurants et adhésions |
| T2 | Cloisonnement par restaurant et invitations |
| T3 | Tests d'isolation entre restaurants |
| T4 | Carte (catégories et plats CRUD) |
| T5 | Tables et QR codes |
| T6 | Commandes (création, suivi, machine d'état) |
| T7 | Paiement en caisse |
| T8 | Temps réel (Socket.io) |
| T9 | Sécurité par ligne (RLS PostgreSQL) |
| T10 | Durcissement (helmet, CORS, rate limiting, journaux) |
| T11 | API complements (annuaire, me, platform, board, stats, photos, seed) |

### Nouveau frontend

- Branche `feat/web-app` : refonte interface 2026 (design, animations, accessibilité)
- 61 tests au vert
- Typecheck green
- Build réussi
- Taille JS dans les limites (67.40 kB gzippé / 206.64 kB brut)
- Aucun modificaton API/backend logique

### Branches principales

| Branche | Description |
|---------|-------------|
| `main` | Version stable de production |
| `feat/web-app` | Refonte UI 2026 (en cours, inclut feat/ui-claude) |
| `feat/ui-2026` | Composants UI et design system |
| `feat/mission8-docker` | Squelelette initial (api/, migrations) |
| `feat/T1-restaurants` | Tâche T1 : restaurants & adhésions |
| ... | Autres tâches T2 à T11 |

Voir `docs/TASKS.md` pour l'état détaillé de chaque tâche.

## API Documentation

Documentation API complète : `docs/API.md`

Points d'entrée principaux :
- `GET /api/v1/health` - Santé du serveur
- `POST /api/v1/auth/register` - Inscription
- `POST /api/v1/auth/login` - Connexion
- `GET /api/v1/r/:slug` - Fiche restaurant publique
- `POST /api/v1/r/:slug/orders` - Créer une commande
- `GET /api/v1/r/:slug/orders/track/:token` - Suivi par jeton
- `PATCH /api/v1/r/:slug/orders/:id/status` - Transition état commande
- `POST /api/v1/r/:slug/orders/track/:token/payments` - Paiement espèces
- `PATCH /api/v1/r/:slug/payments/:id/confirm` - Confirmer paiement

Voir `docs/API.md` pour la liste complète (71+ routes).

## Événements Socket.io

Salles préfixées `r:{restaurantId}:kitchen|floor` et `o:{orderId}`.

Événements principaux :
- `order:new` - Nouvelle commande reçue (cuisine/floor)
- `order:status` - Changement de statut de commande
- `payment:update` - Mise à jour paiement

Les événements ne portent presque aucune donnée : la base est la source de vérité.

## Limites connues

1. **Pas de synchronisation en temps réel** : La version actuelle ne comprend pas de synchronisation vers un serveur central. Les données sont locales seulement.

2. **PostgreSQL requis** : Le backend utilise PostgreSQL (non MySQL comme mentionné dans l'ancien README). Voir `docs/INSTALLATION.md` pour la configuration.

3. **Pas de déploiement production HTTPS** : En HTTP local, la directive `upgrade-insecure-requests` ne doit pas être présente dans le CSP. Voir `COOKIE_SECURE=false` dans `.env`.

4. **Pas de fichier `.env` en production** : Les secrets doivent être injectés via l'environnement Docker, jamais commités.

5. **Taille du bundle JS** : La refonte UI 2026 maintient la taille sous le seuil (67.40 kB gzippé / 206.64 kB brut contre référence 67.26 kB gzippé / 206.06 kB brut).

6. **Navigateurs supportés** : Optimisé pour mobile (Android entrée de gamme). Animations transform/opacity uniquement. Pas de CDN, pas de police/image distante.

7. **Pas de Wake Lock, pas de Clipboard API asynchrone** : Conformément aux contraintes non négociables.

8. **Tests uniquement sur base `kitchenpulse_test`** : Les tests ne tournent que sur la base de test dédiée.

## Workflow de développement

### Commit et push

- Petits commits au format `type(scope): description` (feat, fix, test, chore)
- Push autorisé uniquement vers les branches `feat/*`
- Après chaque étape : `git commit` puis `git push -u origin <branch>`
- Ne jamais committer de `.env`, de sauvegardes, ni de secrets

### Tests

```bash
# Backend (API)
cd api && npm test

# Frontend
cd web && npm test
```

### Typecheck

```bash
cd api && npm run typecheck
cd web && npm run typecheck
```

## Équipe

- **Projet** : KEYCE Informatique, Yaoundé, Cameroun
- **Groupe** : Groupe 7 - Promotion 2025/2026
- **Documentation** : Voir `docs/` et `AGENTS.md` pour les directives agents

## Licence

Projet académique exclusif - KEYCE Informatique, Yaoundé. Usage et reproduction soumis à autorisation.

---

**Bon appétit et bon développement avec KitchenPulse !**