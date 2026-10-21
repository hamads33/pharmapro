#!/usr/bin/env bash
# Test-restores a PostgreSQL backup of the PharmaPro cloud into a NEW scratch database and verifies
# it. Never touches the live database. Run it after every provider backup policy change and at
# least monthly (docs/DISASTER_RECOVERY.md › Cloud test restore).
#
#   ADMIN_URL=postgres://user:pass@host:5432/postgres scripts/recovery/cloud-restore-test.sh dump.pgc [backup.sqlite]
#
# dump.pgc: `pg_dump --format=custom` of the cloud database (or a provider export).
# backup.sqlite (optional): a desktop backup from the same time, compared with the restore.
set -euo pipefail
dump="${1:?usage: cloud-restore-test.sh <dump.pgc> [desktop-backup.sqlite]}"
: "${ADMIN_URL:?set ADMIN_URL to a role that may create databases (not the production database)}"
scratch="pharmapro_restore_test_$(date +%Y%m%d%H%M%S)"
base="${ADMIN_URL%/*}"
here="$(cd "$(dirname "$0")/../.." && pwd)"

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -qc "CREATE DATABASE ${scratch}"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)" >/dev/null' EXIT
pg_restore --no-owner --no-privileges --exit-on-error -d "${base}/${scratch}" "$dump"
echo "Restored into ${scratch}. Checking migrations (must report nothing to apply)…"
DATABASE_URL="${base}/${scratch}" pnpm --dir "$here" --filter @pharmapro/api db:migrate
echo "Verifying the restored data…"
DATABASE_URL="${base}/${scratch}" pnpm --dir "$here" --filter @pharmapro/api sync:admin verify
if [ -n "${2:-}" ]; then
  echo "Comparing with the desktop backup ${2}…"
  DATABASE_URL="${base}/${scratch}" pnpm --dir "$here" exec tsx scripts/recovery/compare-backup.ts "$2" || true
fi
echo "Test restore finished; the scratch database is dropped on exit."
