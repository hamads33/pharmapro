#!/bin/bash
# Use libpq service names, protected PGPASSFILE and an age recipient.
set -euo pipefail
umask 077
: "${BACKUP_DIR:?}" "${AGE_RECIPIENT:?}" "${REMOTE:?remote rclone path required}"
test -d "$BACKUP_DIR" && test ! -L "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/backup.lock"
flock -n 9
for instance in one two three vendor; do
 name="$instance-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
 tmp=$(mktemp "$BACKUP_DIR/.backup.XXXXXXXX")
 trap 'rm -f -- "$tmp"' EXIT
 PGSERVICE="pp_${instance}_backup" pg_dump -Fc -Z1 --no-password | age -r "$AGE_RECIPIENT" >"$tmp"
 test -s "$tmp"
 ln "$tmp" "$BACKUP_DIR/$name"
 rm -- "$tmp"
 rclone copyto "$BACKUP_DIR/$name" "$REMOTE/$name" --immutable --transfers 1 --checkers 1
 rclone check "$BACKUP_DIR" "$REMOTE" --include "/$name" --one-way --download --checkers 1
 find "$BACKUP_DIR" -maxdepth 1 -type f -name "$instance-????????T??????Z.dump.age" -mtime +7 -delete
done
