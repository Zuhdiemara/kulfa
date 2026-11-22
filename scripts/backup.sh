#!/usr/bin/env bash
# Nightly backup: export the D1 database to SQL and (optionally) copy it to an R2 bucket kept for backups.
# D1 Time Travel already allows restoring to any minute in the last 30 days on the paid plan; this adds an
# off-database copy for longer retention and restore drills. Usage: scripts/backup.sh [pilot|production]
set -euo pipefail
umask 077
DEPLOY_ENV="${1:-pilot}"; DB="kulfa-${DEPLOY_ENV/production/prod}"; STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [ -z "${BACKUP_AGE_RECIPIENT:-}" ]; then
  echo "BACKUP_AGE_RECIPIENT is required; refusing to create a plaintext database backup." >&2
  exit 2
fi
command -v age >/dev/null || { echo "Install age to encrypt backups." >&2; exit 2; }
mkdir -p backups
npx wrangler d1 export "$DB" --remote --env "$DEPLOY_ENV" --output "backups/${DB}-${STAMP}.sql"
gzip -9 "backups/${DB}-${STAMP}.sql"
ARCHIVE="backups/${DB}-${STAMP}.sql.gz"
ENCRYPTED="${ARCHIVE}.age"
age -r "$BACKUP_AGE_RECIPIENT" -o "$ENCRYPTED" "$ARCHIVE"
rm -- "$ARCHIVE"
if [ -n "${BACKUP_BUCKET:-}" ]; then
  npx wrangler r2 object put "${BACKUP_BUCKET}/${DB}/${STAMP}.sql.gz.age" --file "$ENCRYPTED" --remote
fi
echo "Encrypted backup written: $ENCRYPTED"
# Restore drill (into a scratch database, never production):
#   age -d -o /tmp/kulfa-restore.sql.gz backups/<file>.age && gunzip /tmp/kulfa-restore.sql.gz
#   npx wrangler d1 create kulfa-restore-test && npx wrangler d1 execute kulfa-restore-test --remote --file /tmp/kulfa-restore.sql
