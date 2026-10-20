-- 0002 catalog, inventory and purchasing (M1)
--
-- Rules enforced here (not only in application code):
--   * money is INTEGER paisa, quantities are INTEGER base units (PRD invariant 8)
--   * every barcode is globally unique and points at a unit OF THE SAME product
--   * a product has exactly one base unit (factor 1); pack factors are positive integers
--   * stock changes only through append-only stock_movements; a trigger maintains
--     stock_balances, whose CHECK makes negative stock impossible (invariants 3, 7)
--   * posted purchases, opening stock, adjustments and the audit log are immutable (invariant 4, 9)
-- IDs are application-generated UUIDs. Timestamps are UTC ISO-8601 text. Dates are YYYY-MM-DD.

-- ---------------------------------------------------------------------------------------------
-- People and accountability
-- ---------------------------------------------------------------------------------------------
CREATE TABLE users (
  id              TEXT PRIMARY KEY NOT NULL,
  username        TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(username)) >= 3),
  display_name    TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  role            TEXT NOT NULL CHECK (role IN ('admin', 'cashier')),
  password_hash   TEXT NOT NULL,
  is_active       INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until    TEXT,
  created_at      TEXT NOT NULL,
  created_by      TEXT REFERENCES users (id),
  updated_at      TEXT NOT NULL
) STRICT;

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL,
  user_id     TEXT REFERENCES users (id),
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  summary     TEXT NOT NULL,
  details     TEXT -- JSON
) STRICT;
CREATE INDEX audit_log_entity ON audit_log (entity_type, entity_id);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

