# KitchenPulse API

Base URL : `/api/v1`. JSON UTF-8. Entiers monétaires en **XAF** (`*Xaf`, pas de décimales). Dates `timestamptz` ISO 8601 UTC. Identifiants UUID. Slug restaurant `^[a-z0-9-]{3,40}$`. Tous les schémas sont **zod stricts** : champ inconnu, type incorrect, champ manquant requis = `400 validation_error`. Toutes les réponses portent `X-Request-Id`, généré serveur. Authentification `Authorization: Bearer <accessToken>`. Cookie refresh httpOnly `kp_refresh` pour `/api/v1/auth`, chemin `/api/v1/auth`.

Erreurs communes : `400 validation_error`, `400 invalid_json`, `401 unauthenticated`, `401 invalid_token`, `403 forbidden`, `404 not_found`, `404 *_not_found`, `409`, `413 payload_too_large`, `415 unsupported_media_type`, `422`, `429 too_many_requests` + `Retry-After`, `500 internal_error` + `requestId`. `500` ne contient aucun détail interne. Route inconnue `404` JSON. CORS limité liste blanche locale + `CORS_ORIGINS`, jamais `*`. Limites et pagination précisées par route.

## Santé

### `GET /health`
- **Accès :** public.
- **Corps :** aucun.
- **Succès `200` :** `{ "ok": true, "db": "up" }`.
- **Erreur `503` :** `{ "ok": false, "db": "down" }`, sans autre détail.

### `GET /health/live`
- **Accès :** public, sans base.
- **Corps :** aucun.
- **Succès `200` :** `{ "ok": true }`.
- **Erreurs :** `500`, `X-Request-Id`.

## Authentification

### `POST /api/v1/auth/register`
- **Accès :** public ; `POST` limité 10/IP/heure.
- **Corps strict :** `firstName` 1..60, `lastName` 1..60, `password` 10..128, `email` e-mail facultatif, `phone` facultatif ; `email` ou `phone` requis.
- **Succès `201` :** `{ user, accessToken, expiresIn }` + cookie refresh `kp_refresh`. `user` = `{ id, firstName, lastName, email, phone, platformRole }`, jamais `password_hash`.
- **Erreurs :** `400`, `409 already_registered`, `429`. Les réponses ne révèlent pas si un compte existe au login ; inscription signale compte déjà utilisé sans lister lequel.

### `POST /api/v1/auth/login`
- **Accès :** public ; `POST` limité 10/IP/15min + 5 échecs/identifiant/15min.
- **Corps strict :** `{ identifier, password }`, `identifier` 3..120, `password` 1..128.
- **Succès `200` :** `{ user, accessToken, expiresIn }` + refresh cookie.
- **Erreurs :** `400`, `401 invalid_credentials`, `429`. Identifiant inconnu et mot de passe faux indiscernables, y compris comptage.

### `POST /api/v1/auth/refresh`
- **Accès :** public ; `POST` limité 30/IP/15min.
- **Corps :** aucun ; cookie `kp_refresh`.
- **Succès `200` :** `{ user, accessToken, expiresIn }` + nouveau cookie refresh.
- **Erreurs :** `401 no_refresh_token`, `401 invalid_refresh_token`, `401 expired_refresh_token`, `401 refresh_token_reused`, `429`. Refresh token à usage unique ; réutilisation coupe toutes les sessions.

### `POST /api/v1/auth/logout`
- **Accès :** public ; cookie refresh facultatif.
- **Corps :** aucun.
- **Succès `204`.** cookie `kp_refresh` effacé.

### `GET /api/v1/auth/me`
- **Accès :** connecté.
- **Corps :** aucun.
- **Succès `200` :** `{ user }`.
- **Erreurs :** `401`, `404 user_not_found`.

### `POST /api/v1/auth/change-password`
- **Accès :** connecté ; `POST` limité 10/IP/15min.
- **Corps strict :** `{ currentPassword, newPassword }`, nouveau mot de passe 10..128, différent de l'ancien.
- **Succès `204`.** bcrypt coût 12 ; **toutes** les sessions sont révoquées.
- **Erreurs :** `400`, `400 invalid_current_password`, `401`, `429`.

### `POST /api/v1/auth/reset-password`
- **Accès :** public ; `POST` limité 10/IP/15min.
- **Corps strict :** `{ code, newPassword }`, `code` code renvoyé une fois, `newPassword` 10..128.
- **Succès `204`.** mot de passe mis à jour ; code marqué utilisé ; **toutes** les sessions révoquées.
- **Erreurs :** `400 invalid_reset_code`, `429`. Code inconnu, expiré ou utilisé = même `400 invalid_reset_code`. Le code est valable `PASSWORD_RESET_TTL_MINUTES` (60 par défaut), 32 octets aléatoires base64url ; seul SHA-256 `token_hash` est stocké.

