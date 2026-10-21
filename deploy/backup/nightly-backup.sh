#!/usr/bin/env bash
# Nightly cloud backup (run by cron as the postgres user):
#  - a logical dump (pg_dump custom format) for simple restores and the monthly restore test;
#  - a physical base backup weekly (Sunday) which, with the archived WAL, allows point-in-time recovery;
#  - retention: 14 dumps, 4 base backups, archived WAL kept from the oldest kept base backup on;
#  - optional off-site copy: set OFFSITE_CMD, e.g. "rclone copy {} remote:pharmapro-backups".
set -euo pipefail
root="${PHARMAPRO_BACKUP_DIR:-/var/backups/pharmapro}"; db="${PHARMAPRO_DB:-pharmapro}"
day=$(date +%F); mkdir -p "$root/dumps" "$root/base" "$root/wal"
pg_dump --format=custom --file "$root/dumps/$db-$day.pgc.partial" "$db"
mv "$root/dumps/$db-$day.pgc.partial" "$root/dumps/$db-$day.pgc"
sha256sum "$root/dumps/$db-$day.pgc" > "$root/dumps/$db-$day.pgc.sha256"
if [ "$(date +%u)" = 7 ] || [ -z "$(ls -A "$root/base")" ]; then
  pg_basebackup -D "$root/base/$day" -Ft -z -X none --checkpoint=fast
  # Remember which archived WAL this base backup starts from (its .backup history file), so
  # cleanup never removes WAL that a kept base backup needs.
  ls -1t "$root/wal"/*.backup | head -1 | xargs -n1 basename > "$root/base/$day/START_WAL"
fi
ls -1t "$root/dumps"/*.pgc | tail -n +15 | while read -r f; do rm -f "$f" "$f.sha256"; done
ls -1dt "$root/base"/*/ | tail -n +5 | xargs -r rm -rf
oldest=$(ls -1dt "$root/base"/*/ | tail -1)
# WAL older than the oldest KEPT base backup's start is no longer needed (pg_archivecleanup keeps
# that start segment and everything after it). Never delete by file age: that loses the start.
if [ -n "$oldest" ] && [ -s "$oldest/START_WAL" ]; then pg_archivecleanup "$root/wal" "$(cat "$oldest/START_WAL")"; fi
if [ -n "${OFFSITE_CMD:-}" ]; then ${OFFSITE_CMD//\{\}/$root}; fi
echo "backup ok $day"
