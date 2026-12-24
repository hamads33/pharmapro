#!/bin/bash
# Only for the disposable container started by rehearse.ps1. No network or host mounts.
set -euo pipefail
test -f /.dockerenv && test "$PP_REHEARSAL" = disposable
umask 077
cd /lab
unset POSTGRES_PASSWORD
export PGUSER=postgres
until pg_isready -h 127.0.0.1 >/dev/null; do sleep 1; done
for version in previous candidate; do
 (cd "$version" && sha256sum -c SHA256SUMS >/dev/null && chmod 755 api licensing)
done
chmod 755 /lab previous candidate
chmod -R a+rX /lab/ops
export PG_MIGRATIONS_DIR=/lab/candidate/postgres/migrations LICENSE_MIGRATIONS_DIR=/lab/candidate/license/migrations
psql -X -v ON_ERROR_STOP=1 -f ops/provision.sql >/dev/null
mkdir -p /etc/pharmapro/tls /lab/backups /lab/remote
export BACKUP_DIR=/lab/backups REMOTE=/lab/remote PGSERVICEFILE=/lab/backup.conf
age-keygen -o /lab/key 2>/dev/null
AGE_RECIPIENT=$(age-keygen -y /lab/key)
export AGE_RECIPIENT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=*.example.invalid' -addext 'subjectAltName=DNS:*.example.invalid' -keyout /etc/pharmapro/tls/private.key -out /etc/pharmapro/tls/fullchain.pem 2>/dev/null
openssl genpkey -algorithm ED25519 -out /lab/vendor.pem
printf 'events {}\nhttp { include /lab/ops/sites.conf; }\n' >/lab/nginx.conf
nginx -t -c /lab/nginx.conf
nginx -c /lab/nginx.conf
declare -A ports=([one]=4011 [two]=4012 [three]=4013 [vendor]=4100)
names=(one two three vendor)
for n in "${names[@]}"; do
 db=pp_$n
 adduser -D -H "pp-$n"
 owner="postgres://${db}_owner@localhost/$db?sslmode=disable"
 if [ "$n" = vendor ]; then
  chown pp-vendor /lab/vendor.pem
  chmod 600 /lab/vendor.pem
  LICENSE_DATABASE_URL="$owner" previous/licensing migrate
  domain=license
 else
  DATABASE_URL="$owner" previous/api migrate
  domain=postgres
 fi
 psql -X -U "${db}_owner" -d "$db" -v app_role="${db}_runtime" -f "previous/$domain/roles.sql" >/dev/null
 printf '[%s_backup]\ndbname=%s\nuser=%s_backup\n' "$db" "$db" "$db" >>"$PGSERVICEFILE"
 openssl rand -hex 32 >"$n.secret"
 openssl rand -hex 32 >"$n.mfa"
