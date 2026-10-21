#!/usr/bin/env bash
# PostgreSQL archive_command: copy one WAL segment to the local archive, refuse to overwrite,
# fsync. Installed as /usr/local/bin/pharmapro-wal-archive. Off-site copies: see backup/README.md.
set -euo pipefail
src="$1"; name="$2"; dest_dir="${PHARMAPRO_WAL_DIR:-/var/backups/pharmapro/wal}"
[ -f "$dest_dir/$name" ] && { cmp -s "$src" "$dest_dir/$name" && exit 0 || exit 1; }
cp "$src" "$dest_dir/$name.partial" && sync "$dest_dir/$name.partial" && mv "$dest_dir/$name.partial" "$dest_dir/$name"
