#!/bin/sh
set -eu

BACKUP_DIR="/sauvegardes"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y-%m-%d_%H-%M-%S)"
TARGET="${BACKUP_DIR}/kitchenpulse_${TIMESTAMP}.sql.gz"
TMP_TARGET="${TARGET}.tmp"

mkdir -p "$BACKUP_DIR"

echo "[backup] Début de la sauvegarde: $TARGET"
pg_dump --format=plain --no-owner --no-privileges "$PGDATABASE" | gzip -9 > "$TMP_TARGET"
mv "$TMP_TARGET" "$TARGET"
echo "[backup] Sauvegarde terminée: $TARGET"

find "$BACKUP_DIR" -type f -name 'kitchenpulse_*.sql.gz' -mtime "+${RETENTION_DAYS}" -print -delete
echo "[backup] Nettoyage terminé (conservation ${RETENTION_DAYS} jours)."