#!/bin/sh
set -eu

# Crée le premier compte propriétaire puis le premier restaurant via l'API locale.
# Aucun mot de passe par défaut : les valeurs sont saisies interactivement.

BASE_URL="${BASE_URL:-http://localhost:3002}"

json_string() {
  # Échappement JSON minimal (backslash, guillemet, tabulation, retour chariot).
  # Les retours à la ligne ne sont pas attendus dans les champs saisis.
  printf '%s' "$1" | sed \
    -e 's/\\/\\\\/g' \
    -e 's/"/\\"/g' \
    -e 's/	/\\t/g' \
    -e 's/\r/\\r/g'
}

json_payload_register() {
  if command -v jq >/dev/null 2>&1; then
    jq -n --arg email "$EMAIL" --arg password "$PASSWORD" --arg firstName "$FIRST_NAME" --arg lastName "$LAST_NAME" \
      '{email:$email,password:$password,firstName:$firstName,lastName:$lastName}'
  else
    printf '{"email":"%s","password":"%s","firstName":"%s","lastName":"%s"}' \
      "$(json_string "$EMAIL")" "$(json_string "$PASSWORD")" "$(json_string "$FIRST_NAME")" "$(json_string "$LAST_NAME")"
  fi
}

json_payload_login() {
  if command -v jq >/dev/null 2>&1; then
    jq -n --arg identifier "$EMAIL" --arg password "$PASSWORD" \
      '{identifier:$identifier,password:$password}'
  else
    printf '{"identifier":"%s","password":"%s"}' \
      "$(json_string "$EMAIL")" "$(json_string "$PASSWORD")"
  fi
}

json_payload_restaurant() {
  if command -v jq >/dev/null 2>&1; then
    if [ -n "$CITY" ]; then
      jq -n --arg name "$RESTAURANT_NAME" --arg slug "$RESTAURANT_SLUG" --arg city "$CITY" \
        '{name:$name,slug:$slug,city:$city}'
    else
      jq -n --arg name "$RESTAURANT_NAME" --arg slug "$RESTAURANT_SLUG" \
        '{name:$name,slug:$slug}'
    fi
  else
    if [ -n "$CITY" ]; then
      printf '{"name":"%s","slug":"%s","city":"%s"}' \
        "$(json_string "$RESTAURANT_NAME")" "$(json_string "$RESTAURANT_SLUG")" "$(json_string "$CITY")"
    else
      printf '{"name":"%s","slug":"%s"}' \
        "$(json_string "$RESTAURANT_NAME")" "$(json_string "$RESTAURANT_SLUG")"
    fi
  fi
}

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
REGISTER_PAYLOAD=$(json_payload_register)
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
LOGIN_PAYLOAD=$(json_payload_login)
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
RESTAURANT_PAYLOAD=$(json_payload_restaurant)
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
echo "Prochaine étape : connectez-vous dans l'application, puis activez le restaurant avec scripts/activer-restaurant.sh (ou .ps1) si nécessaire."
