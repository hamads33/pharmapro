-- M7A: explicit owner consent, independent of vendor service credentials.
CREATE TABLE owner_support_grants (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES owner_accounts(id),
  customer_id text NOT NULL,
  installation_id text NOT NULL REFERENCES sync_installation(installation_id),
  operator_id uuid NOT NULL,
  scopes text[] NOT NULL CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['accounts','overview']::text[]),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '1 hour')
);
CREATE TABLE owner_support_audit (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  action text NOT NULL,
  grant_id uuid,
  account_id uuid,
  operator_id uuid,
  detail text NOT NULL
);
CREATE FUNCTION protect_support_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'support audit is append-only'; END $$;
CREATE TRIGGER support_audit_immutable BEFORE UPDATE OR DELETE ON owner_support_audit
FOR EACH ROW EXECUTE FUNCTION protect_support_audit();
CREATE TRIGGER support_audit_no_truncate BEFORE TRUNCATE ON owner_support_audit
FOR EACH STATEMENT EXECUTE FUNCTION protect_support_audit();
CREATE FUNCTION protect_support_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id,NEW.account_id,NEW.customer_id,NEW.installation_id,NEW.operator_id,NEW.scopes,NEW.created_at)
       IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.customer_id,OLD.installation_id,OLD.operator_id,OLD.scopes,OLD.created_at)
     OR NEW.expires_at > OLD.expires_at OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'support consent cannot be expanded or reactivated; create a new owner grant';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER support_grant_scope_immutable BEFORE UPDATE ON owner_support_grants
FOR EACH ROW EXECUTE FUNCTION protect_support_grant();
-- Revocation and account security changes also invalidate outstanding grants.
CREATE FUNCTION revoke_owner_support_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'active' OR NOT NEW.mfa_enabled OR
     NEW.password_hash IS DISTINCT FROM OLD.password_hash OR
     NEW.mfa_totp_secret IS DISTINCT FROM OLD.mfa_totp_secret THEN
    WITH revoked AS (
      UPDATE owner_support_grants SET revoked_at = now() WHERE account_id = NEW.id AND revoked_at IS NULL
      RETURNING id,account_id,operator_id
    ) INSERT INTO owner_support_audit(action,grant_id,account_id,operator_id,detail)
      SELECT 'grant.security_revoked',id,account_id,operator_id,'Owner account security changed.' FROM revoked;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER owner_security_revokes_support AFTER UPDATE ON owner_accounts
FOR EACH ROW EXECUTE FUNCTION revoke_owner_support_grants();