## Restaurants

### `GET /api/v1/restaurants`
- **Accès :** public.
- **Query stricte facultative :** `q` 1..120 (nom ou ville `ILIKE`, `%`, `_`, `\` échappés), `city`, `limit` 1..50 (20), `offset` 0 (0).
- **Restaurants :** `status='active'`, `deleted_at IS NULL`.
- **Tri :** `name`, `slug`. Pagination `offset`,`limit`.
- **Succès `200` :** `{ items, total }`. Champs `items[]` exactement `slug`, `name`, `city`, `address`, `latitude`, `longitude`, `logoKey`, `theme`, `offersDineIn`, `offersTakeaway`, `offersDelivery`. `theme` contient au plus `primaryColor`,`accentColor` `#RRGGBB`. Jamais `id`,`version`,`deleted_at`,`created_at`,`updated_at`.
- **Erreurs :** `400`. Exemple `{ "items": [], "total": 0 }`.

### `POST /api/v1/restaurants`
- **Accès :** connecté.
- **Corps strict :** `name` 2..120, `slug`, `city`, `address`, `offersDineIn`, `offersTakeaway`, `offersDelivery`. `slug` `^[a-z0-9-]{3,40}$`, unique. `city`/`address` facultatifs.
- **Succès `201` :** `{ restaurant, role: "owner" }`. Restaurant `draft` ; créateur `owner`. `restaurant` champs `id`,`slug`,`name`,`city`,`address`,`currency`,`offers_dine_in`,`offers_takeaway`,`offers_delivery`,`status`,`version`,`created_at`,`updated_at`. 
- **Erreurs :** `400`, `401`, `409 slug_taken`.

### `GET /api/v1/restaurants/mine`
- **Accès :** connecté.
- **Corps :** aucun.
- **Succès `200` :** `{ restaurants: [...] }`, restaurants non supprimés + `role`. Champs `id`,`slug`,`name`,`city`,`status`,`offers_dine_in`,`offers_takeaway`,`offers_delivery`,`role`. Jamais restaurants d'autres comptes.
- **Erreurs :** `401`.

### `GET /api/v1/r/:slug`
- **Accès :** public, restaurant `active` + non supprimé uniquement.
- **Corps :** aucun. `:slug`.
- **Succès `200` :** `{ restaurant }`. `restaurant` champs `id`,`slug`,`name`,`city`,`address`,`currency`,`offers_dine_in`,`offers_takeaway`,`offers_delivery`,`status`,`version`,`created_at`,`updated_at`. 
- **Erreurs :** `404`. `draft`, `pending_review`, `suspended`, `closed`, inconnu, supprimé indiscernables.

### `GET /api/v1/r/:slug/me`
- **Accès :** connecté ; règles `resolveTenant` + `requireRole`.
- **Règles :** `active` accessible ; `draft`/`pending_review` membres ; `suspended`/`closed` `404` sauf `platform_admin`. Non-membre actif autorisé pour cette route, `role=null`.
- **Corps :** aucun.
- **Succès `200` :** `{ restaurant: { slug, name, city, theme, offersDineIn, offersTakeaway, offersDelivery, status }, role }`. `role` = `owner|manager|waiter|cook|customer|null`, membership active.
- **Erreurs :** `401`, `404`. Jamais `id`,`version`,`deleted_at`.

### `PATCH /api/v1/r/:slug`
- **Accès :** `owner`, `manager`.
- **Corps strict facultatif ; au moins un champ :** `name` 1..80, `city` max 80, `address` max 200, `latitude`,`longitude` `-90..90` / `-180..180`, `latitude`+`longitude` ensemble ou `null`, `theme`, `offersDineIn`, `offersTakeaway`, `offersDelivery`. `theme` = `{ primaryColor?, accentColor? }`, `#RRGGBB`, au plus 2 clés ; remplace `theme`. 
- **Règles :** au moins un mode `offersDineIn`,`offersTakeaway`,`offersDelivery` reste `true`, sinon `422 no_service_type`. **`slug`,`status`,`id`,`version`, champ inconnu refusé.**
- **Succès `200` :** `{ restaurant }`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `422`.

### `GET /api/v1/platform/restaurants`
- **Accès :** `platform_admin`.
- **Query stricte :** `status` `draft|pending_review|active|suspended|closed` facultatif, `limit` 1..50 (50), `offset` 0.
- **Tri :** `createdAt DESC`. **Succès `200` :** `{ items, total }`, `items[] = { slug, name, city, status, createdAt, owner }`, `owner = { firstName, lastName, email, phone } | null`. Jamais `id`,`version`,`deleted_at`.
- **Erreurs :** `400`, `401`, `403`.

### `PATCH /api/v1/platform/restaurants/:id/status`
- **Accès :** `platform_admin`.
- **Corps strict :** `{ status }`, `draft|pending_review|active|suspended|closed`. `:id` UUID.
- **Succès `200` :** `{ restaurant }`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

## Adhésions et invitations

### `POST /api/v1/r/:slug/join`
- **Accès :** connecté ; restaurant `active`.
- **Corps strict :** aucun champ. 
- **Succès `200` :** `{ membership }`, membership `id`,`firstName`,`lastName`,`role`,`isActive`. Idempotent ; ajoute `customer` si absent ; aucune élévation. 
- **Erreurs :** `401`, `404`, `409`, `400`. 
- `POST /join` reçoit `{}`.

### `GET /api/v1/r/:slug/members`
- **Accès :** `owner`, `manager`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ members }`, `members[] = { id, firstName, lastName, role, isActive }`. Jamais e-mail/téléphone/password_hash. 
- **Erreurs :** `401`, `403`, `404`.

### `PATCH /api/v1/r/:slug/members/:userId`
- **Accès :** `owner`, `manager`. 
- **Corps strict au moins un champ :** `role` `manager|waiter|cook|customer`, `isActive`. `owner` non modifiable ici. `:userId` UUID.
- **Règles :** `manager` ne modifie ni `owner` ni `manager` ; dernier `owner` actif protégé ; retrait effectif immédiat + revocation temps réel. 
- **Succès `200` :** `{ member }`. 
- **Erreurs :** `400`, `401`, `403`, `404 member_not_found`, `409 last_owner`.

### `POST /api/v1/r/:slug/members/:userId/password-reset`
- **Accès :** `owner`, `manager`. 
- **Corps strict :** `{}`. `:userId` UUID, membre actif requis. 
- **Règles :** `owner` peut tout membre sauf un autre `owner`, inclut soi-même ; `manager` seulement `waiter`,`cook`,`customer`. Nouveau code invalide précédents non utilisés. 
- **Succès `200` :** `{ resetCode, expiresAt }`. `resetCode` 32 octets base64url, renvoyé une seule fois ; `expiresAt`. Hash SHA-256 stocké. Audit `password_reset_created`, **jamais** `resetCode`. 
- **Erreurs :** `400`, `401`, `403`, `404 member_not_found`.

### `POST /api/v1/r/:slug/invitations`
- **Accès :** `owner`, `manager`. 
- **Corps :** `{ role }`, `manager|waiter|cook`. `manager` ne peut inviter que `waiter`,`cook`. `owner` ne peut pas être invité. 
- **Succès `201` :** `{ invitation }`, `invitation.id`, `code`, `role`, `expiresAt`, etc. `code` 32 octets base64url renvoyé une seule fois ; base stocke SHA-256. 
- **Erreurs :** `400`, `401`, `403`, `404`. Champs inconnus du schéma concerné doivent être refusés.

### `POST /api/v1/invitations/:code/accept`
- **Accès :** connecté. 
- **Corps :** aucun. `:code`. 
- **Succès `201` :** `{ membership }`, `membership={ restaurantId, slug, role }`. 
- **Erreurs :** `400`, `401`, `404 invitation_not_found`, `409 invitation_used`, `409 invitation_expired`, `409 invitation_revoked`, `409 already_member`, `409`.

## Carte

### `GET /api/v1/r/:slug/categories`
- **Accès :** `owner`, `manager`, `cook`, `waiter`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ categories }`, `categories[] = { id, name, sortOrder, version, createdAt, updatedAt }`. 
- **Erreurs :** `401`, `403`, `404`.

