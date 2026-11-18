# Tâches (à faire dans l'ordre, une branche `feat/Tn-nom` par tâche)

Toujours : terminer par `npm run typecheck` et `npm test` au vert, sans test supprimé.

## T1 — Restaurants et adhésions
- `POST /api/v1/restaurants` (connecté) : crée un restaurant en statut `draft` avec un slug unique ;
  le créateur devient `owner`.
- `GET /api/v1/restaurants/mine` : mes restaurants et mon rôle dans chacun.
- `GET /api/v1/r/:slug` (public) : fiche publique, **uniquement si le restaurant est `active`**.
- `PATCH /api/v1/platform/restaurants/:id/status` : réservé à `platform_role = 'platform_admin'`.
- Tests : slug invalide ou déjà pris, restaurant `draft` introuvable en public, accès réservé à l'admin plateforme.

## T2 — Cloisonnement par restaurant et invitations
- Middlewares `resolveTenant` et `requireRole` (rôle lu en base, jamais dans le jeton), fonction `withTenant`.
- Migration 004 : table `invitations` (code stocké haché, rôle, expiration, usage unique).
- `POST /api/v1/r/:slug/invitations` (manager, owner), `POST /api/v1/invitations/:code/accept` (connecté).
- `GET /api/v1/r/:slug/members`, `PATCH /api/v1/r/:slug/members/:userId` (un gérant ne peut pas
  modifier un propriétaire ; il reste toujours au moins un propriétaire).
- Tests : retrait d'un membre effectif immédiatement, invitation expirée ou déjà utilisée refusée.
- **T2 terminée** : cloisonnement, registre des routes tenant, invitations et gestion des membres.

## T3 — Tests d'isolation entre restaurants
- Fixtures : deux restaurants A et B, chacun avec un propriétaire, un cuisinier et un client.
- Un test qui parcourt **toutes** les routes `/r/:slug/...` existantes et vérifie le refus d'accès croisé (403/404).
- Cette suite doit être étendue à chaque nouvelle route des tâches suivantes.

## T4 — Carte
- CRUD des catégories et des plats (manager, owner ; le cuisinier ne change que la disponibilité).
- `GET /api/v1/r/:slug/menu` (public) : plats publiés et disponibles uniquement.
- Tests : un plat ne peut pas référencer la catégorie d'un autre restaurant (clé composite), prix négatif refusé.

## T5 — Tables et QR codes
- CRUD des tables (manager, owner), régénération du jeton de QR, `GET /api/v1/r/:slug/tables/by-token/:token` (public).
- Tests : jeton d'un autre restaurant refusé, table désactivée refusée.

## T6 — Commandes
- `POST /api/v1/r/:slug/orders` : validation zod, `dine_in` via le jeton de table, `takeaway` et `delivery` seulement
  si le restaurant les propose, prix lus en base, plats disponibles et publiés du bon restaurant, transaction,
  numéro de commande par restaurant (`next_order_number`). Commande **sans compte** autorisée (nom + téléphone
  pour emporter/livraison), avec limitation de débit. Réponse : numéro, total, `track_token`.
- `GET` d'une commande par `track_token` (public) ou par son client ; liste pour le personnel.
- `PATCH .../orders/:id/status` avec la machine à états et les rôles autorisés.
- Tests de non-régression : total = somme des lignes (la quantité 2 d'un plat à 3500 donne 7000), quantité négative
  ou nulle refusée, plat d'un autre restaurant refusé, commande terminée immuable, annulation.

## T7 — Paiement en caisse
- `POST .../orders/:id/payments` (montant lu en base, `pending`, clé d'idempotence, une seule demande en attente).
- `PATCH .../payments/:id/confirm` (serveur, gérant, propriétaire) : passe en `succeeded`, ferme la commande
  si elle est déjà servie.
- Tests : montant falsifié ignoré, double confirmation refusée, paiement d'une commande annulée refusé.

## T8 — Temps réel
- Socket.io avec authentification à la connexion, `join_restaurant` vérifiant l'adhésion, salles préfixées
  par restaurant, événements minimaux (`order:new`, `order:status`, `payment:update`), émis APRÈS la validation.
- Tests : un client du restaurant A ne reçoit rien du restaurant B.

## T9 — Sécurité par ligne (RLS)
- Migration : rôle de base non privilégié pour l'application, politiques RLS sur les tables par restaurant,
  `FORCE ROW LEVEL SECURITY`. Les tests d'isolation doivent encore passer.

## T10 — Durcissement
- helmet, CORS limité, limitation des tentatives de connexion, journaux structurés, `/health`, arrêt propre.