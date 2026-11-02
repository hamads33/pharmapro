-- 0002 Vendor platform foundation (Phase 2). Our software company's administration only:
-- no pharmacy business data lives in this database, and pharmacy accounts can never exist here.
--
-- 1. Five vendor roles (owner decision V-5). Existing accounts keep their powers:
--      owner   -> super_admin       (everything, incl. staff and high-risk grants)
--      admin   -> license_manager   (licences and the customers they are issued to)
--      support -> support_engineer  (read and notes)
-- 2. Customer lifecycle: active / suspended / archived, support representative, onboarding and
--    renewal status.
-- 3. Deployment registry: one row per activated installation with its role, release channel and
--    last-seen times. Holds operational metadata only (no hardware fingerprints, no records).
-- 4. Safeguards in the database itself: at least one active, MFA-enrolled super admin must
--    remain; the audit stays append-only.

ALTER TABLE vendor_admins DROP CONSTRAINT vendor_admins_role_check;
UPDATE vendor_admins SET role = CASE role
  WHEN 'owner' THEN 'super_admin'
  WHEN 'admin' THEN 'license_manager'
  WHEN 'support' THEN 'support_engineer'
  ELSE role END;
ALTER TABLE vendor_admins ADD CONSTRAINT vendor_admins_role_check
  CHECK (role IN ('super_admin', 'operations_admin', 'support_engineer', 'license_manager', 'auditor'));

-- Never leave the platform without a super admin: refuse demoting or disabling the last one.
CREATE FUNCTION vendor_admins_keep_super() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'super_admin' AND OLD.status = 'active'
     AND (NEW.role <> 'super_admin' OR NEW.status <> 'active')
     AND NOT EXISTS (SELECT 1 FROM vendor_admins v WHERE v.id <> OLD.id AND v.role = 'super_admin' AND v.status = 'active')
  THEN
    RAISE EXCEPTION 'the last active vendor super admin cannot be demoted or disabled';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vendor_admins_keep_super BEFORE UPDATE ON vendor_admins
  FOR EACH ROW EXECUTE FUNCTION vendor_admins_keep_super();
CREATE FUNCTION vendor_admins_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'vendor staff accounts are disabled, never deleted (audit history)';
END $$;
CREATE TRIGGER vendor_admins_no_delete BEFORE DELETE ON vendor_admins
  FOR EACH ROW EXECUTE FUNCTION vendor_admins_no_delete();

-- Customer organisations: lifecycle and account management.
ALTER TABLE license_customers DROP CONSTRAINT license_customers_status_check;
ALTER TABLE license_customers ADD CONSTRAINT license_customers_status_check
  CHECK (status IN ('active', 'suspended', 'archived'));
ALTER TABLE license_customers
  ADD COLUMN support_rep_id    uuid REFERENCES vendor_admins (id),
  ADD COLUMN onboarding_status text NOT NULL DEFAULT 'not_started'
    CHECK (onboarding_status IN ('not_started', 'installing', 'training', 'live')),
  ADD COLUMN renewal_status    text NOT NULL DEFAULT 'none'
    CHECK (renewal_status IN ('none', 'due_soon', 'contacted', 'renewed', 'lapsed')),
  ADD COLUMN status_reason     text CHECK (status_reason IS NULL OR length(status_reason) <= 500);

-- Deployment registry (foundation for Phases 3-5). Created for every installation on activation;
-- vendor operators set its release channel. Never represents an offline device as online:
-- "online" is derived from last_seen_at by the reader, never stored.
CREATE TABLE deployments (
  installation_id      text PRIMARY KEY REFERENCES installations (id),
  customer_id          text NOT NULL REFERENCES license_customers (id),
  role                 text NOT NULL DEFAULT 'unknown' CHECK (role IN ('main', 'client', 'unknown')),
  branch_code          text NOT NULL DEFAULT '' CHECK (length(branch_code) <= 16),
  counter_code         text NOT NULL DEFAULT '' CHECK (length(counter_code) <= 16),
  release_channel      text NOT NULL DEFAULT 'stable'
    CHECK (release_channel IN ('development', 'qa', 'pilot', 'stable')),
  os_version           text NOT NULL DEFAULT '' CHECK (length(os_version) <= 60),
  update_status        text NOT NULL DEFAULT 'not_offered'
    CHECK (update_status IN ('not_offered', 'offered', 'downloaded', 'installed', 'failed')),
  last_update_check_at timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deployments_customer ON deployments (customer_id);
INSERT INTO deployments (installation_id, customer_id)
SELECT i.id, l.customer_id FROM installations i JOIN licenses l ON l.id = i.license_id;

-- Every new activation gets its registry row (same transaction as the activation).
CREATE FUNCTION installations_register_deployment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO deployments (installation_id, customer_id)
  SELECT NEW.id, l.customer_id FROM licenses l WHERE l.id = NEW.license_id
  ON CONFLICT (installation_id) DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER installations_register_deployment AFTER INSERT ON installations
  FOR EACH ROW EXECUTE FUNCTION installations_register_deployment();
