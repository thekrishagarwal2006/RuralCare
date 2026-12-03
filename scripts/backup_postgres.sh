#!/usr/bin/env bash
set -euo pipefail

# Automated compressed PostgreSQL backup for RuralCare production deployments
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
CONTAINER_NAME="${POSTGRES_CONTAINER:-ruralcare_postgres_prod}"
DB_NAME="${POSTGRES_DB:-ruralcare}"
DB_USER="${POSTGRES_USER:-ruralcare_user}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
OUT_FILE="$BACKUP_DIR/ruralcare_${STAMP}.sql.gz"

echo "Creating compressed backup: $OUT_FILE"
docker exec "$CONTAINER_NAME" pg_dump -U "$DB_USER" "$DB_NAME" | gzip > "$OUT_FILE"

echo "Pruning backups older than $RETENTION_DAYS days..."
find "$BACKUP_DIR" -type f -name "ruralcare_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete
echo "Backup completed successfully."
