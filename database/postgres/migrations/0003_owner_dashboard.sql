-- 0003 owner dashboard (M3B): owner web accounts and sessions, separate from desktop device
-- credentials and from desktop users (whose password hashes are never synced). Read-only reporting
-- indexes on the M3A projections.

CREATE TABLE owner_accounts (
  id                  uuid PRIMARY KEY,
  email               text NOT NULL UNIQUE CHECK (email = lower(email) AND position('@' IN email) > 1),
  display_name        text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  -- scrypt; NULL until the owner sets a password with a one-time setup token
  password_hash       text,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  failed_attempts     integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until        timestamptz,
  -- MFA readiness (TOTP): enrolment is not built in M3B; a non-null secret is never ignored.
  mfa_totp_secret     bytea,
  mfa_enabled         boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  password_changed_at timestamptz
);

CREATE TABLE owner_sessions (
  id_hash        bytea PRIMARY KEY, -- sha256 of the cookie value; the value itself is never stored
  account_id     uuid NOT NULL REFERENCES owner_accounts (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  ip             text,
  user_agent     text
);
CREATE INDEX owner_sessions_account ON owner_sessions (account_id);

-- One-time tokens issued by the server operator (account setup and password recovery).
CREATE TABLE owner_tokens (
  token_hash bytea PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES owner_accounts (id),
  purpose    text NOT NULL CHECK (purpose IN ('setup', 'reset')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

CREATE TABLE owner_audit (
  id         bigserial PRIMARY KEY,
  account_id uuid,
  at         timestamptz NOT NULL DEFAULT now(),
  action     text NOT NULL,
  ip         text,
  detail     text
);

-- Reporting indexes (bounded, database-side aggregation by business date / time).
CREATE INDEX store_sales_business_date ON store_sales (business_date, receipt_seq);
CREATE INDEX store_sales_receipt_no ON store_sales (receipt_no);
CREATE INDEX store_returns_business_date ON store_returns (business_date, return_seq);
CREATE INDEX store_stock_movements_occurred ON store_stock_movements (occurred_at, id);
CREATE INDEX store_stock_batches_expiry ON store_stock_batches (expiry_date);
CREATE INDEX store_purchases_posted ON store_purchases (posted_at);
CREATE INDEX store_products_brand ON store_products (lower(brand_name));

INSERT INTO service_metadata (key, value) VALUES ('owner_dashboard', 'M3B');
