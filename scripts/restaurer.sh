#!/bin/sh
set -eu

# Restaure une sauvegarde KitchenPulse dans une base vide.
# Usage : ./scripts/restaurer.sh sauvegardes/kitchenpulse_YYYY-MM-DD_HH-MM-SS.sql.gz
#
# Prérequis :
# - Docker Compose est installé.
# - Le fichier .env est configuré (POSTGRES_USER, POSTGRES_DB).
# - La base cible est vide (nouveau volume ou base recréée).

if [ "${1:-}" = "" ]; then
  echo "Usage: $0 <fichier.sql.gz>"
  echo "Exemple: $0 sauvegardes/kitchenpulse_2026-05-13_02-00-00.sql.gz"
  exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "$BACKUP_FILE" ]; then
  echo "Fichier introuvable: $BACKUP_FILE"
  exit 1
fi

# Lit POSTGRES_USER/POSTGRES_DB depuis .env si présents, sinon valeurs par défaut.
POSTGRES_USER_VALUE="${POSTGRES_USER:-kp_owner}"
POSTGRES_DB_VALUE="${POSTGRES_DB:-kitchenpulse}"
if [ -f ".env" ]; then
  ENV_USER=$(grep -E '^POSTGRES_USER=' .env | tail -n 1 | cut -d= -f2- || true)
  ENV_DB=$(grep -E '^POSTGRES_DB=' .env | tail -n 1 | cut -d= -f2- || true)
  if [ -n "$ENV_USER" ]; then POSTGRES_USER_VALUE="$ENV_USER"; fi
  if [ -n "$ENV_DB" ]; then POSTGRES_DB_VALUE="$ENV_DB"; fi
fi

echo "Sauvegarde : $BACKUP_FILE"
echo "Base cible : $POSTGRES_DB_VALUE (utilisateur $POSTGRES_USER_VALUE)"
echo ""
echo "ATTENTION : la restauration doit se faire sur une base vide."
echo "Si la base contient déjà des données, arrêtez tout et recréez le volume db."
printf "Continuer ? (oui/non) : "
read -r CONFIRM
if [ "$CONFIRM" != "oui" ]; then
  echo "Restauration annulée."
  exit 0
fi

echo "[restore] Vérification du service db..."
docker compose ps db >/dev/null

echo "[restore] Restauration en cours..."
gunzip -c "$BACKUP_FILE" | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER_VALUE" -d "$POSTGRES_DB_VALUE"

echo "[restore] Restauration terminée."
echo "Redémarrez l'application : docker compose restart app"
