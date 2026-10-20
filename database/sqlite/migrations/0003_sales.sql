-- 0003 offline checkout and sales engine (M2A)
--
-- Rules enforced here (not only in application code):
--   * a completed sale, its line snapshots, batch allocations, scanned pack codes and payment are
--     immutable (no UPDATE, no DELETE); corrections will be separate return documents (M2B)
--   * line maths: base_quantity = quantity x pack factor, line total = quantity x unit price
--   * header maths: total = subtotal - discount + tax, change = tendered - total >= 0
--   * a serialized pack (GTIN + serial) can be sold once
--   * receipt numbers are unique and come from a counter that only moves inside the sale
--     transaction, so a rolled-back sale leaves no gap
--   * stock leaves only through stock_movements of kind 'sale' (negative), one per allocation
--   * print jobs and outbox events keep their payload forever; only delivery fields change
-- Money is INTEGER paisa; quantities are INTEGER. Timestamps are UTC ISO-8601; dates YYYY-MM-DD.

-- ---------------------------------------------------------------------------------------------
-- Rebuild stock_movements so its kind CHECK allows 'sale' (SQLite cannot alter a CHECK).
-- Rows keep their ids; the new table has no triggers while rows are copied, so balances are not
-- applied twice. Nothing references stock_movements yet, so the drop is safe with FKs on.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE stock_movements_v3 (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id         TEXT NOT NULL,
  batch_id           TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('opening', 'purchase', 'adjustment', 'sale')),
  quantity_base      INTEGER NOT NULL CHECK (quantity_base <> 0),
  balance_after_base INTEGER NOT NULL CHECK (balance_after_base >= 0),
  source_id          TEXT NOT NULL,
  unit_id            TEXT NOT NULL,
  unit_quantity      INTEGER NOT NULL CHECK (unit_quantity >= 1),
  reason             TEXT,
  user_id            TEXT NOT NULL REFERENCES users (id),
  occurred_at        TEXT NOT NULL,
  CHECK (kind <> 'sale' OR quantity_base < 0),
  CHECK (kind NOT IN ('opening', 'purchase') OR quantity_base > 0),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id)
) STRICT;

INSERT INTO stock_movements_v3
  (id, product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, reason, user_id, occurred_at)
SELECT id, product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, reason, user_id, occurred_at
  FROM stock_movements ORDER BY id;

DROP TABLE stock_movements;
ALTER TABLE stock_movements_v3 RENAME TO stock_movements;

CREATE INDEX stock_movements_batch ON stock_movements (batch_id, id);
CREATE INDEX stock_movements_product ON stock_movements (product_id, id);
CREATE INDEX stock_movements_source ON stock_movements (source_id);

CREATE TRIGGER stock_movements_apply AFTER INSERT ON stock_movements
BEGIN
  -- Two steps on purpose: SQLite evaluates CHECK on the would-be-inserted row before an upsert's
  -- conflict clause, so a first-time negative quantity must never be the inserted value.
  INSERT INTO stock_balances (batch_id, product_id, quantity_base, updated_at)
  VALUES (NEW.batch_id, NEW.product_id, 0, NEW.occurred_at)
  ON CONFLICT (batch_id) DO NOTHING;
  UPDATE stock_balances
     SET quantity_base = quantity_base + NEW.quantity_base, updated_at = NEW.occurred_at
   WHERE batch_id = NEW.batch_id;
  SELECT RAISE(ABORT, 'stock movement balance mismatch')
  WHERE (SELECT quantity_base FROM stock_balances WHERE batch_id = NEW.batch_id) <> NEW.balance_after_base;
END;

CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements
BEGIN SELECT RAISE(ABORT, 'stock movements are immutable'); END;
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements
BEGIN SELECT RAISE(ABORT, 'stock movements are immutable'); END;

-- ---------------------------------------------------------------------------------------------
-- Counters and receipt numbering
-- ---------------------------------------------------------------------------------------------
CREATE TABLE sequences (
  name  TEXT PRIMARY KEY NOT NULL,
  value INTEGER NOT NULL CHECK (value >= 0)
) STRICT;
INSERT INTO sequences (name, value) VALUES ('receipt', 0);

-- Receipt numbers are "<prefix>-<6-digit counter>". The prefix comes from this installation, so
-- a second PC (not in MVP scope) could never collide. Format is provisional (DECISIONS Q-19).
INSERT INTO app_meta (key, value, updated_at)
SELECT 'receipt_prefix', upper(substr(value, 1, 4)), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM app_meta WHERE key = 'installation_id'
ON CONFLICT (key) DO NOTHING;

