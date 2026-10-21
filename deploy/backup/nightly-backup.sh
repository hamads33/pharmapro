#!/usr/bin/env bash
# Nightly cloud backup (run by cron as the postgres user):
#  - a logical dump (pg_dump custom format) for simple restores and the monthly restore test;
#  - a physical base backup weekly (Sunday) which, with the archived WAL, allows point-in-time recovery;
#  - retention: 14 dumps, 4 base backups, WAL older than the oldest kept base backup removed;
#  - optional off-site copy: set OFFSITE_CMD, e.g. "rclone copy {} remote:pharmapro-backups".
set -euo pipefail
root="${PHARMAPRO_BACKUP_DIR:-/var/backups/pharmapro}"; db="${PHARMAPRO_DB:-pharmapro}"
day=$(date +%F); mkdir -p "$root/dumps" "$root/base" "$root/wal"
pg_dump --format=custom --file "$root/dumps/$db-$day.pgc.partial" "$db"
mv "$root/dumps/$db-$day.pgc.partial" "$root/dumps/$db-$day.pgc"
sha256sum "$root/dumps/$db-$day.pgc" > "$root/dumps/$db-$day.pgc.sha256"
if [ "$(date +%u)" = 7 ] || [ -z "$(ls -A "$root/base")" ]; then
  pg_basebackup -D "$root/base/$day" -Ft -z -X none --checkpoint=fast
fi
ls -1t "$root/dumps"/*.pgc | tail -n +15 | while read -r f; do rm -f "$f" "$f.sha256"; done
ls -1dt "$root/base"/*/ | tail -n +5 | xargs -r rm -rf
oldest=$(ls -1dt "$root/base"/*/ | tail -1)
[ -n "$oldest" ] && find "$root/wal" -type f ! -newer "$oldest" -delete
if [ -n "${OFFSITE_CMD:-}" ]; then ${OFFSITE_CMD//\{\}/$root}; fi
echo "backup ok $day"
