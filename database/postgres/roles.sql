-- Least-privilege runtime role for the PharmaPro API (M4A). Run as the database OWNER (the role
-- that runs `pnpm db:pg:migrate`) after every migration:
--
--   psql "$MIGRATOR_URL" -v app_role=pharmapro_app -f database/postgres/roles.sql
--
-- The API then connects as :app_role (DATABASE_URL), the migrator only for migrations. The runtime
-- role can read and write rows but cannot create, alter or drop tables, cannot disable the
-- immutability triggers on the sync event log, and cannot read other databases. Create the role
-- itself (LOGIN, a strong password, NOINHERIT) with your provider's tooling first.

\set ON_ERROR_STOP on
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
-- The migration ledger is the migrator's: the API may read it (health) but never change it.
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM :"app_role";
-- Support audit is append-only even if a runtime credential is compromised.
REVOKE UPDATE, DELETE, TRUNCATE ON owner_support_audit FROM :"app_role";
REVOKE UPDATE, DELETE, TRUNCATE ON owner_support_access_requests FROM :"app_role";