-- Highest time this database has seen (clock-rollback guard). Seeded from existing records.
INSERT INTO app_meta (key, value, updated_at)
SELECT 'clock_high_water_utc',
       COALESCE((SELECT max(occurred_at) FROM audit_log), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
ON CONFLICT (key) DO UPDATE SET value = max(app_meta.value, excluded.value), updated_at = excluded.updated_at;

-- ---------------------------------------------------------------------------------------------
-- Sales
-- ---------------------------------------------------------------------------------------------
CREATE TABLE sales (
  id              TEXT PRIMARY KEY NOT NULL, -- client sale id: re-submitting is idempotent
  receipt_seq     INTEGER NOT NULL UNIQUE CHECK (receipt_seq >= 1),
  receipt_no      TEXT NOT NULL UNIQUE,
  business_date   TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  cashier_id      TEXT NOT NULL REFERENCES users (id),
  line_count      INTEGER NOT NULL CHECK (line_count >= 1),
  subtotal_paisa  INTEGER NOT NULL CHECK (subtotal_paisa >= 0),
  discount_paisa  INTEGER NOT NULL DEFAULT 0 CHECK (discount_paisa >= 0 AND discount_paisa <= subtotal_paisa),
  tax_paisa       INTEGER NOT NULL DEFAULT 0 CHECK (tax_paisa >= 0),
  total_paisa     INTEGER NOT NULL CHECK (total_paisa = subtotal_paisa - discount_paisa + tax_paisa),
  payment_method  TEXT NOT NULL CHECK (payment_method IN ('cash')),
  tendered_paisa  INTEGER NOT NULL CHECK (tendered_paisa >= total_paisa),
  change_paisa    INTEGER NOT NULL CHECK (change_paisa = tendered_paisa - total_paisa),
  payload_hash    TEXT NOT NULL,
  completed_at    TEXT NOT NULL
) STRICT;
CREATE INDEX sales_completed ON sales (completed_at);
CREATE INDEX sales_business_date ON sales (business_date, completed_at);

-- Line snapshots: what was sold, as it was described and priced at the moment of sale.
CREATE TABLE sale_items (
  id                  TEXT PRIMARY KEY NOT NULL,
  sale_id             TEXT NOT NULL REFERENCES sales (id),
  line_no             INTEGER NOT NULL CHECK (line_no >= 1),
  product_id          TEXT NOT NULL,
  unit_id             TEXT NOT NULL,
  brand_name          TEXT NOT NULL,
  strength            TEXT NOT NULL,
  dosage_form         TEXT NOT NULL,
  generic_name        TEXT,
  unit_label          TEXT NOT NULL,
  base_units_per_unit INTEGER NOT NULL CHECK (base_units_per_unit >= 1),
  base_unit_plural    TEXT NOT NULL,
  quantity            INTEGER NOT NULL CHECK (quantity >= 1),
  base_quantity       INTEGER NOT NULL CHECK (base_quantity = quantity * base_units_per_unit),
  unit_price_paisa    INTEGER NOT NULL CHECK (unit_price_paisa >= 0),
  line_total_paisa    INTEGER NOT NULL CHECK (line_total_paisa = quantity * unit_price_paisa),
  pinned_batch_id     TEXT, -- set when a 2D scan named the batch (no FEFO choice for this line)
  UNIQUE (sale_id, line_no),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id),
  FOREIGN KEY (pinned_batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;
CREATE INDEX sale_items_product ON sale_items (product_id);

-- Which batches each line was taken from (FEFO or pinned), with the stock movement it wrote.
CREATE TABLE sale_allocations (
  id            TEXT PRIMARY KEY NOT NULL,
  sale_id       TEXT NOT NULL REFERENCES sales (id),
  sale_item_id  TEXT NOT NULL REFERENCES sale_items (id),
  product_id    TEXT NOT NULL,
  batch_id      TEXT NOT NULL,
  batch_no      TEXT NOT NULL,
  expiry_date   TEXT NOT NULL,
  quantity_base INTEGER NOT NULL CHECK (quantity_base >= 1),
  movement_id   INTEGER NOT NULL UNIQUE REFERENCES stock_movements (id),
  UNIQUE (sale_item_id, batch_id),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;
CREATE INDEX sale_allocations_sale ON sale_allocations (sale_id);

-- Serialized packs scanned from GS1 DataMatrix (one row per physical pack).
CREATE TABLE sale_item_codes (
  id           TEXT PRIMARY KEY NOT NULL,
  sale_id      TEXT NOT NULL REFERENCES sales (id),
  sale_item_id TEXT NOT NULL REFERENCES sale_items (id),
  gtin         TEXT NOT NULL CHECK (length(gtin) = 14),
  serial       TEXT NOT NULL CHECK (length(serial) BETWEEN 1 AND 20),
  batch_no     TEXT,
  expiry_date  TEXT,
  raw          TEXT NOT NULL,
  UNIQUE (gtin, serial)
) STRICT;

CREATE TABLE payments (
  id             TEXT PRIMARY KEY NOT NULL,
  sale_id        TEXT NOT NULL REFERENCES sales (id),
  method         TEXT NOT NULL CHECK (method IN ('cash')),
  amount_paisa   INTEGER NOT NULL CHECK (amount_paisa >= 0),
  tendered_paisa INTEGER NOT NULL CHECK (tendered_paisa >= amount_paisa),
  change_paisa   INTEGER NOT NULL CHECK (change_paisa = tendered_paisa - amount_paisa),
  received_at    TEXT NOT NULL,
  received_by    TEXT NOT NULL REFERENCES users (id)
) STRICT;
CREATE INDEX payments_sale ON payments (sale_id);

-- ---------------------------------------------------------------------------------------------
-- Receipt print jobs (printing happens only after commit; no printer adapter exists yet)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE print_jobs (
  id         TEXT PRIMARY KEY NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('sale_receipt')),
  sale_id    TEXT NOT NULL REFERENCES sales (id),
  status     TEXT NOT NULL CHECK (status IN ('pending', 'printing', 'printed', 'failed', 'cancelled')),
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  payload    TEXT NOT NULL, -- JSON receipt document, frozen at sale time
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  printed_at TEXT
) STRICT;
CREATE INDEX print_jobs_status ON print_jobs (status, created_at);
CREATE INDEX print_jobs_sale ON print_jobs (sale_id);

-- ---------------------------------------------------------------------------------------------
-- Durable outbox for cloud sync (M3). Captured now, sent later; payload never changes.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE outbox_events (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT, -- delivery order
  event_id       TEXT NOT NULL UNIQUE,
  event_type     TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id   TEXT NOT NULL,
  payload        TEXT NOT NULL, -- JSON
  created_at     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
  attempts       INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error     TEXT,
  sent_at        TEXT,
  UNIQUE (event_type, aggregate_id)
) STRICT;
CREATE INDEX outbox_events_pending ON outbox_events (status, seq);

-- ---------------------------------------------------------------------------------------------
-- Unfinished bills, one per cashier. Survive lock, sign-out, crash and restart; never visible
-- to (or completable by) another cashier.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE sale_drafts (
  cashier_id TEXT PRIMARY KEY NOT NULL REFERENCES users (id),
  sale_id    TEXT NOT NULL UNIQUE,
  line_count INTEGER NOT NULL CHECK (line_count >= 1),
  lines_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Immutability
-- ---------------------------------------------------------------------------------------------
CREATE TRIGGER sales_no_update BEFORE UPDATE ON sales
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_items_no_update BEFORE UPDATE ON sale_items
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_items_no_delete BEFORE DELETE ON sale_items
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_allocations_no_update BEFORE UPDATE ON sale_allocations
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_allocations_no_delete BEFORE DELETE ON sale_allocations
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_item_codes_no_update BEFORE UPDATE ON sale_item_codes
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER sale_item_codes_no_delete BEFORE DELETE ON sale_item_codes
BEGIN SELECT RAISE(ABORT, 'completed sales are immutable'); END;
CREATE TRIGGER payments_no_update BEFORE UPDATE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;

CREATE TRIGGER print_jobs_frozen BEFORE UPDATE OF id, kind, sale_id, payload, created_at ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print job content is immutable'); END;
CREATE TRIGGER print_jobs_no_delete BEFORE DELETE ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print jobs are kept for audit'); END;

CREATE TRIGGER outbox_events_frozen BEFORE UPDATE OF seq, event_id, event_type, aggregate_type, aggregate_id, payload, created_at ON outbox_events
BEGIN SELECT RAISE(ABORT, 'outbox event content is immutable'); END;
CREATE TRIGGER outbox_events_no_delete BEFORE DELETE ON outbox_events
BEGIN SELECT RAISE(ABORT, 'outbox events are never deleted'); END;

CREATE TRIGGER sequences_no_decrease BEFORE UPDATE ON sequences
WHEN NEW.value < OLD.value OR NEW.name <> OLD.name
BEGIN SELECT RAISE(ABORT, 'sequences only move forward'); END;
CREATE TRIGGER sequences_no_delete BEFORE DELETE ON sequences
BEGIN SELECT RAISE(ABORT, 'sequences cannot be deleted'); END;
