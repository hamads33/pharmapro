-- Company identity is public-facing; support sessions retain the actual operator identity.
CREATE TABLE vendor_company (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  name text NOT NULL,
  tagline text NOT NULL DEFAULT '',
  support_email text NOT NULL DEFAULT '',
  website text NOT NULL DEFAULT '',
  logo text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO vendor_company (name, tagline) VALUES ('PharmaPro', 'Pharmacy software & licensing');
ALTER TABLE vendor_sessions ADD COLUMN impersonated_admin_id uuid REFERENCES vendor_admins(id);
ALTER TABLE vendor_sessions ADD COLUMN impersonation_until timestamptz;
ALTER TABLE vendor_sessions ADD COLUMN impersonation_reason text;
ALTER TABLE vendor_sessions ADD COLUMN owner_support jsonb;
ALTER TABLE installations ADD COLUMN restricted boolean NOT NULL DEFAULT false;
ALTER TABLE installations ADD COLUMN restriction_reason text;
ALTER TABLE installations ADD COLUMN restriction_changed_at timestamptz;
