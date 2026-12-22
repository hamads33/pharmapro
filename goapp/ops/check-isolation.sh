#!/bin/sh
# Run inside a disposable PostgreSQL container with the legacy migrations already applied.
# PGUSER must be the test cluster administrator. No live credentials.
set -eu
for n in one two three vendor; do
 db=pp_$n
 psql -X -d "$db" -v ON_ERROR_STOP=1 -v app_role="${db}_runtime" -v backup_role="${db}_backup" <<'SQL'
GRANT USAGE ON SCHEMA public TO :"backup_role";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO :"backup_role";
SELECT NOT has_table_privilege(:'app_role','schema_migrations','UPDATE')
 AND NOT has_schema_privilege(:'app_role','public','CREATE')
 AND NOT has_table_privilege(:'backup_role','schema_migrations','UPDATE')
 AND has_table_privilege(:'backup_role','schema_migrations','SELECT')
 AND NOT EXISTS(SELECT 1 FROM pg_database WHERE datname IN ('pp_one','pp_two','pp_three','pp_vendor')
  AND datname<>current_database() AND (has_database_privilege(:'app_role',datname,'CONNECT')
    OR has_database_privilege(:'backup_role',datname,'CONNECT'))) AS isolated \gset
\if :isolated
\echo isolation checks passed
\else
SELECT 1/0;
\endif
SQL
done