done
sh ops/check-isolation.sh
probe(){
 curl -sS --max-time 5 --cacert /etc/pharmapro/tls/fullchain.pem --resolve "$1.example.invalid:443:127.0.0.1" "https://$1.example.invalid/$2" "${@:3}"
}
for version in previous candidate previous; do
 pids=()
 for n in "${names[@]}"; do
  db=pp_$n
  dsn="postgres://${db}_runtime@localhost/$db?sslmode=disable"
  export GOMAXPROCS=1 GOMEMLIMIT=48MiB NODE_ENV=production
  if [ "$n" = vendor ]; then
   export LICENSE_DATABASE_URL="$dsn" HOST=127.0.0.1 PORT=4100 LICENSE_SIGNING_KID=fixture LICENSE_SIGNING_KEY_FILE=/lab/vendor.pem
   export LICENSE_ADMIN_ORIGINS=https://vendor.example.invalid LICENSE_SESSION_SECRET="$(cat "$n.secret")" LICENSE_MFA_KEY="$(cat "$n.mfa")"
   binary=licensing
  else
   export DATABASE_URL="$dsn" ADDR="127.0.0.1:${ports[$n]}" PUBLIC_ORIGIN="https://$n.example.invalid" TRUST_PROXY=1
   export OWNER_SESSION_SECRET="$(cat "$n.secret")" OWNER_MFA_KEY="$(cat "$n.mfa")"
   binary=api
  fi
  setpriv --reuid="pp-$n" --regid="pp-$n" --clear-groups "$version/$binary" >"$n.log" 2>&1 &
  pids+=("$!")
  unset DATABASE_URL LICENSE_DATABASE_URL OWNER_SESSION_SECRET OWNER_MFA_KEY LICENSE_SESSION_SECRET LICENSE_MFA_KEY
 done
 sleep 2
 for n in "${names[@]}"; do
  probe "$n" health -f | grep -q '"status":"ok"' || { tail -2 "$n.log"; exit 1; }
 done
 test "$(probe one health -H 'Host: two.example.invalid' -o /dev/null -w '%{http_code}')" = 421
 echo "$version TLS health x4 and mismatched host denial passed"
 if [ "$version" = candidate ]; then
  errors=0
  total=0
  while read -r id site method path; do
   args=()
   if [ "$method" = POST ]; then
    args=(-H "Content-Type: application/json" --data '{}')
   fi
   code=$(probe "$site" "${path#/}" -H "Origin: https://$site.example.invalid" -H 'X-Requested-With: XMLHttpRequest' "${args[@]}" -o /lab/response -w '%{http_code}')
   echo "ROUTE $id $site $method $path $code"
   total=$((total+1))
   case "$method $path" in
    "GET /health"|"GET /health/live"|"GET /vendor/v1/company"|"GET /sync/v1/status") expected=200;;
    "GET /updates/v1/manifest/stable") expected=404;;
    *" /owner/v1/auth/support/"*|"POST /owner/v1/support/read")
     expected=503
     grep -Eq 'disabled|not configured' /lab/response;;
    "POST /owner/v1/auth/"*|"POST /vendor/v1/auth/"*) expected=403;;
    "POST /sync/v1/enroll"|"POST /license/v1/"*) expected=400;;
    *) expected=401;;
   esac
   if [ "$code" != "$expected" ]; then echo "Mismatch $id expected $expected"; errors=$((errors+1)); fi
  done </lab/routes
  test "$total" = 97
  echo "Unexpected responses: $errors"
  for n in one two three; do
   psql -X -v ON_ERROR_STOP=1 -U "pp_${n}_runtime" -d "pp_$n" -c "INSERT INTO owner_accounts(id,email,display_name) VALUES(gen_random_uuid(),'$n@fixture.invalid','$n')" >/dev/null
  done
  psql -X -v ON_ERROR_STOP=1 -U pp_vendor_runtime -d pp_vendor -c "INSERT INTO vendor_admins(email,display_name,role) VALUES ('fixture@fixture.invalid','Fixture','auditor')" >/dev/null
  bash ops/backup.sh
  if age -d -i /lab/key < <(head -c 100 /lab/remote/one-*.age) >/dev/null 2>&1; then
   echo "Truncated ciphertext accepted" >&2
   exit 1
  fi
  echo "Truncated backup rejected"
  for n in "${names[@]}"; do
   db=pp_$n
   createdb "restore_$n"
   age -d -i /lab/key /lab/remote/"$n"-*.age | pg_restore -e -d "restore_$n"
   for target in "$db" "restore_$n"; do
    pg_dump --data-only --no-owner --no-privileges "$target" | sed '/^\\restrict /d;/^\\unrestrict /d' >"$target.data"
   done
   cmp "$db.data" "restore_$n.data"
   echo "$n encrypted restore matched"
  done
 fi
 kill -TERM "${pids[@]}"
 for pid in "${pids[@]}"; do wait "$pid"; done
 echo "$version clean shutdown"
 if [ "$version" = previous ] && [ -f /lab/pp_vendor.data ]; then
  for n in "${names[@]}"; do
   pg_dump --data-only --no-owner --no-privileges "pp_$n" | sed '/^\\restrict /d;/^\\unrestrict /d' >"rollback_$n.data"
   cmp "pp_$n.data" "rollback_$n.data"
  done
  echo "Previous version reopened all four databases without data drift"
 fi
done
test "$errors" = 0
cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events
