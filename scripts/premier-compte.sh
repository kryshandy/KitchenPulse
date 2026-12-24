#!/bin/sh
set -eu

# Crée le premier compte propriétaire puis le premier restaurant via l'API locale.
# Aucun mot de passe par défaut : les valeurs sont saisies interactivement.

BASE_URL="${BASE_URL:-http://localhost:3002}"

printf 'Prénom : '
read -r FIRST_NAME
printf 'Nom : '
read -r LAST_NAME
printf 'Email : '
read -r EMAIL
printf 'Mot de passe (8 caractères minimum) : '
stty -echo 2>/dev/null || true
read -r PASSWORD
stty echo 2>/dev/null || true
printf '\n'
printf 'Nom du restaurant : '
read -r RESTAURANT_NAME
printf 'Slug du restaurant (minuscules, chiffres, tirets, ex: chez-marie) : '
read -r RESTAURANT_SLUG
printf 'Ville (optionnel) : '
read -r CITY

echo ""
echo "[1/3] Création du compte..."
REGISTER_PAYLOAD=$(cat <<JSON
{"email":"$EMAIL","password":"$PASSWORD","firstName":"$FIRST_NAME","lastName":"$LAST_NAME"}
JSON
)
REGISTER_RESPONSE=$(curl -sS -w "\n__HTTP_STATUS__%{http_code}" -X POST "$BASE_URL/api/v1/auth/register" \
  -H "Content-Type: application/json" \
  -d "$REGISTER_PAYLOAD")
REGISTER_BODY=$(echo "$REGISTER_RESPONSE" | sed '$d')
REGISTER_STATUS=$(echo "$REGISTER_RESPONSE" | tail -n 1 | sed 's/__HTTP_STATUS__//')
if [ "$REGISTER_STATUS" -lt 200 ] || [ "$REGISTER_STATUS" -ge 300 ]; then
  echo "Échec de la création du compte (HTTP $REGISTER_STATUS)."
  echo "$REGISTER_BODY"
  exit 1
fi
echo "Compte créé."

echo "[2/3] Connexion..."
LOGIN_PAYLOAD=$(cat <<JSON
{"email":"$EMAIL","password":"$PASSWORD"}
JSON
)
LOGIN_RESPONSE=$(curl -sS -w "\n__HTTP_STATUS__%{http_code}" -X POST "$BASE_URL/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d "$LOGIN_PAYLOAD")
LOGIN_BODY=$(echo "$LOGIN_RESPONSE" | sed '$d')
LOGIN_STATUS=$(echo "$LOGIN_RESPONSE" | tail -n 1 | sed 's/__HTTP_STATUS__//')
if [ "$LOGIN_STATUS" -lt 200 ] || [ "$LOGIN_STATUS" -ge 300 ]; then
  echo "Échec de la connexion (HTTP $LOGIN_STATUS)."
  echo "$LOGIN_BODY"
  exit 1
fi

ACCESS_TOKEN=$(echo "$LOGIN_BODY" | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')
if [ -z "$ACCESS_TOKEN" ]; then
  echo "Impossible de lire le jeton d'accès. Réponse :"
  echo "$LOGIN_BODY"
  exit 1
fi
echo "Connecté."

echo "[3/3] Création du restaurant..."
if [ -n "$CITY" ]; then
  RESTAURANT_PAYLOAD=$(cat <<JSON
{"name":"$RESTAURANT_NAME","slug":"$RESTAURANT_SLUG","city":"$CITY"}
JSON
)
else
  RESTAURANT_PAYLOAD=$(cat <<JSON
{"name":"$RESTAURANT_NAME","slug":"$RESTAURANT_SLUG"}
JSON
)
fi

RESTAURANT_RESPONSE=$(curl -sS -w "\n__HTTP_STATUS__%{http_code}" -X POST "$BASE_URL/api/v1/restaurants" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -d "$RESTAURANT_PAYLOAD")
RESTAURANT_BODY=$(echo "$RESTAURANT_RESPONSE" | sed '$d')
RESTAURANT_STATUS=$(echo "$RESTAURANT_RESPONSE" | tail -n 1 | sed 's/__HTTP_STATUS__//')
if [ "$RESTAURANT_STATUS" -lt 200 ] || [ "$RESTAURANT_STATUS" -ge 300 ]; then
  echo "Échec de la création du restaurant (HTTP $RESTAURANT_STATUS)."
  echo "$RESTAURANT_BODY"
  exit 1
fi

echo "Restaurant créé."
echo "$RESTAURANT_BODY"
echo ""
echo "Prochaine étape : connectez-vous dans l'application avec ce compte, puis demandez l'activation du restaurant à un administrateur plateforme si nécessaire."
