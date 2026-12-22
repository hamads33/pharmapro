#!/bin/sh
# Disposable CI, run from goapp. No host PostgreSQL listener needed.
set -eu
export GOFLAGS=-buildvcs=false CGO_ENABLED=0
tmp=$(mktemp -d)
name=pp-it-$(basename "$tmp" | tr 'A-Z' 'a-z')
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf -- "$tmp"' EXIT
go test -c -o "$tmp/cloud.test" .
for pkg in auth syncapi support license; do go test -c -o "$tmp/$pkg.test" "./$pkg"; done
go build -o "$tmp/api" .
go build -o "$tmp/licensing" ./license
cp -R ../database "$tmp/"
cp ops/*.sql ops/check-isolation.sh "$tmp/"
docker run --network none --name "$name" -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" -d postgres:16-alpine >/dev/null
docker cp "$tmp/." "$name:/tmp/"
docker exec -i "$name" sh -es <<'TEST'
export PGUSER=postgres PGPASSWORD="$POSTGRES_PASSWORD"
cd /tmp
until pg_isready -h 127.0.0.1 >/dev/null; do sleep 1; done
base=postgres://postgres@localhost
export PG_MIGRATIONS_DIR=/tmp/database/postgres/migrations LICENSE_MIGRATIONS_DIR=/tmp/database/license/migrations
psql -X -v ON_ERROR_STOP=1 -f provision.sql
for n in one two three vendor; do
 db=pp_$n
 owner="postgres://${db}_owner@localhost/$db?sslmode=disable"
 if [ "$n" = vendor ]; then
  LICENSE_DATABASE_URL="$owner" ./licensing migrate
  domain=license
 else
  DATABASE_URL="$owner" ./api migrate
  domain=postgres
 fi
 psql -X -U "${db}_owner" -d "$db" -v app_role="${db}_runtime" -f "database/$domain/roles.sql"
done
sh check-isolation.sh
createdb go_test
createdb vendor_cli_test
mkdir -p /tmp/goapp/tests
cd /tmp/goapp/tests
export PP_EMPTY_TEST_DSN="$base/go_test?sslmode=disable"
export SYNC_TEST_DATABASE_URL="$PP_EMPTY_TEST_DSN"
export SUPPORT_DISPOSABLE_TEST_DATABASE_URL="$PP_EMPTY_TEST_DSN"
export LICENSE_CLI_TEST_DSN="$base/vendor_cli_test?sslmode=disable"
export LICENSE_EMPTY_TEST_DSN="$base/pp_vendor?sslmode=disable"
export LICENSE_TEST_RUNTIME_DSN="postgres://pp_vendor_runtime@localhost/pp_vendor?sslmode=disable"
/tmp/cloud.test -test.v
/tmp/auth.test -test.v
/tmp/syncapi.test -test.v
psql -d go_test -c "insert into sync_installation(installation_id) values(repeat('f',32))"
/tmp/support.test -test.v
/tmp/license.test -test.v
TEST