### `POST /api/v1/r/:slug/categories`
- **Accès :** `owner`, `manager`. 
- **Corps strict :** `name` 1..80, `sortOrder` entier 0..10000 facultatif. 
- **Succès `201` :** `{ category }`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `PATCH /api/v1/r/:slug/categories/:id`
- **Accès :** `owner`, `manager`. 
- **Corps strict au moins un champ :** `name`, `sortOrder`. `:id` UUID. 
- **Succès `200` :** `{ category }`. 
- **Erreurs :** `400`, `401`, `403`, `404 category_not_found`.

### `DELETE /api/v1/r/:slug/categories/:id`
- **Accès :** `owner`, `manager`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ category }`. Suppression douce ; refus `409 category_in_use` si plat non supprimé ; catégorie invisible ensuite. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409`.

### `GET /api/v1/r/:slug/dishes`
- **Accès :** `owner`, `manager`, `cook`, `waiter`. 
- **Query stricte :** `categoryId` UUID facultatif ; catégorie étrangère/unknown `404`. 
- **Succès `200` :** `{ dishes }`, `dishes[] = { id, categoryId, name, description, priceXaf, imageKey, imageUrl, prepMinutes, isAvailable, isPublished, version, createdAt, updatedAt }`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `POST /api/v1/r/:slug/dishes`
- **Accès :** `owner`, `manager`. 
- **Corps strict :** `categoryId`, `name`, `priceXaf` entier 0..10 000 000, `description` max500 `null`, `imageKey`, `prepMinutes` entier 0..240 `null`, `isAvailable`, `isPublished`. `name` 1..80. `categoryId` même restaurant. `imageKey` hérité ; nouvelle photo via route image. 
- **Succès `201` :** `{ dish }`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `422`.