-- ---------------------------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------------------------
CREATE TABLE products (
  id                       TEXT PRIMARY KEY NOT NULL,
  brand_name               TEXT NOT NULL CHECK (length(trim(brand_name)) > 0),
  strength                 TEXT NOT NULL DEFAULT '',
  dosage_form              TEXT NOT NULL DEFAULT '',
  generic_name             TEXT,
  manufacturer             TEXT,
  sku                      TEXT COLLATE NOCASE UNIQUE,
  base_unit_plural         TEXT NOT NULL CHECK (length(trim(base_unit_plural)) > 0),
  default_unit_id          TEXT NOT NULL,
  low_stock_threshold_base INTEGER CHECK (low_stock_threshold_base IS NULL OR low_stock_threshold_base >= 0),
  is_active                INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  search_text              TEXT NOT NULL,
  created_at               TEXT NOT NULL,
  created_by               TEXT NOT NULL REFERENCES users (id),
  updated_at               TEXT NOT NULL,
  updated_by               TEXT NOT NULL REFERENCES users (id),
  -- The default selling unit must belong to this product (checked at COMMIT).
  FOREIGN KEY (default_unit_id, id) REFERENCES product_units (id, product_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE UNIQUE INDEX products_identity ON products (lower(brand_name), lower(strength), lower(dosage_form));

CREATE TABLE product_units (
  id                  TEXT PRIMARY KEY NOT NULL,
  product_id          TEXT NOT NULL REFERENCES products (id) DEFERRABLE INITIALLY DEFERRED,
  label               TEXT NOT NULL CHECK (length(trim(label)) > 0),
  base_units_per_unit INTEGER NOT NULL CHECK (base_units_per_unit >= 1),
  price_paisa         INTEGER CHECK (price_paisa IS NULL OR price_paisa >= 0),
  is_sellable         INTEGER NOT NULL DEFAULT 1 CHECK (is_sellable IN (0, 1)),
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort_order          INTEGER NOT NULL DEFAULT 0,
  UNIQUE (id, product_id),
  -- A unit offered for sale must have a price; prices are set per unit (decision Q-03).
  CHECK (is_sellable = 0 OR price_paisa IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX product_units_label ON product_units (product_id, lower(label)) WHERE is_active = 1;
CREATE UNIQUE INDEX product_units_one_base ON product_units (product_id) WHERE base_units_per_unit = 1;

-- A barcode identifies one product AND one selling unit (decision Q-02).
CREATE TABLE product_barcodes (
  code       TEXT PRIMARY KEY NOT NULL CHECK (length(code) BETWEEN 4 AND 64),
  product_id TEXT NOT NULL,
  unit_id    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users (id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id)
) STRICT;
CREATE INDEX product_barcodes_product ON product_barcodes (product_id);

-- Price changes never rewrite history (CAT-05).
CREATE TABLE product_price_history (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id      TEXT NOT NULL REFERENCES products (id),
  unit_id         TEXT NOT NULL REFERENCES product_units (id),
  old_price_paisa INTEGER,
  new_price_paisa INTEGER,
  changed_at      TEXT NOT NULL,
  changed_by      TEXT NOT NULL REFERENCES users (id)
) STRICT;
CREATE TRIGGER product_price_history_no_update BEFORE UPDATE ON product_price_history
BEGIN SELECT RAISE(ABORT, 'price history is append-only'); END;
CREATE TRIGGER product_price_history_no_delete BEFORE DELETE ON product_price_history
BEGIN SELECT RAISE(ABORT, 'price history is append-only'); END;

-- ---------------------------------------------------------------------------------------------
-- Suppliers and purchasing
-- ---------------------------------------------------------------------------------------------
CREATE TABLE suppliers (
  id             TEXT PRIMARY KEY NOT NULL,
  name           TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(name)) > 0),
  contact_person TEXT,
  phone          TEXT,
  address        TEXT,
  notes          TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL REFERENCES users (id),
  updated_at     TEXT NOT NULL,
  updated_by     TEXT NOT NULL REFERENCES users (id)
) STRICT;

-- A batch number has exactly one expiry per product ("valid batch references").
CREATE TABLE stock_batches (
  id          TEXT PRIMARY KEY NOT NULL,
  product_id  TEXT NOT NULL REFERENCES products (id),
  batch_no    TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(batch_no)) > 0),
  expiry_date TEXT NOT NULL CHECK (expiry_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at  TEXT NOT NULL,
  UNIQUE (product_id, batch_no),
  UNIQUE (id, product_id)
) STRICT;
CREATE INDEX stock_batches_expiry ON stock_batches (product_id, expiry_date);

CREATE TABLE purchases (
  id                  TEXT PRIMARY KEY NOT NULL, -- client request id: re-posting is idempotent
  supplier_id         TEXT NOT NULL REFERENCES suppliers (id),
  supplier_invoice_no TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(supplier_invoice_no)) > 0),
  invoice_date        TEXT NOT NULL,
  total_cost_paisa    INTEGER NOT NULL CHECK (total_cost_paisa >= 0),
  notes               TEXT,
  payload_hash        TEXT NOT NULL,
  posted_at           TEXT NOT NULL,
  posted_by           TEXT NOT NULL REFERENCES users (id),
  UNIQUE (supplier_id, supplier_invoice_no)
) STRICT;

