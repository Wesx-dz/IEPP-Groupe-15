#!/usr/bin/env bash
# Sauvegarde de la base SQLite (copie horodatée). À planifier (cron) et à tester en restauration.
set -euo pipefail
DB_PATH="${DB_PATH:-./data/gestion-personnel-iepp-groupe-15.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$BACKUP_DIR/gestion-personnel-iepp-groupe-15-$STAMP.sqlite"
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB_PATH" ".backup '$DEST'"
else
  cp "$DB_PATH" "$DEST"
fi
echo "Sauvegarde créée : $DEST"
# Conservation : supprimer les sauvegardes de plus de 30 jours
find "$BACKUP_DIR" -name 'gestion-personnel-iepp-groupe-15-*.sqlite' -mtime +30 -delete