### `PATCH /api/v1/r/:slug/dishes/:id`
- **Accès :** `owner`, `manager`, `cook`. 
- **Corps strict au moins un champ :** `categoryId`, `name`, `description`, `priceXaf`, `imageKey`, `prepMinutes`, `isAvailable`, `isPublished`. 
- **Règles :** `owner/manager` tous champs ; `cook` **seulement** `isAvailable`, tout autre champ `403 forbidden_fields`. `isPublished` réservé owner/manager. 
- **Succès `200` :** `{ dish }`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `422`.

### `PUT /api/v1/r/:slug/dishes/:id/image`
- **Accès :** `owner`, `manager`. 
- **Corps binaire brut**, pas JSON. `Content-Type` `image/jpeg`, `image/png`, `image/webp` ; type inconnu `415 unsupported_media_type`. Taille max `MAX_IMAGE_BYTES` (5 Mo défaut) `413`. `413` si corps trop gros. 
- **Validation :** octets de signature JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP` ; type annoncé correspond ; `400 invalid_image`. Plat même restaurant + non supprimé `404`. 
- **Stockage :** `{UPLOAD_DIR}/{restaurantId}/dishes/{dishId}-{16 hexadécimaux}.{ext}` ; `UPLOAD_DIR` défaut `api/data/uploads`. Nom généré serveur. `image_key` = chemin relatif ; `imageUrl` `/uploads/...`. Remplacement : ancien fichier supprimé après `COMMIT` ; échec suppression ancien ignoré ; échec transaction ne remplace pas l'ancienne image. 
- **Succès `200` :** `{ imageUrl, imageKey }`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `413`, `415`.

### `DELETE /api/v1/r/:slug/dishes/:id/image`
- **Accès :** `owner`, `manager`. 
- **Corps :** aucun. 
- **Succès `204`.** `image_key` remis `NULL` après commit ; fichier retiré best-effort. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `DELETE /api/v1/r/:slug/dishes/:id`
- **Accès :** `owner`, `manager`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ dish }`. Suppression douce. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `GET /api/v1/r/:slug/menu`
- **Accès :** public ; restaurant `active`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ menu }`, catégories ordonnées `sortOrder,name,id`, plats publiés + disponibles + non supprimés. `menu[] = { id,name,sortOrder,dishes }`, `dishes[] = { id,categoryId,name,description,priceXaf,imageKey,imageUrl,prepMinutes }`. `imageUrl=/uploads/...` ou `null`. 
- **Erreurs :** `404`.

### `GET /uploads/:restaurantId/dishes/:file`
- **Accès :** public. 
- **Validation stricte :** `restaurantId` UUID ; `file` `{dishId}-{16 hexadécimaux}.(jpg|png|webp)`. Rejet `..`, `%2e%2e`, slash `/`, slash inversé `\`, séparateurs, noms inconnus. Résolution confinée sous `UPLOAD_DIR`. 
- **Succès `200` :** image `image/jpeg`, `image/png`, `image/webp`. `X-Content-Type-Options: nosniff`. `Cache-Control: public, max-age=31536000, immutable`. 
- **Erreurs :** `404` JSON. 
- **Note :** fichiers photos séparés des pièces jointes JSON ; aucune exécution.

## Tables

### `GET /api/v1/r/:slug/tables`
- **Accès :** `owner`, `manager`, `waiter`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ tables }`, `tables[] = { id,number,capacity,isActive,version,createdAt,updatedAt,qrToken?,qrPath? }`. `qrToken`,`qrPath` **jamais pour `waiter`** ; owner/manager reçoivent `qrToken`, `qrPath=/r/:slug?t=<jeton>`. 
- **Erreurs :** `401`, `403`, `404`.

