#!/bin/sh
set -eu

echo "[kitchenpulse] Application des migrations..."
node dist/migrate.js
echo "[kitchenpulse] Migrations terminées."
echo "[kitchenpulse] Démarrage de l'API..."
exec "$@"
