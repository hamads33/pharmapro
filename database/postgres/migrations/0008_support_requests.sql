-- Reviewable vendor requests contain no pharmacy operational records.
CREATE TABLE owner_support_access_requests (
  id uuid PRIMARY KEY,
  customer_id text NOT NULL,
  installation_id text NOT NULL REFERENCES sync_installation(installation_id),
  operator_id uuid NOT NULL,
  operator_name text NOT NULL,
  purpose text NOT NULL CHECK(length(purpose) BETWEEN 5 AND 500),
  scopes text[] NOT NULL CHECK(cardinality(scopes)>0 AND scopes <@ ARRAY['accounts','overview']::text[]),
  minutes integer NOT NULL CHECK(minutes BETWEEN 5 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes'
);
CREATE FUNCTION protect_support_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'support request is immutable'; END $$;
CREATE TRIGGER support_request_immutable BEFORE UPDATE OR DELETE ON owner_support_access_requests
FOR EACH ROW EXECUTE FUNCTION protect_support_request();
CREATE TRIGGER support_request_no_truncate BEFORE TRUNCATE ON owner_support_access_requests
FOR EACH STATEMENT EXECUTE FUNCTION protect_support_request();
ALTER TABLE owner_support_grants ADD COLUMN purpose text CHECK(length(purpose) BETWEEN 5 AND 500);
ALTER TABLE owner_support_grants ADD COLUMN request_id uuid UNIQUE REFERENCES owner_support_access_requests(id);
-- Old consent does not approve an invented purpose. Preserve it but require fresh consent.
WITH revoked AS (
 UPDATE owner_support_grants SET revoked_at=now() WHERE revoked_at IS NULL RETURNING *
) INSERT INTO owner_support_audit(action,grant_id,account_id,operator_id,detail)
 SELECT 'grant.security_revoked',id,account_id,operator_id,'Purpose-bound consent upgrade requires a fresh owner grant.' FROM revoked;
CREATE FUNCTION protect_support_purpose() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' AND NEW.purpose IS NULL THEN RAISE EXCEPTION 'explicit owner-approved purpose is required'; END IF;
 IF TG_OP='UPDATE' AND (NEW.purpose,NEW.request_id) IS DISTINCT FROM (OLD.purpose,OLD.request_id) THEN
  RAISE EXCEPTION 'support purpose and request cannot be changed';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER support_purpose_immutable BEFORE INSERT OR UPDATE ON owner_support_grants
FOR EACH ROW EXECUTE FUNCTION protect_support_purpose();
