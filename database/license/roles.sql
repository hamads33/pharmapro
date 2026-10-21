-- Least-privilege runtime role for the LICENSING server (M5). Run as the licensing database's
-- owner after every migration:
--
--   psql "$LICENSE_MIGRATOR_URL" -v app_role=pharmapro_license_app -f database/license/roles.sql
--
-- This role exists only in the licensing database; the pharmacy cloud API's roles have no
-- access to it (and this role has none to the pharmacy database).

\set ON_ERROR_STOP on
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM :"app_role";
-- Audit and history are append-only for the application (the triggers also enforce it).
REVOKE UPDATE, DELETE ON license_audit, license_status_changes, customer_notes FROM :"app_role";
GRANT UPDATE (ip_hash) ON license_audit TO :"app_role";
-- Signing-key metadata is managed by the vendor CLI as the owner role, not by the web app.
REVOKE INSERT, UPDATE, DELETE ON signing_keys FROM :"app_role";