### `POST /api/v1/r/:slug/tables`
- **Accès :** `owner`, `manager`. 
- **Corps strict :** `number` entier 1..9999, `capacity` entier 1..50. 
- **Succès `201` :** `{ table }`. Numéro unique + non supprimé par restaurant ; max 200 ; QR token 32 hex généré. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409 table_number_taken`, `422 too_many_tables`.

### `PATCH /api/v1/r/:slug/tables/:id`
- **Accès :** `owner`, `manager`. 
- **Corps strict au moins un champ :** `number`, `capacity`, `isActive`. 
- **Succès `200` :** `{ table }`. 
- **Erreurs :** `400`, `401`, `403`, `404 table_not_found`, `409 table_number_taken`.

### `DELETE /api/v1/r/:slug/tables/:id`
- **Accès :** `owner`, `manager`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ table }`. Suppression douce ; `409 table_has_open_orders` si commande ouverte ; commandes `closed/cancelled` ne bloquent pas. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409`.

### `POST /api/v1/r/:slug/tables/:id/regenerate-token`
- **Accès :** `owner`, `manager`. 
- **Corps strict :** `{}`. 
- **Succès `200` :** `{ table }`. Ancien jeton immédiatement invalide ; nouveau `qrToken`,`qrPath`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `GET /api/v1/r/:slug/tables/by-token/:token`
- **Accès :** public. 
- **Validation :** `:token` 32 hexadécimaux. Table active + non supprimée ; restaurant `active`. Jeton d'autre restaurant indiscernable inconnu. 
- **Succès `200` :** `{ table: { number, capacity } }`. Jamais `qrToken`, `id`, `restaurant_id`. 
- **Erreurs :** `400`, `404 table_not_found`.

## Commandes

### `POST /api/v1/r/:slug/orders`
- **Accès :** public + authentification facultative. `Authorization` présent mais invalide = `401`, jamais ignoré. Rate limits commandes par IP + jeton table. 
- **Corps strict :** `serviceType` `dine_in|takeaway|delivery`, `tableToken`, `guestName`, `contactPhone`, `deliveryAddress`, `notes`, `items`. 
  - `items[]` `{ dishId, quantity }`, 1..50 ; `quantity` entier 1..20 ; `dishId` UUID. 
  - `dine_in` : `tableToken` requis, table active même restaurant ; `tableToken` QR. `takeaway`/`delivery` : restaurant propose ; `contactPhone`, `guestName` (sans compte) ; `delivery` `deliveryAddress`. `guestName` 1..60 ; `contactPhone`,`deliveryAddress` limites ; `notes` max300. 
- **Règles :** commande sans compte autorisée ; `dine_in` table ; `takeaway`,`delivery`. Prix lus en base, lignes `unitPriceXaf`,`lineTotalXaf`, total serveur une fois, prix figés ; plats publiés + disponibles + non supprimés + même restaurant ; numéro par restaurant `next_order_number`. Transaction atomique + `order_status_history` + `sync_outbox`. Aucun total envoyé par client. `amount`,`amountXaf`,`price`,`priceXaf`,`unitPrice`,`unitPriceXaf`,`total`,`totalXaf` inconnus refusés. 
- **Succès `201` :** `{ order }`, `order = { id,number,status,serviceType,totalXaf,trackToken,items }`, `items[]={dishId,name,quantity,unitPriceXaf,lineTotalXaf}`. `trackToken` 32 hex imprévisible ; `status=received`. 
- **Erreurs :** `400`, `401`, `403`, `404 table_not_found`, `422 dish_unavailable`, `422 service_not_offered`, `429`, `500`. Événements `order:new` **après commit**. 
- Exemple `{ serviceType:"takeaway", guestName:"Client", contactPhone:"+237690000001", items:[{dishId:"...",quantity:2}] }`. Quantité 2 pour plat 3500 XAF donne `lineTotalXaf=7000`, total `7000`.

### `GET /api/v1/r/:slug/orders/track/:token`
- **Accès :** public. `:token` `trackToken`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ order }`, `order={number,status,serviceType,totalXaf,paymentStatus,items,createdAt}` ; `paymentStatus=unpaid|pending|paid`. `items`. Jamais `trackToken`, téléphone, adresse, données d'autres commandes. 
- **Erreurs :** `400`, `404`. Commande terminale toujours lisible ; commande terminée immuable.

