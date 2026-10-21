-- 0001 vendor licensing database (M5). A SEPARATE database from the pharmacy cloud database:
-- no pharmacy business data lives here, and the pharmacy API's roles cannot reach it.
-- Private signing keys are NEVER stored here (only their public halves and status).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Vendor staff who administer licences (not pharmacy owners, not cashiers).
CREATE TABLE vendor_admins (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL UNIQUE CHECK (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+$'),
  display_name       text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  -- owner: everything incl. vendor admins; admin: licences and customers; support: read + notes.
  role               text NOT NULL CHECK (role IN ('owner', 'admin', 'support')),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  password_hash      text,
  failed_attempts    integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until       timestamptz,
  -- Two-step verification is mandatory for every vendor admin (enrolment at first sign-in).
  mfa_secret         bytea,       -- AES-256-GCM with LICENSE_MFA_KEY (outside the database)
  mfa_pending_secret bytea,
  mfa_pending_until  timestamptz,
  mfa_last_step      bigint NOT NULL DEFAULT 0,
  mfa_enabled_at     timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((mfa_enabled_at IS NULL) = (mfa_secret IS NULL))
);

CREATE TABLE vendor_sessions (
  id_hash      bytea PRIMARY KEY,                -- SHA-256 of the cookie value
  admin_id     uuid NOT NULL REFERENCES vendor_admins (id),
  -- 'mfa_setup': may only enrol two-step verification; 'full': everything the role allows.
  scope        text NOT NULL CHECK (scope IN ('mfa_setup', 'full')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX vendor_sessions_admin ON vendor_sessions (admin_id);

CREATE TABLE vendor_mfa_challenges (
  id_hash    bytea PRIMARY KEY,
  admin_id   uuid NOT NULL REFERENCES vendor_admins (id),
  expires_at timestamptz NOT NULL,
  attempts   integer NOT NULL DEFAULT 0,
  used_at    timestamptz
);

-- One-time set-up / reset links issued from the server CLI (hash stored, 30 minutes).
CREATE TABLE vendor_tokens (
  token_hash bytea PRIMARY KEY,
  admin_id   uuid NOT NULL REFERENCES vendor_admins (id),
  purpose    text NOT NULL CHECK (purpose IN ('setup', 'reset')),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

-- Durable per-address attempt limits (survive restarts; addresses only as hashes).
CREATE TABLE api_attempt_limits (
  bucket   text        NOT NULL CHECK (bucket ~ '^[a-z_]{1,32}$'),
  key_hash bytea       NOT NULL CHECK (octet_length(key_hash) = 32),
  hits     integer     NOT NULL CHECK (hits > 0),
  until    timestamptz NOT NULL,
  PRIMARY KEY (bucket, key_hash)
);
CREATE INDEX api_attempt_limits_until ON api_attempt_limits (until);

-- Public halves of the licence-signing keys and their life cycle (rotation). The private key
-- lives in a file on the licensing server (LICENSE_SIGNING_KEY_FILE), never in a table.
CREATE TABLE signing_keys (
  kid          text PRIMARY KEY CHECK (kid ~ '^[A-Za-z0-9_-]{4,64}$'),
  algorithm    text NOT NULL DEFAULT 'Ed25519' CHECK (algorithm = 'Ed25519'),
  public_key   text NOT NULL UNIQUE CHECK (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  -- active: signs new licences (at most one); retiring: still trusted by desktops, signs nothing;
  -- retired: no longer trusted by current desktop builds.
  status       text NOT NULL CHECK (status IN ('active', 'retiring', 'retired')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  retired_at   timestamptz
);
CREATE UNIQUE INDEX signing_keys_one_active ON signing_keys (status) WHERE status = 'active';

CREATE TABLE license_customers (
  id            text PRIMARY KEY CHECK (id ~ '^cus_[A-Za-z0-9_-]{8,40}$'),
  business_name text NOT NULL CHECK (length(business_name) BETWEEN 1 AND 200),
  contact_name  text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 120),
  phone         text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  email         text NOT NULL DEFAULT '' CHECK (length(email) <= 200),
  city          text NOT NULL DEFAULT '' CHECK (length(city) <= 80),
  address       text NOT NULL DEFAULT '' CHECK (length(address) <= 400),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES vendor_admins (id)
);
CREATE INDEX license_customers_name ON license_customers (lower(business_name));

CREATE TABLE customer_notes (
  id          bigserial PRIMARY KEY,
  customer_id text NOT NULL REFERENCES license_customers (id),
  admin_id    uuid NOT NULL REFERENCES vendor_admins (id),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_notes_customer ON customer_notes (customer_id, created_at);

-- A licence = one entitlement sold (or trialled) to one customer. Terms are explicit columns;
-- max_devices / max_branches allow multi-counter and multi-branch entitlements later without a
-- redesign. Prices and payments are deliberately not modelled (no payment processing).
CREATE TABLE licenses (
  id                   text PRIMARY KEY CHECK (id ~ '^lic_[A-Za-z0-9_-]{8,40}$'),
  customer_id          text NOT NULL REFERENCES license_customers (id),
  key_hash             text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint             text NOT NULL CHECK (key_hint ~ '^[0-9A-Z]{5}$'),
  type                 text NOT NULL CHECK (type IN ('trial', 'monthly', 'annual', 'lifetime')),
  status               text NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
  max_devices          integer NOT NULL DEFAULT 1 CHECK (max_devices BETWEEN 1 AND 1000),
  max_branches         integer NOT NULL DEFAULT 1 CHECK (max_branches BETWEEN 1 AND 1000),
  valid_from           timestamptz NOT NULL,
  expires_at           timestamptz,
  renewal_warning_days integer NOT NULL CHECK (renewal_warning_days BETWEEN 0 AND 90),
  grace_days           integer NOT NULL CHECK (grace_days BETWEEN 0 AND 90),
  emergency_days       integer NOT NULL CHECK (emergency_days BETWEEN 0 AND 30),
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by           uuid REFERENCES vendor_admins (id),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK ((type = 'lifetime') = (expires_at IS NULL)),
  CHECK (expires_at IS NULL OR expires_at > valid_from)
);
CREATE INDEX licenses_customer ON licenses (customer_id);
CREATE INDEX licenses_expiry ON licenses (expires_at) WHERE expires_at IS NOT NULL;

-- An activated computer (installation identity = its Ed25519 public key).
CREATE TABLE installations (
  id                text PRIMARY KEY CHECK (id ~ '^ins_[A-Za-z0-9_-]{8,40}$'),
  license_id        text NOT NULL REFERENCES licenses (id),
  device_id         text NOT NULL CHECK (device_id ~ '^dev_[0-9A-Z]{26}$'),
  device_public_key text NOT NULL CHECK (device_public_key ~ '^[A-Za-z0-9_-]{43}$'),
  label             text NOT NULL DEFAULT '' CHECK (length(label) <= 60),
  app_version       text NOT NULL DEFAULT '' CHECK (length(app_version) <= 40),
  status            text NOT NULL CHECK (status IN ('active', 'released')),
  activated_at      timestamptz NOT NULL DEFAULT now(),
  released_at       timestamptz,
  release_reason    text,
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  -- Last entitlement sequence signed for this device (strictly increasing).
  sequence          integer NOT NULL DEFAULT 0 CHECK (sequence >= 0),
  UNIQUE (license_id, device_id),
  CHECK ((status = 'released') = (released_at IS NOT NULL))
);
CREATE INDEX installations_device ON installations (device_id);

-- A device may hold at most ONE trial, ever (reinstalling the app or deleting the pharmacy
-- database keeps the same device key and does not grant a new trial).
CREATE TABLE trial_devices (
  device_id  text PRIMARY KEY,
  license_id text NOT NULL REFERENCES licenses (id),
  first_at   timestamptz NOT NULL DEFAULT now()
);

-- Every activation attempt by request id (online and offline). The signed response is kept so a
-- retried request returns the SAME result (idempotent) and never creates a second activation.
CREATE TABLE activation_requests (
  request_id  text PRIMARY KEY CHECK (request_id ~ '^req_[A-Za-z0-9_-]{22}$'),
  channel     text NOT NULL CHECK (channel IN ('online', 'offline')),
  device_id   text NOT NULL,
  license_id  text REFERENCES licenses (id),
  outcome     text NOT NULL CHECK (outcome IN ('issued', 'refused')),
  reason      text,
  response    jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((outcome = 'issued') = (response IS NOT NULL))
);
CREATE INDEX activation_requests_created ON activation_requests (created_at);

CREATE TABLE license_status_changes (
  id          bigserial PRIMARY KEY,
  license_id  text NOT NULL REFERENCES licenses (id),
  change      text NOT NULL CHECK (change IN ('issued', 'renewed', 'suspended', 'reinstated', 'revoked', 'converted', 'terms_changed')),
  from_status text,
  to_status   text NOT NULL,
  from_expiry timestamptz,
  to_expiry   timestamptz,
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  admin_id    uuid REFERENCES vendor_admins (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX license_status_changes_license ON license_status_changes (license_id, created_at);

CREATE TABLE device_transfers (
  id                   text PRIMARY KEY CHECK (id ~ '^trf_[A-Za-z0-9_-]{8,40}$'),
  license_id           text NOT NULL REFERENCES licenses (id),
  from_installation_id text REFERENCES installations (id),
  to_device_id         text,
  to_device_public_key text,
  requested_via        text NOT NULL CHECK (requested_via IN ('desktop', 'vendor')),
  status               text NOT NULL CHECK (status IN ('requested', 'approved', 'rejected')),
  reason               text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  -- How the vendor confirmed the customer's identity (required to approve).
  identity_check       text CHECK (identity_check IS NULL OR length(identity_check) BETWEEN 3 AND 500),
  requested_at         timestamptz NOT NULL DEFAULT now(),
  decided_at           timestamptz,
  decided_by           uuid REFERENCES vendor_admins (id),
  CHECK ((status = 'requested') = (decided_at IS NULL)),
  CHECK (status <> 'approved' OR identity_check IS NOT NULL)
);
CREATE INDEX device_transfers_license ON device_transfers (license_id, requested_at);
-- At most one open transfer request per licence and target device.
CREATE UNIQUE INDEX device_transfers_open ON device_transfers (license_id, to_device_id) WHERE status = 'requested';

-- Append-only audit of every licence-relevant action (vendor, device and system).
CREATE TABLE license_audit (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL CHECK (actor IN ('vendor', 'device', 'system')),
  admin_id    uuid REFERENCES vendor_admins (id),
  action      text NOT NULL CHECK (action ~ '^[a-z_.]{3,64}$'),
  customer_id text,
  license_id  text,
  device_id   text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Keyed hash of the client address (never the address); cleared by retention after 90 days.
  ip_hash     text
);
CREATE INDEX license_audit_license ON license_audit (license_id, at);
CREATE INDEX license_audit_customer ON license_audit (customer_id, at);
CREATE INDEX license_audit_at ON license_audit (at);

-- The audit log cannot be edited or deleted; the only permitted change is the retention job
-- clearing ip_hash (privacy).
CREATE FUNCTION license_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'license_audit is append-only'; END IF;
  IF NEW.ip_hash IS NOT NULL OR (to_jsonb(NEW) - 'ip_hash') <> (to_jsonb(OLD) - 'ip_hash') THEN
    RAISE EXCEPTION 'license_audit is append-only (only ip_hash may be cleared)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER license_audit_append_only BEFORE UPDATE OR DELETE ON license_audit
  FOR EACH ROW EXECUTE FUNCTION license_audit_guard();

-- Revoked licences stay revoked.
CREATE FUNCTION licenses_revocation_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'revoked' AND NEW.status <> 'revoked' THEN
    RAISE EXCEPTION 'a revoked licence cannot be reinstated; issue a new licence';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER licenses_revocation_final BEFORE UPDATE ON licenses
  FOR EACH ROW EXECUTE FUNCTION licenses_revocation_final();
