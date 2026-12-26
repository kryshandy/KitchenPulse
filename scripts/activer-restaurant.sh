#!/bin/sh
set -eu

# Active un restaurant en production locale (Docker).
# Usage : ./scripts/activer-restaurant.sh <email-proprietaire> <slug-restaurant>
#
# Actions (dans la base PostgreSQL du conteneur) :
# - donne le rôle plateforme "platform_admin" à l'utilisateur (email),
# - passe le restaurant au statut "active" (valeur de l'enum restaurant_status, migration 001).

if [ "${1:-}" = "" ] || [ "${2:-}" = "" ]; then
  echo "Usage: $0 <email-proprietaire> <slug-restaurant>"
  echo "Exemple: $0 proprietaire@exemple.com chez-marie"
  exit 1
fi

EMAIL="$1"
SLUG="$2"

POSTGRES_USER_VALUE="${POSTGRES_USER:-kp_owner}"
POSTGRES_DB_VALUE="${POSTGRES_DB:-kitchenpulse}"
if [ -f ".env" ]; then
  ENV_USER=$(grep -E '^POSTGRES_USER=' .env | tail -n 1 | cut -d= -f2- || true)
  ENV_DB=$(grep -E '^POSTGRES_DB=' .env | tail -n 1 | cut -d= -f2- || true)
  if [ -n "$ENV_USER" ]; then POSTGRES_USER_VALUE="$ENV_USER"; fi
  if [ -n "$ENV_DB" ]; then POSTGRES_DB_VALUE="$ENV_DB"; fi
fi

echo "Activation du restaurant '$SLUG' pour l'utilisateur '$EMAIL'..."
echo "Base : $POSTGRES_DB_VALUE (utilisateur $POSTGRES_USER_VALUE)"

docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER_VALUE" -d "$POSTGRES_DB_VALUE" \
  -v email="$EMAIL" -v slug="$SLUG" <<'SQL'
\set QUIET on
\set ON_ERROR_STOP on

SELECT id, email, platform_role
FROM users
WHERE lower(email) = lower(:'email');

UPDATE users
SET platform_role = 'platform_admin',
    updated_at = now()
WHERE lower(email) = lower(:'email');

SELECT id, slug, name, status
FROM restaurants
WHERE slug = :'slug';

UPDATE restaurants
SET status = 'active',
    updated_at = now()
WHERE slug = :'slug';

SELECT email, platform_role FROM users WHERE lower(email) = lower(:'email');
SELECT slug, name, status FROM restaurants WHERE slug = :'slug';
SQL

echo ""
echo "Terminé. Vérifiez que platform_role=platform_admin et status=active."
echo "Si le restaurant n'apparaît pas encore, reconnectez-vous dans l'application."
