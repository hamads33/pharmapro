#!/usr/bin/env bash
# Point-in-time recovery DRILL on SCRATCH clusters it creates itself (never a live server):
#  1. a primary with WAL archiving through deploy/backup/wal-archive.sh;
#  2. deploy/backup/nightly-backup.sh (dump + base backup);
#  3. synced data A, the recovery point T, then more synced data B;
#  4. the primary is "lost"; the base backup + archived WAL are restored to T on a new cluster;
#  5. the restored database must hold exactly A (not B) and pass `sync:admin verify`.
# Run as a user that can run initdb (e.g. postgres), from the repository root:
#   sudo -u postgres env PATH="$PATH" deploy/backup/pitr-drill.sh
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
bin=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
[ -x "$bin/initdb" ] || { echo "PostgreSQL server binaries not found"; exit 2; }
work=$(mktemp -d /tmp/pharmapro-pitr-XXXXXX); p1=55432; p2=55433
cleanup() { "$bin/pg_ctl" -D "$work/primary" stop -m immediate >/dev/null 2>&1 || true; "$bin/pg_ctl" -D "$work/restored" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT
step() { echo "== $*"; }
mkdir -p "$work/backups/wal"
step "primary cluster with WAL archiving"
"$bin/initdb" -D "$work/primary" -A trust -U postgres >/dev/null
cat >> "$work/primary/postgresql.conf" <<CONF
port = $p1
listen_addresses = '127.0.0.1'
unix_socket_directories = '$work'
wal_level = replica
archive_mode = on
archive_command = 'PHARMAPRO_WAL_DIR=$work/backups/wal $repo/deploy/backup/wal-archive.sh %p %f'
CONF
"$bin/pg_ctl" -D "$work/primary" -l "$work/primary.log" -w start >/dev/null
export PGHOST=$work PGPORT=$p1 PGUSER=postgres
"$bin/createdb" pharmapro
url="postgres://postgres@127.0.0.1:$p1/pharmapro"
(cd "$repo" && DATABASE_URL=$url pnpm -s --filter @pharmapro/api db:migrate) | tail -1
step "nightly backup script (dump + base backup)"
PATH="$bin:$PATH" PHARMAPRO_BACKUP_DIR=$work/backups PHARMAPRO_DB=pharmapro "$repo/deploy/backup/nightly-backup.sh"
step "synced data A"
a=$(cd "$repo" && pnpm -s exec tsx scripts/recovery/drill-ingest.ts "$url" A "$work/state.json")
echo "$a"
"$bin/psql" -qAt -d pharmapro -c "SELECT pg_switch_wal()" >/dev/null
sleep 2
target=$("$bin/psql" -qAt -d pharmapro -c "SELECT now()")
sleep 2
step "recovery point T = $target; synced data B after it"
b=$(cd "$repo" && pnpm -s exec tsx scripts/recovery/drill-ingest.ts "$url" B "$work/state.json")
echo "$b"
"$bin/psql" -qAt -d pharmapro -c "SELECT pg_switch_wal()" >/dev/null
sleep 3
"$bin/pg_ctl" -D "$work/primary" stop -m fast >/dev/null
step "primary lost; restoring base backup + WAL to T on a new cluster"
mkdir -m 700 "$work/restored"
tar -xzf "$(ls -d "$work"/backups/base/*/ | head -1)base.tar.gz" -C "$work/restored"
cat >> "$work/restored/postgresql.conf" <<CONF
port = $p2
archive_mode = off
restore_command = 'cp $work/backups/wal/%f %p'
recovery_target_time = '$target'
recovery_target_action = 'promote'
CONF
touch "$work/restored/recovery.signal"
"$bin/pg_ctl" -D "$work/restored" -l "$work/restored.log" -w -t 120 start >/dev/null || { tail -30 "$work/restored.log"; exit 1; }
for i in $(seq 1 60); do [ "$(PGPORT=$p2 "$bin/psql" -qAt -d pharmapro -c 'SELECT pg_is_in_recovery()')" = f ] && break; sleep 1; done
restored=$(PGPORT=$p2 "$bin/psql" -qAt -d pharmapro -c "SELECT count(*) FROM store_sales")
want=$(echo "$a" | sed -n 's/.*"sales":\([0-9]*\).*/\1/p'); after=$(echo "$b" | sed -n 's/.*"sales":\([0-9]*\).*/\1/p')
echo "sales: at A = $want, after B = $after, restored = $restored"
[ "$restored" = "$want" ] || { echo "PITR DRILL FAILED: restored $restored sales, expected $want"; exit 1; }
step "verify the restored cloud database"
(cd "$repo" && DATABASE_URL="postgres://postgres@127.0.0.1:$p2/pharmapro" pnpm -s --filter @pharmapro/api sync:admin verify) | grep -A12 "\"problems\"" | head -14
step "dump restore test with the operator script"
dump=$(ls -1 "$work"/backups/dumps/*.pgc | head -1)
(cd "$repo" && PGHOST=$work PGPORT=$p2 ADMIN_URL="postgres://postgres@127.0.0.1:$p2/postgres" deploy/../scripts/recovery/cloud-restore-test.sh "$dump") | tail -2
echo "PITR DRILL PASSED"
