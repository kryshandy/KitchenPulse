#!/bin/sh
set -eu

# Planifie la sauvegarde chaque nuit à 02:00 heure du Cameroun (UTC+1, sans changement d'heure).
# Ne dépend pas de tzdata : calcul arithmétique sur l'heure UTC (02:00 Cameroun = 01:00 UTC).
# Exécute backup.sh dans le même processus shell, donc les variables d'environnement
# du conteneur (PGHOST, PGUSER, PGPASSWORD, PGDATABASE, BACKUP_RETENTION_DAYS, etc.)
# sont transmises automatiquement.

BACKUP_SCRIPT="${BACKUP_SCRIPT:-/tmp/backup.sh}"
TARGET_HOUR_UTC="${BACKUP_TARGET_HOUR_UTC:-1}"
TARGET_MINUTE_UTC="${BACKUP_TARGET_MINUTE_UTC:-0}"

echo "[backup-scheduler] Planification active: chaque nuit à 02:00 Africa/Douala (01:00 UTC), conservation ${BACKUP_RETENTION_DAYS:-14} jours."

while true; do
  NOW_H=$(date -u +%H)
  NOW_M=$(date -u +%M)
  NOW_S=$(date -u +%S)
  SEC_NOW=$((10#$NOW_H * 3600 + 10#$NOW_M * 60 + 10#$NOW_S))
  SEC_TARGET=$((TARGET_HOUR_UTC * 3600 + TARGET_MINUTE_UTC * 60))

  if [ "$SEC_NOW" -lt "$SEC_TARGET" ]; then
    SLEEP_SEC=$((SEC_TARGET - SEC_NOW))
  else
    SLEEP_SEC=$((86400 - SEC_NOW + SEC_TARGET))
  fi

  echo "[backup-scheduler] Prochaine sauvegarde dans ${SLEEP_SEC}s (cible 02:00 Africa/Douala / 01:00 UTC)."
  sleep "$SLEEP_SEC"

  echo "[backup-scheduler] Lancement de la sauvegarde..."
  if "$BACKUP_SCRIPT"; then
    echo "[backup-scheduler] Sauvegarde réussie."
  else
    echo "[backup-scheduler] ERREUR: la sauvegarde a échoué (nouvel essai dans 24h)."
  fi

  # Évite une double exécution si l'heure est atteinte deux fois.
  sleep 60
done
