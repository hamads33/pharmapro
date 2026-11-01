-- 0012 branding (redesign). ADDITIVE ONLY. The pharmacy's own look: application name shown in
-- the window and sidebar, brand colour (accent) and logo (used on screen, receipts and PDF
-- reports). One row; not synced to the cloud. Absent row = PharmaPro defaults.
CREATE TABLE branding (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  app_name   TEXT CHECK (app_name IS NULL OR length(trim(app_name)) BETWEEN 1 AND 40),
  accent_hex TEXT CHECK (accent_hex IS NULL OR (length(accent_hex) = 7 AND accent_hex GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]')),
  -- data:image/png|jpeg|webp;base64,… at most ~400 KB.
  logo       TEXT CHECK (logo IS NULL OR (length(logo) <= 560000 AND (logo GLOB 'data:image/png;base64,*'
                 OR logo GLOB 'data:image/jpeg;base64,*' OR logo GLOB 'data:image/webp;base64,*'))),
  tagline    TEXT CHECK (tagline IS NULL OR length(tagline) <= 80),
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users (id)
) STRICT;