### `POST /api/v1/r/:slug/orders/track/:token/cancel`
- **Accès :** public. `:token`. 
- **Corps strict :** `{}`. 
- **Succès `200` :** `{ order }`. Annulation client uniquement `received` ; `cancelled` après commit + history + sync + `order:status`. 
- **Erreurs :** `400`, `404 order_not_found`, `409 cannot_cancel`. Commande terminée immuable.

### `GET /api/v1/r/:slug/orders/mine`
- **Accès :** connecté, sans adhésion requise. 
- **Corps :** aucun. 
- **Succès `200` :** `{ orders }`. Commandes du user dans ce restaurant uniquement, `customerId`,`guestName`,`tableId`,`tableNumber`,`notes`,`items`,`contactPhone`,`deliveryAddress`, pas `trackToken`. 
- **Erreurs :** `401`, `404`.

### `GET /api/v1/r/:slug/orders`
- **Accès :** `waiter`, `cook`, `manager`, `owner`. 
- **Query stricte :** `status`, `limit` 1..100, `cursor` opaque base64url `{createdAt,id}`. 
- **Tri :** `createdAt DESC,id DESC`. Page `{orders,nextCursor}`. `orders[]` sans `trackToken`, avec `tableNumber`, `tableId`, `serviceType`, `guestName`, `notes`, `createdAt`,`updatedAt`,`version`,`items=[]`. `contactPhone`,`deliveryAddress` seulement `waiter`,`manager`,`owner`, jamais `cook`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `GET /api/v1/r/:slug/orders/board`
- **Accès :** `cook`, `waiter`, `manager`, `owner`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ orders }`, **100 au plus**, statuts `received`,`preparing`,`ready`,`served`, les plus anciennes d'abord (`createdAt ASC,id ASC`). Champs `id`,`number`,`status`,`serviceType`,`tableNumber`,`guestName`,`notes`,`createdAt`,`items`, `contactPhone`,`deliveryAddress` si `waiter/manager/owner`. `tableNumber` `null` sauf `dine_in`. `items[]={name,quantity}` ; `order_items` ne contient pas de `notes` par ligne ; `notes` est la note de commande. `order-level notes`, jamais `trackToken`. 
- **Erreurs :** `401`, `403`, `404`.

### `GET /api/v1/r/:slug/orders/:id`
- **Accès :** `waiter`, `cook`, `manager`, `owner`. `:id` UUID. 
- **Corps :** aucun. 
- **Succès `200` :** `{ order }`. `tableNumber` inclus + `tableNumber=null` pour `takeaway/delivery`. Confidentialité T7 ; pas `trackToken`. 
- **Erreurs :** `400`, `401`, `403`, `404 order_not_found`.

### `PATCH /api/v1/r/:slug/orders/:id/status`
- **Accès :** `owner`, `manager`, `waiter`, `cook` ; règles fines par transition. 
- **Corps strict :** `{ status }`. `:id`. 
- **Machine à états :** `received→preparing→ready→served→closed`; `cancelled` depuis `received`,`preparing`. 
  - `received→preparing` `cook`,`manager`,`owner`. 
  - `preparing→ready` `cook`,`manager`,`owner`. 
  - `ready→served` `waiter`,`manager`,`owner`. 
  - `served→closed` `waiter`,`manager`,`owner`. 
  - `received/preparing→cancelled` `manager`,`owner`. 
  - `closed`,`cancelled` terminaux immuables. Toute autre transition `409 invalid_transition`; rôle insuffisant `403`. 
- **Succès `200` :** `{ order }` + `order_status_history` + `sync_outbox` + `order:status`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409 invalid_transition`, `409 status_conflict`.

