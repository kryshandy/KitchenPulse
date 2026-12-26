#!/bin/sh
set -eu

# Restaure une sauvegarde KitchenPulse dans la base existante.
# Usage : ./scripts/restaurer.sh sauvegardes/kitchenpulse_YYYY-MM-DD_HH-MM-SS.dump
#
# Prérequis :
# - Docker Compose est installé.
# - Le fichier .env est configuré (POSTGRES_USER, POSTGRES_DB).
# - L'application a déjà démarré une fois (migrations appliquées, rôle kp_app créé).

if [ "${1:-}" = "" ]; then
  echo "Usage: $0 <fichier.dump>"
  echo "Exemple: $0 sauvegardes/kitchenpulse_2026-05-13_02-00-00.dump"
  exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "$BACKUP_FILE" ]; then
  echo "Fichier introuvable: $BACKUP_FILE"
  exit 1
fi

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
echo "ATTENTION : cette opération restaure la sauvegarde dans la base existante."
echo "Les objets restaurés seront remplacés (pg_restore --clean --if-exists --no-owner)."
echo "L'application doit avoir été démarrée une fois auparavant (migrations/rôle kp_app)."
printf "Continuer ? (oui/non) : "
read -r CONFIRM
if [ "$CONFIRM" != "oui" ]; then
  echo "Restauration annulée."
  exit 0
fi

echo "[restore] Arrêt de l'application..."
docker compose stop app

echo "[restore] Restauration en cours..."
cat "$BACKUP_FILE" | docker compose exec -T db pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER_VALUE" -d "$POSTGRES_DB_VALUE"

echo "[restore] Redémarrage de l'application..."
docker compose start app

echo "[restore] Restauration terminée."
echo "Vérifiez : docker compose ps && docker compose logs --tail=50 app"
