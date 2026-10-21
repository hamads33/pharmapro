-- 0004 owner two-step verification (M4A): TOTP (RFC 6238) for the cloud owner account.
-- Secrets are stored encrypted (AES-256-GCM with OWNER_MFA_KEY, outside the database); recovery
-- codes only as keyed hashes. Nothing here is part of the synchronized pharmacy records.

-- The M3B readiness column becomes the encrypted secret of the ACTIVE factor.
COMMENT ON COLUMN owner_accounts.mfa_totp_secret IS 'AES-256-GCM(iv|tag|ciphertext) of the TOTP secret; key OWNER_MFA_KEY';
ALTER TABLE owner_accounts
  -- Enrolment in progress: confirmed only when the owner proves the authenticator works.
  ADD COLUMN mfa_pending_secret bytea,
  ADD COLUMN mfa_pending_until  timestamptz,
  -- Highest TOTP time step accepted: a code can never be used twice (replay).
  ADD COLUMN mfa_last_step      bigint NOT NULL DEFAULT 0,
  ADD COLUMN mfa_enabled_at     timestamptz,
  ADD CONSTRAINT owner_mfa_consistent CHECK (NOT mfa_enabled OR mfa_totp_secret IS NOT NULL);

-- Second step of a sign-in: issued only after a correct password; short-lived, few attempts.
CREATE TABLE owner_mfa_challenges (
  id_hash    bytea PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES owner_accounts (id),
  expires_at timestamptz NOT NULL,
  attempts   integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  used_at    timestamptz,
  ip         text
);
CREATE INDEX owner_mfa_challenges_account ON owner_mfa_challenges (account_id);

-- One-time recovery codes (HMAC-SHA256 with OWNER_MFA_KEY); regenerated sets replace old ones.
CREATE TABLE owner_recovery_codes (
  account_id uuid NOT NULL REFERENCES owner_accounts (id),
  code_hash  bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz,
  PRIMARY KEY (account_id, code_hash)
);

UPDATE service_metadata SET value = 'M4A' WHERE key = 'owner_dashboard';
