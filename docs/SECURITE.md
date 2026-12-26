# Sécurité — nœud restaurant local

## Secrets

- Les secrets sont uniquement dans le fichier `.env` (mots de passe PostgreSQL, `APP_DB_PASSWORD`, `JWT_ACCESS_SECRET`).
- `.env` est ignoré par Git (`.gitignore`). Ne le commitez jamais.
- `.env.example` ne contient que des valeurs fictives (`CHANGER_...`).
- Ne réutilisez pas les mêmes mots de passe entre `POSTGRES_PASSWORD` et `APP_DB_PASSWORD`.

## Réseau local (HTTP)

La configuration par défaut est prévue pour un réseau local de restaurant en HTTP :

- `COOKIE_SECURE=false` : les cookies de session fonctionnent en HTTP. En HTTPS, mettez `true`.
- `TRUST_PROXY=0` : l'API n'accorde pas de confiance à `X-Forwarded-For`. Si vous ajoutez un reverse proxy, mettez le nombre de proxys de confiance.
- `CORS_ORIGINS` vide : pas d'origine web cross-origin supplémentaire par défaut.

## Exposition réseau

- Un seul port est exposé sur la machine : `APP_PORT` (par défaut 3002), pour l'application (API + site).
- PostgreSQL n'écoute que sur le réseau Docker interne (`internal`) : aucun port base de données exposé.
- Le service de sauvegarde n'expose aucun port.

## Page blanche sur un téléphone en HTTP (CSP)

Page blanche sur un téléphone en HTTP : la directive upgrade-insecure-requests doit être absente de l'en-tête CSP quand COOKIE_SECURE=false.

En HTTP local (`COOKIE_SECURE=false`), helmet n'émet pas `upgrade-insecure-requests` dans `Content-Security-Policy` afin que le navigateur charge le site et ses fichiers en HTTP. Avec `COOKIE_SECURE=true` (HTTPS), la directive est conservée.

## Risque HTTP local

En HTTP sur Wi-Fi, le trafic (y compris les jetons de session) peut être observé par une personne connectée au même réseau. Mesures de réduction du risque :

- Utiliser un Wi-Fi restaurant protégé (WPA2/WPA3), mot de passe fort, réseau invités séparé si possible.
- Réserver l'accès physique au serveur.
- Ne pas exposer le port de l'application sur Internet.

## Étape suivante : HTTPS (recommandé)

Placez un reverse proxy HTTPS local devant KitchenPulse (Caddy, Nginx ou Traefik) avec un certificat.

Après mise en place HTTPS :

1. Configurez le proxy pour transférer vers `http://app:3002` (ou `localhost:APP_PORT`).
2. Dans `.env` :
   - `COOKIE_SECURE=true`
   - `TRUST_PROXY=1` (ou le nombre de proxys)
   - `CORS_ORIGINS=https://adresse-locale` si nécessaire
3. Redémarrez : `docker compose up -d`
4. Testez la connexion, le rafraîchissement de session et les QR codes avec l'URL HTTPS.

> Cette étape demande un nom local/DNS et un certificat (auto-signé interne ou ACME local). Testez avant mise en service.