### `GET /api/v1/r/:slug/stats`
- **Accès :** `owner`, `manager`. 
- **Query stricte :** `from`, `to` `YYYY-MM-DD`, `from<=to`, max **366 jours**. `400`. 
- **Période :** défaut **30 derniers jours** inclus ; `from`,`to` ; jours **Africa/Douala**. Si `from` sans `to`, `to=today`; si `to` sans `from`, `from=to-29`. 
- **Succès `200` :**
```json
{
  "ordersCount": 0,
  "revenuePaidXaf": 0,
  "ordersTotalXaf": 0,
  "averageOrderXaf": 0,
  "byStatus": { "received": 0, "preparing": 0, "ready": 0, "served": 0, "closed": 0, "cancelled": 0 },
  "byServiceType": { "dine_in": 0, "takeaway": 0, "delivery": 0 },
  "byDay": [{ "date": "YYYY-MM-DD", "orders": 0, "revenuePaidXaf": 0 }],
  "topDishes": [{ "name": "Ndolé", "quantity": 0, "totalXaf": 0 }]
}
```
- `ordersCount`, `ordersTotalXaf`, `averageOrderXaf`, `byDay.orders`, `byServiceType`, `byStatus` hors commandes annulées pour `ordersCount` ; `byStatus` inclut `cancelled`. `ordersCount` hors annulées. `ordersTotalXaf` hors annulées. `averageOrderXaf=round(ordersTotalXaf/ordersCount)` ou `0`. `revenuePaidXaf` somme `payments.amount_xaf` `succeeded`, `paid_at` dans période. `ordersCount`,`ordersTotalXaf`,`byDay.orders`,`topDishes`,`byServiceType`,`byStatus` `orders` `created_at` dans période. `revenuePaidXaf`, `byDay.revenuePaidXaf` `paid_at`. 
- `byDay` **tous les jours inclus, jours à 0**. `topDishes` 10 au plus, `name`, `quantity`, `totalXaf`, plats supprimés inclus, `order_items` non supprimés, commandes non annulées. Tri total décroissant + nom. 
- **Erreurs :** `400`, `401`, `403`, `404`. **Isolation** `restaurant_id`. 
- Note nomenclature : `byDay` champs `orders`,`revenuePaidXaf` ; `topDishes` champ `totalXaf`.

## Paiements

### `POST /api/v1/r/:slug/orders/track/:token/payments`
- **Accès :** public. `:token`. 
- **Corps strict :** `{ method }`, `method=cash|mobile_money_manual`. Aucun `amount`, `amountXaf`, `amountXaf`, `price`, `total`, `totalXaf`, champ inconnu. Montant **toujours** `orders.total_xaf`, `pending`. 
- **Idempotence :** `Idempotency-Key`, max 100 caractères si fourni ; même clé renvoie paiement existant. 
- **Unicité :** un seul `pending`, un seul `succeeded` par commande. Requête pendant `pending` renvoie `pending`. `already_paid`. 
- **Succès `201` created / `200` existing :** `{ payment }`. 
- **Erreurs :** `400`, `404 order_not_found`, `409 order_cancelled`, `409 already_paid`, `422 nothing_to_pay`, `429`. `payment:update`. `orders.total_xaf=0`. Commande annulée refusée. 