CREATE TABLE purchase_items (
  id              TEXT PRIMARY KEY NOT NULL,
  purchase_id     TEXT NOT NULL REFERENCES purchases (id),
  line_no         INTEGER NOT NULL CHECK (line_no >= 1),
  product_id      TEXT NOT NULL,
  unit_id         TEXT NOT NULL,
  quantity        INTEGER NOT NULL CHECK (quantity >= 1),
  base_quantity   INTEGER NOT NULL CHECK (base_quantity >= 1),
  unit_cost_paisa INTEGER NOT NULL CHECK (unit_cost_paisa >= 0),
  line_cost_paisa INTEGER NOT NULL CHECK (line_cost_paisa >= 0),
  batch_id        TEXT NOT NULL,
  UNIQUE (purchase_id, line_no),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;
CREATE INDEX purchase_items_product ON purchase_items (product_id);

CREATE TABLE opening_stock_entries (
  id              TEXT PRIMARY KEY NOT NULL, -- client request id
  product_id      TEXT NOT NULL,
  unit_id         TEXT NOT NULL,
  quantity        INTEGER NOT NULL CHECK (quantity >= 1),
  base_quantity   INTEGER NOT NULL CHECK (base_quantity >= 1),
  batch_id        TEXT NOT NULL,
  unit_cost_paisa INTEGER CHECK (unit_cost_paisa IS NULL OR unit_cost_paisa >= 0),
  source_note     TEXT NOT NULL CHECK (length(trim(source_note)) > 0),
  payload_hash    TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  created_by      TEXT NOT NULL REFERENCES users (id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;

CREATE TABLE stock_adjustments (
  id            TEXT PRIMARY KEY NOT NULL, -- client request id
  product_id    TEXT NOT NULL,
  batch_id      TEXT NOT NULL,
  unit_id       TEXT NOT NULL,
  unit_quantity INTEGER NOT NULL CHECK (unit_quantity >= 1),
  quantity_base INTEGER NOT NULL CHECK (quantity_base <> 0), -- signed
  reason_code   TEXT NOT NULL CHECK (reason_code IN ('count_correction', 'damaged', 'expired_disposal', 'lost', 'found', 'other')),
  note          TEXT NOT NULL CHECK (length(trim(note)) >= 3),
  payload_hash  TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  created_by    TEXT NOT NULL REFERENCES users (id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Stock ledger
-- ---------------------------------------------------------------------------------------------
CREATE TABLE stock_balances (
  batch_id      TEXT PRIMARY KEY NOT NULL REFERENCES stock_batches (id),
  product_id    TEXT NOT NULL REFERENCES products (id),
  quantity_base INTEGER NOT NULL CHECK (quantity_base >= 0), -- no negative stock, ever
  updated_at    TEXT NOT NULL
) STRICT;
CREATE INDEX stock_balances_product ON stock_balances (product_id);

-- M2 will add sale/return kinds via a table rebuild migration.
CREATE TABLE stock_movements (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id         TEXT NOT NULL,
  batch_id           TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('opening', 'purchase', 'adjustment')),
  quantity_base      INTEGER NOT NULL CHECK (quantity_base <> 0),
  balance_after_base INTEGER NOT NULL CHECK (balance_after_base >= 0),
  source_id          TEXT NOT NULL,
  unit_id            TEXT NOT NULL,
  unit_quantity      INTEGER NOT NULL CHECK (unit_quantity >= 1),
  reason             TEXT,
  user_id            TEXT NOT NULL REFERENCES users (id),
  occurred_at        TEXT NOT NULL,
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id)
) STRICT;
CREATE INDEX stock_movements_batch ON stock_movements (batch_id, id);
CREATE INDEX stock_movements_product ON stock_movements (product_id, id);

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

-- Posted documents are final; corrections are new adjustment records.
CREATE TRIGGER purchases_no_update BEFORE UPDATE ON purchases
BEGIN SELECT RAISE(ABORT, 'posted purchases are immutable'); END;
CREATE TRIGGER purchases_no_delete BEFORE DELETE ON purchases
BEGIN SELECT RAISE(ABORT, 'posted purchases are immutable'); END;
CREATE TRIGGER purchase_items_no_update BEFORE UPDATE ON purchase_items
BEGIN SELECT RAISE(ABORT, 'posted purchases are immutable'); END;
CREATE TRIGGER purchase_items_no_delete BEFORE DELETE ON purchase_items
BEGIN SELECT RAISE(ABORT, 'posted purchases are immutable'); END;
CREATE TRIGGER opening_stock_no_update BEFORE UPDATE ON opening_stock_entries
BEGIN SELECT RAISE(ABORT, 'opening stock entries are immutable'); END;
CREATE TRIGGER opening_stock_no_delete BEFORE DELETE ON opening_stock_entries
BEGIN SELECT RAISE(ABORT, 'opening stock entries are immutable'); END;
CREATE TRIGGER stock_adjustments_no_update BEFORE UPDATE ON stock_adjustments
BEGIN SELECT RAISE(ABORT, 'stock adjustments are immutable'); END;
CREATE TRIGGER stock_adjustments_no_delete BEFORE DELETE ON stock_adjustments
BEGIN SELECT RAISE(ABORT, 'stock adjustments are immutable'); END;
CREATE TRIGGER stock_batches_no_delete BEFORE DELETE ON stock_batches
BEGIN SELECT RAISE(ABORT, 'stock batches cannot be deleted'); END;
CREATE TRIGGER stock_batches_no_update BEFORE UPDATE OF product_id, batch_no, expiry_date ON stock_batches
BEGIN SELECT RAISE(ABORT, 'stock batch identity is immutable'); END;
