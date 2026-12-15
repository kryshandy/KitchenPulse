# Écarts contractuels rencontrés par le web

Ce fichier consigne les écarts ou limites du contrat décrit dans `docs/API.md` qui ont nécessité
une adaptation côté client. Le backend n'a pas été modifié dans le cadre du frontend `web/`.

## `GET /api/v1/r/:slug`

- La fiche publique du restaurant renvoie ses champs en `snake_case`
  (`offers_dine_in`, `created_at`, `updated_at`, etc.) alors que la plupart des autres réponses
  utilisent `camelCase`. Le client convertit explicitement ces champs dans
  `web/src/lib/types.ts` (`toRestaurantPublic`).
- La fiche publique n'expose pas les couleurs du thème. Le thème du restaurant ne peut donc pas
  être appliqué depuis cette route ; le client n'utilise que le thème clair/sombre local.
  Les couleurs éventuellement renvoyées par l'annuaire sont validées `^#[0-9A-Fa-f]{6}$`
  avant d'être injectées dans les variables CSS.

## Commandes

- `order_items` n'a pas de note par ligne ; seules les notes au niveau de la commande existent.
  L'interface n'affiche donc qu'une note globale.
- Le suivi public renvoie `paymentStatus` (`unpaid`/`pending`/`paid`) sans identifiant de paiement :
  le client n'affiche aucun identifiant de paiement sur l'écran public.

## Notes de sécurité client

- Le jeton d'accès reste en mémoire ; aucune session persistante n'est stockée dans `localStorage`.
  Au chargement, une seule requête `POST /api/v1/auth/refresh` restaure la session, puis
  `GET /api/v1/auth/me` recharge le profil.
- Les jetons de suivi utilisateur et le jeton de table `?t=` sont stockés uniquement après
  validation de leur format, sous les clés autorisées `kp_track_*` et `kp_table_*`.
