#!/usr/bin/env bash
# Nightly backup: export the D1 database to SQL and (optionally) copy it to an R2 bucket kept for backups.
# D1 Time Travel already allows restoring to any minute in the last 30 days on the paid plan; this adds an
# off-database copy for longer retention and restore drills. Usage: scripts/backup.sh [pilot|production]
set -euo pipefail
ENV="${1:-pilot}"; DB="kulfa-${ENV/production/prod}"; STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p backups
npx wrangler d1 export "$DB" --remote --env "$ENV" --output "backups/${DB}-${STAMP}.sql"
gzip -9 "backups/${DB}-${STAMP}.sql"
if [ -n "${BACKUP_BUCKET:-}" ]; then
  npx wrangler r2 object put "${BACKUP_BUCKET}/${DB}/${STAMP}.sql.gz" --file "backups/${DB}-${STAMP}.sql.gz" --remote
fi
echo "Backup written: backups/${DB}-${STAMP}.sql.gz"
# Restore drill (into a scratch database, never production):
#   npx wrangler d1 create kulfa-restore-test && npx wrangler d1 execute kulfa-restore-test --remote --file backups/<file>.sql