### `POST /api/v1/r/:slug/orders/:id/payments`
- **Accès :** `waiter`, `manager`, `owner`. 
- **Corps strict :** `{ method }`. `Idempotency-Key`. 
- **Règles :** montant `orders.total_xaf`, `pending`, clé serveur `srv-*` si absente, une seule pending/succeeded, revérification. 
- **Succès `201` / `200` :** `{ payment }`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409`, `422`, `429`. 

### `GET /api/v1/r/:slug/orders/:id/payments`
- **Accès :** `waiter`, `manager`, `owner`. 
- **Corps :** aucun. 
- **Succès `200` :** `{ payments }`. `payments[]={id,orderId,method,amountXaf,status,paidAt,createdAt,updatedAt,version}`. Jamais `trackToken`, `provider`, `provider_ref`, `idempotency_key`. 
- **Erreurs :** `400`, `401`, `403`, `404`.

### `PATCH /api/v1/r/:slug/payments/:id/confirm`
- **Accès :** `waiter`, `manager`, `owner`. `:id`. 
- **Corps strict :** `{}`. 
- **Règles :** paiement `pending→succeeded` ; montant revérifié `payments.amount_xaf === orders.total_xaf` ; `paid_at`. Un seul `succeeded`. Si `orders.status=served`, `served→closed`, history + sync. `payment:update`, + `order:status`. **Jamais `succeeded` sans confirmation du personnel.** Double confirmation `409`. Commande annulée refusée. 
- **Succès `200` :** `{ payment }`. 
- **Erreurs :** `400`, `401`, `403`, `404 payment_not_found`, `409 payment_not_pending`, `409 amount_mismatch`, `409`, `422`.

### `PATCH /api/v1/r/:slug/payments/:id/cancel`
- **Accès :** `waiter`, `manager`, `owner`. `:id`. 
- **Corps strict :** `{}`. 
- **Règles :** paiement `pending→cancelled`. 
- **Succès `200` :** `{ payment }` + `payment:update`. 
- **Erreurs :** `400`, `401`, `403`, `404`, `409 payment_not_pending`.

## Temps réel (Socket.io)

### Connexion
- `io({ auth: { token?: accessToken } })`. Sans `auth.token` : connexion anonyme ; suivi possible via `track_order`. **`auth.token` présent mais invalide, mal formé, expiré ou inconnu : `connect_error`, message `unauthorized`, sans autre détail.** Compte inactif refusé. `X-Request-Id`. 
- CORS même liste blanche. `transports`. 
- Socket data `restaurantRoles`, `trackAttempts`. `userId`. `expiryTimer` déconnecte à expiration token. 
- `disconnect`. 

### Client `join_restaurant`
- Payload strict `{ slug }`. 
- Accès `owner`,`manager`,`waiter`,`cook`,`customer`? Seules `owner/manager` kitchen+floor ; `waiter` floor ; `cook` kitchen ; `manager/owner` kitchen+floor. `customer`, non-membre, anonyme `{ok:false}`. `customer` membre refusé pour salles staff. 
- Restaurant `active`. 
- Salles `r:{restaurantId}:kitchen`, `r:{restaurantId}:floor`. **Docs historiques `kitchen|floor`.** 
- Accusé `{ ok:true, role }` ; `{ok:false}`. 
- Re-join après changement ; `revokeRestaurantMembership`. 

### Client `track_order`
- Payload strict `{ slug, token }`, `slug`, `token` 32 hex. 
- Public. Rate limit par socket. `orderId`. Salle `o:{orderId}`. 
- Accusé `{ok:true}` ; `{ok:false}`. Jeton inconnu / autre restaurant / invalide indiscernable. 
- Requête `orders.track_token` sous `withTenant`. 
- Aucune donnée d'autre commande. 
- Autres messages : accusé `{ok:false}` si fonction fournie. 

### Événements serveur
#### `order:new`
- Destinataires kitchen+floor. 
- Charge `{ orderId, number, status, serviceType }`. Jamais nom, téléphone, adresse, `trackToken`, prix. 
#### `order:status`
- Destinataires kitchen+floor + `o:{orderId}`. 
- Charge `{ orderId, status }`. 
#### `payment:update`
- Destinataires floor + `o:{orderId}`. 
- Charge `{ orderId, paymentId, status }`. 
- Émis **après `COMMIT`** ; transaction échoue = aucun événement ; base seule source de vérité. Les clients rechargent via HTTP. Rooms `u:{userId}` historiques non utilisées pour événements commandes. 

## Fichiers serveur / SPA

### `WEB_DIST_DIR`
- Facultatif. Si défini + dossier existe, `express.static`. 
- `GET` non `/api`, `/socket.io`, `/uploads`, `/health`, non fichier existant : `index.html`. 
- `GET` inconnu sous `/api`, `/socket.io`, `/uploads`, `/health`, `/health/live` : `404` JSON. Non-GET : `404`. 
- `Cache-Control` `no-cache` `index.html`. Fichiers avec hachage en nom : `public, max-age=31536000, immutable`. En-têtes sécurité conservés. 
- **Route `GET /*spaFallback`** dans le contrat runtime ; non listée dans `nonTenantRoutes`. 

### `GET /*` (SPA fallback)
- **Accès :** public. 
- **Corps :** aucun. 
- **Succès `200` :** `index.html`. 
- **Erreurs :** `404`. 

## CORS + sécurité + journaux

- Helmet ; `X-Powered-By` off ; `Cross-Origin-Resource-Policy=cross-origin` ; HSTS seulement `COOKIE_SECURE`. 
- CORS `GET,POST,PATCH,DELETE,OPTIONS`, `Content-Type`,`Authorization`,`Idempotency-Key`, credentials pour origine autorisée. 
- `OPTIONS`. 
- `TRUST_PROXY`. 
- `X-Request-Id`. 
- JSON logs `level,message,timestamp,method,path,status,durationMs,requestId,userId`, masking `authorization`,`cookie`,`password`,`token`,`refreshToken`,`trackToken`,`contactPhone`,`deliveryAddress`, `resetCode`,`currentPassword`,`newPassword`. 
- **Arrêt**. 

## Seed

### `npm run seed:demo`
- **Accès système :** propriétaire `MIGRATION_DATABASE_URL`, **jamais production**, **tests uniquement base test** pour vérification. 
- Idempotent. `--reset-demo`. Crée `demo-resto`, `Chez Demo`, `demo-*@kitchenpulse.test`, mot de passe commun renvoyé par le script, roles, 4 catégories + 15 plats, 8 tables, commandes + une payée. 
- Sortie limitée identifiants + QR `/r/demo-resto?t=<jeton>`. 

<!-- Route registry checks : generated routes are listed as `METHOD PATH`. -->
