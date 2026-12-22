-- Use only in a new isolated cluster, with psql -X -v ON_ERROR_STOP=1.
-- Roles start without passwords. Provision SCRAM passwords via interactive \password.
WITH instances(n) AS (VALUES ('one'),('two'),('three'),('vendor')),
roles AS (SELECT 'pp_'||n||'_'||kind AS name FROM instances CROSS JOIN (VALUES ('owner'),('runtime'),('backup')) AS k(kind))
SELECT format('CREATE ROLE %I LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE',name)
FROM roles WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname=name)
\gexec
WITH instances(n) AS (VALUES ('one'),('two'),('three'),('vendor'))
SELECT format('CREATE DATABASE %I OWNER %I','pp_'||n,'pp_'||n||'_owner')
FROM instances WHERE NOT EXISTS(SELECT FROM pg_database WHERE datname='pp_'||n)
\gexec
WITH instances(n) AS (VALUES ('one'),('two'),('three'),('vendor'))
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC; GRANT CONNECT ON DATABASE %I TO %I,%I','pp_'||n,'pp_'||n,'pp_'||n||'_runtime','pp_'||n||'_backup') FROM instances
\gexec
