#!/usr/bin/env bash
# Creates the PharmaPro cloud database with separate roles (M4C):
#   pharmapro_migrator  owns the schema; used ONLY for migrations (no login from the API)
#   pharmapro_app       runtime role of the API: row privileges only (database/postgres/roles.sql)
# Idempotent. Refuses to run without --authorized (it creates roles and a database).
#
#   sudo -u postgres deploy/postgres/setup.sh --authorized [--db pharmapro] [--prefix pharmapro]
#
# Passwords are generated here and written ONLY to /etc/pharmapro/*.env (mode 600) unless
# --print-only is given (then they are printed once for a secrets manager).
set -euo pipefail
here="$(cd "$(dirname "$0")/../.." && pwd)"
db=pharmapro; prefix=pharmapro; authorized=0; envdir=/etc/pharmapro; print_only=0; psql_conn=()
while [ $# -gt 0 ]; do
  case "$1" in
    --authorized) authorized=1 ;;
    --db) db="$2"; shift ;;
    --prefix) prefix="$2"; shift ;;
    --env-dir) envdir="$2"; shift ;;
    --print-only) print_only=1 ;;
    --host) psql_conn+=(-h "$2"); shift ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
  shift
done
[ $authorized -eq 1 ] || { echo "Refusing: pass --authorized only after the owner/operator approved this server (see docs/runbooks/POSTGRES_DEPLOYMENT.md)."; exit 2; }
[[ "$db" =~ ^[a-z_][a-z0-9_]*$ && "$prefix" =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "invalid name"; exit 2; }
migrator="${prefix}_migrator"; app="${prefix}_app"
pw() { openssl rand -base64 33 | tr -d '/+=' | cut -c1-40; }
q() { psql "${psql_conn[@]}" -v ON_ERROR_STOP=1 -qAt "$@"; }

mig_pw=$(pw); app_pw=$(pw)
exists_role() { [ "$(q -c "SELECT 1 FROM pg_roles WHERE rolname = '$1'")" = 1 ]; }
if exists_role "$migrator"; then echo "role $migrator exists (password unchanged)"; mig_pw=""; else
  q -c "CREATE ROLE $migrator LOGIN PASSWORD '$mig_pw' NOSUPERUSER NOCREATEROLE NOCREATEDB"; fi
if exists_role "$app"; then echo "role $app exists (password unchanged)"; app_pw=""; else
  q -c "CREATE ROLE $app LOGIN PASSWORD '$app_pw' NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT CONNECTION LIMIT 30"; fi
if [ "$(q -c "SELECT 1 FROM pg_database WHERE datname = '$db'")" != 1 ]; then
  q -c "CREATE DATABASE $db OWNER $migrator ENCODING 'UTF8' TEMPLATE template0"
fi
q -d "$db" -c "REVOKE ALL ON DATABASE $db FROM PUBLIC; GRANT CONNECT ON DATABASE $db TO $app, $migrator;"
q -d "$db" -c "ALTER SCHEMA public OWNER TO $migrator; REVOKE ALL ON SCHEMA public FROM PUBLIC;"
echo "Database $db, roles $migrator (owner) and $app (runtime) ready."

if [ -n "$mig_pw$app_pw" ]; then
  if [ $print_only -eq 1 ]; then
    echo "Store these once in your secrets manager (they are not saved anywhere):"
    [ -n "$mig_pw" ] && echo "MIGRATOR_PASSWORD=$mig_pw"
    [ -n "$app_pw" ] && echo "APP_PASSWORD=$app_pw"
  else
    install -d -m 700 "$envdir"
    umask 077
    [ -n "$mig_pw" ] && echo "DATABASE_URL=postgres://$migrator:$mig_pw@127.0.0.1:5432/$db" > "$envdir/migrator.env"
    [ -n "$app_pw" ] && echo "DATABASE_URL=postgres://$app:$app_pw@127.0.0.1:5432/$db" > "$envdir/app-db.env"
    echo "Connection strings written to $envdir (mode 600)."
  fi
fi
echo "Next: run migrations as $migrator, then: psql -d $db -v app_role=$app -f $here/database/postgres/roles.sql"
