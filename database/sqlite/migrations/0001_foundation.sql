-- 0001 foundation (M0)
-- Only infrastructure metadata. Business tables (catalog, stock, sales, outbox) are created
-- by later migrations in M1-M3; nothing here represents products, stock or transactions.

CREATE TABLE app_meta (
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL -- UTC ISO-8601
) STRICT;

-- Random 128-bit identifier for this workstation install. Not a cloud credential.
INSERT INTO app_meta (key, value, updated_at)
VALUES
  ('installation_id', lower(hex(randomblob(16))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('created_by_milestone', 'M0', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
