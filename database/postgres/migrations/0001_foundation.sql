-- 0001 foundation (M0)
-- Cloud schema bootstrap only. Sync tables (devices, processed_events, synced sales/stock
-- projections) are designed and added in M3; nothing here stores business data.

CREATE TABLE service_metadata (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO service_metadata (key, value) VALUES ('created_by_milestone', 'M0');
