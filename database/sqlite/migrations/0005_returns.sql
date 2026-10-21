-- 0005 returns and refunds (M2B-2)
--
-- Rules enforced here (not only in application code):
--   * a return never edits, deletes or reverses a sale: returns, their lines, batch provenance,
--     returned serials, refunds, quarantine lots and dispositions are separate immutable records
--   * returned quantity can never exceed what was sold: per sale line AND per sold batch allocation
--   * a serialized pack (GS1 serial) can be returned once
--   * customer-returned medicine is NEVER added to sellable stock by the return itself: it goes to a
--     quarantine lot (outside stock_balances). Only a recorded disposition 'release_to_stock'
--     (authorised inspection) may move it back, as a new stock movement of kind 'return_release'
--   * refund amounts are integer paisa: line refund = quantity x the ORIGINAL unit price
--   * return numbers come from their own gapless counter, moved only inside the return transaction
-- Money is INTEGER paisa; quantities are INTEGER. Timestamps UTC ISO-8601; dates YYYY-MM-DD.

-- migrate:foreign-keys-off
-- Two tables are rebuilt while rows in other tables reference them (sale_allocations →
-- stock_movements, print_attempts → print_jobs). This follows SQLite's documented rebuild
-- procedure: the runner turns foreign keys off BEFORE the transaction (the directive above),
-- the new table is built and filled with the same ids, the old one dropped and the new one renamed,
-- and the runner then requires `PRAGMA foreign_key_check` to be empty before it commits.

-- ---------------------------------------------------------------------------------------------
-- Rebuild stock_movements to allow kind 'return_release' (positive only)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE stock_movements_v5 (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id         TEXT NOT NULL,
  batch_id           TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('opening', 'purchase', 'adjustment', 'sale', 'return_release')),
  quantity_base      INTEGER NOT NULL CHECK (quantity_base <> 0),
  balance_after_base INTEGER NOT NULL CHECK (balance_after_base >= 0),
  source_id          TEXT NOT NULL,
  unit_id            TEXT NOT NULL,
  unit_quantity      INTEGER NOT NULL CHECK (unit_quantity >= 1),
  reason             TEXT,
  user_id            TEXT NOT NULL REFERENCES users (id),
  occurred_at        TEXT NOT NULL,
  CHECK (kind <> 'sale' OR quantity_base < 0),
  CHECK (kind NOT IN ('opening', 'purchase', 'return_release') OR quantity_base > 0),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id)
) STRICT;

INSERT INTO stock_movements_v5
  (id, product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, reason, user_id, occurred_at)
SELECT id, product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, reason, user_id, occurred_at
  FROM stock_movements ORDER BY id;

DROP TABLE stock_movements;
ALTER TABLE stock_movements_v5 RENAME TO stock_movements;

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
-- Return numbers
-- ---------------------------------------------------------------------------------------------
INSERT INTO sequences (name, value) VALUES ('return', 0);

-- Owner policy switch: releasing inspected returns to sellable stock is OFF until approved.
INSERT INTO app_meta (key, value, updated_at)
VALUES ('returns_release_enabled', '0', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- Returns
-- ---------------------------------------------------------------------------------------------
CREATE TABLE returns (
  id             TEXT PRIMARY KEY NOT NULL, -- client return id: re-submitting is idempotent
  return_seq     INTEGER NOT NULL UNIQUE CHECK (return_seq >= 1),
  return_no      TEXT NOT NULL UNIQUE,
  sale_id        TEXT NOT NULL REFERENCES sales (id),
  business_date  TEXT NOT NULL CHECK (business_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  -- 'refund': goods back + cash refund. 'inventory_only': goods back, no money (admin, documented reason).
  kind           TEXT NOT NULL CHECK (kind IN ('refund', 'inventory_only')),
  reason_code    TEXT NOT NULL CHECK (reason_code IN ('changed_mind', 'wrong_item', 'damaged_or_defective',
                   'expired_or_short_dated', 'adverse_reaction', 'prescription_changed', 'other')),
  reason_note    TEXT NOT NULL CHECK (length(trim(reason_note)) >= 3),
  line_count     INTEGER NOT NULL CHECK (line_count >= 1),
  refund_paisa   INTEGER NOT NULL CHECK (refund_paisa >= 0),
  recorded_by    TEXT NOT NULL REFERENCES users (id),
  authorized_by  TEXT NOT NULL REFERENCES users (id),
  payload_hash   TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  CHECK (kind <> 'inventory_only' OR refund_paisa = 0)
) STRICT;
CREATE INDEX returns_sale ON returns (sale_id);
CREATE INDEX returns_created ON returns (created_at);

CREATE TABLE return_items (
  id                  TEXT PRIMARY KEY NOT NULL,
  return_id           TEXT NOT NULL REFERENCES returns (id),
  line_no             INTEGER NOT NULL CHECK (line_no >= 1),
  sale_item_id        TEXT NOT NULL REFERENCES sale_items (id),
  product_id          TEXT NOT NULL,
  unit_id             TEXT NOT NULL,
  -- Snapshot copied from the ORIGINAL sale line (never from the current catalog)
  brand_name          TEXT NOT NULL,
  strength            TEXT NOT NULL,
  dosage_form         TEXT NOT NULL,
  unit_label          TEXT NOT NULL,
  base_units_per_unit INTEGER NOT NULL CHECK (base_units_per_unit >= 1),
  base_unit_plural    TEXT NOT NULL,
  unit_price_paisa    INTEGER NOT NULL CHECK (unit_price_paisa >= 0),
  quantity            INTEGER NOT NULL CHECK (quantity >= 1),
  base_quantity       INTEGER NOT NULL CHECK (base_quantity = quantity * base_units_per_unit),
  refund_paisa        INTEGER NOT NULL CHECK (refund_paisa = quantity * unit_price_paisa OR refund_paisa = 0),
  condition           TEXT NOT NULL CHECK (condition IN ('sealed_intact', 'opened', 'damaged', 'expired', 'not_inspected')),
  stock_action        TEXT NOT NULL CHECK (stock_action IN ('quarantine', 'dispose')),
  UNIQUE (return_id, line_no),
  UNIQUE (return_id, sale_item_id),
  FOREIGN KEY (unit_id, product_id) REFERENCES product_units (id, product_id)
) STRICT;
CREATE INDEX return_items_sale_item ON return_items (sale_item_id);

-- Never return more of a sale line than was sold (across ALL returns of that sale).
CREATE TRIGGER return_items_within_sold BEFORE INSERT ON return_items
WHEN (SELECT coalesce(sum(r.base_quantity), 0) FROM return_items r WHERE r.sale_item_id = NEW.sale_item_id)
     + NEW.base_quantity > (SELECT base_quantity FROM sale_items WHERE id = NEW.sale_item_id)
  OR (SELECT product_id FROM sale_items WHERE id = NEW.sale_item_id) IS NOT NEW.product_id
  OR (SELECT unit_id FROM sale_items WHERE id = NEW.sale_item_id) IS NOT NEW.unit_id
BEGIN SELECT RAISE(ABORT, 'return exceeds the quantity sold on this line'); END;

-- Which sold batch allocation each returned unit is attributed to (provenance).
CREATE TABLE return_allocations (
  id                 TEXT PRIMARY KEY NOT NULL,
  return_id          TEXT NOT NULL REFERENCES returns (id),
  return_item_id     TEXT NOT NULL REFERENCES return_items (id),
  sale_allocation_id TEXT NOT NULL REFERENCES sale_allocations (id),
  product_id         TEXT NOT NULL,
  batch_id           TEXT NOT NULL,
  batch_no           TEXT NOT NULL,
  expiry_date        TEXT NOT NULL,
  quantity_base      INTEGER NOT NULL CHECK (quantity_base >= 1),
  UNIQUE (return_item_id, sale_allocation_id),
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;
CREATE INDEX return_allocations_sale_allocation ON return_allocations (sale_allocation_id);

CREATE TRIGGER return_allocations_within_sold BEFORE INSERT ON return_allocations
WHEN (SELECT coalesce(sum(quantity_base), 0) FROM return_allocations WHERE sale_allocation_id = NEW.sale_allocation_id)
     + NEW.quantity_base > (SELECT quantity_base FROM sale_allocations WHERE id = NEW.sale_allocation_id)
  OR (SELECT batch_id FROM sale_allocations WHERE id = NEW.sale_allocation_id) IS NOT NEW.batch_id
BEGIN SELECT RAISE(ABORT, 'return exceeds the quantity sold from this batch'); END;

-- Serialized packs returned (one row per physical pack; each sold serial returnable once).
CREATE TABLE return_item_codes (
  id                TEXT PRIMARY KEY NOT NULL,
  return_id         TEXT NOT NULL REFERENCES returns (id),
  return_item_id    TEXT NOT NULL REFERENCES return_items (id),
  sale_item_code_id TEXT NOT NULL UNIQUE REFERENCES sale_item_codes (id),
  gtin              TEXT NOT NULL,
  serial            TEXT NOT NULL
) STRICT;

CREATE TABLE refunds (
  id            TEXT PRIMARY KEY NOT NULL,
  return_id     TEXT NOT NULL UNIQUE REFERENCES returns (id),
  method        TEXT NOT NULL CHECK (method IN ('cash')),
  amount_paisa  INTEGER NOT NULL CHECK (amount_paisa >= 0),
  paid_at       TEXT NOT NULL,
  paid_by       TEXT NOT NULL REFERENCES users (id),
  authorized_by TEXT NOT NULL REFERENCES users (id)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Quarantine: returned medicine held OUTSIDE sellable stock until a recorded disposition
-- ---------------------------------------------------------------------------------------------
CREATE TABLE quarantine_lots (
  id                   TEXT PRIMARY KEY NOT NULL,
  return_id            TEXT NOT NULL REFERENCES returns (id),
  return_allocation_id TEXT NOT NULL UNIQUE REFERENCES return_allocations (id),
  product_id           TEXT NOT NULL,
  batch_id             TEXT NOT NULL,
  quantity_base        INTEGER NOT NULL CHECK (quantity_base >= 1),
  condition            TEXT NOT NULL CHECK (condition IN ('sealed_intact', 'opened', 'damaged', 'expired', 'not_inspected')),
  serialized           INTEGER NOT NULL CHECK (serialized IN (0, 1)),
  created_at           TEXT NOT NULL,
  FOREIGN KEY (batch_id, product_id) REFERENCES stock_batches (id, product_id)
) STRICT;
CREATE INDEX quarantine_lots_product ON quarantine_lots (product_id);

CREATE TABLE quarantine_dispositions (
  id           TEXT PRIMARY KEY NOT NULL, -- client request id: re-submitting is idempotent
  lot_id       TEXT NOT NULL REFERENCES quarantine_lots (id),
  decision     TEXT NOT NULL CHECK (decision IN ('release_to_stock', 'dispose', 'return_to_supplier')),
  quantity_base INTEGER NOT NULL CHECK (quantity_base >= 1),
  inspection   TEXT, -- JSON checklist recorded for a release
  note         TEXT NOT NULL CHECK (length(trim(note)) >= 3),
  decided_by   TEXT NOT NULL REFERENCES users (id),
  decided_at   TEXT NOT NULL,
  movement_id  INTEGER UNIQUE REFERENCES stock_movements (id),
  CHECK ((decision = 'release_to_stock') = (movement_id IS NOT NULL)),
  CHECK (decision <> 'release_to_stock' OR inspection IS NOT NULL)
) STRICT;
CREATE INDEX quarantine_dispositions_lot ON quarantine_dispositions (lot_id);

CREATE TRIGGER quarantine_dispositions_within_lot BEFORE INSERT ON quarantine_dispositions
WHEN (SELECT coalesce(sum(quantity_base), 0) FROM quarantine_dispositions WHERE lot_id = NEW.lot_id)
     + NEW.quantity_base > (SELECT quantity_base FROM quarantine_lots WHERE id = NEW.lot_id)
BEGIN SELECT RAISE(ABORT, 'disposition exceeds the quarantined quantity'); END;
-- Serialized packs are never released back to sellable stock here (DRAP traceability, D-03).
CREATE TRIGGER quarantine_no_serial_release BEFORE INSERT ON quarantine_dispositions
WHEN NEW.decision = 'release_to_stock' AND (SELECT serialized FROM quarantine_lots WHERE id = NEW.lot_id) = 1
BEGIN SELECT RAISE(ABORT, 'serialized packs cannot be released to sellable stock'); END;

-- ---------------------------------------------------------------------------------------------
-- Rebuild print_jobs so return receipts use the same queue (no new financial records)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE print_jobs_v5 (
  id              TEXT PRIMARY KEY NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('sale_receipt', 'sale_reprint', 'return_receipt', 'return_reprint')),
  sale_id         TEXT NOT NULL REFERENCES sales (id),
  return_id       TEXT REFERENCES returns (id),
  copy_number     INTEGER NOT NULL CHECK (copy_number >= 1),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'uncertain', 'cancelled')),
  attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      TEXT,
  last_error_code TEXT,
  payload         TEXT NOT NULL,
  requested_by    TEXT REFERENCES users (id),
  printer_name    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  completed_at    TEXT,
  CHECK ((kind IN ('sale_receipt', 'return_receipt')) = (copy_number = 1)),
  CHECK ((kind IN ('return_receipt', 'return_reprint')) = (return_id IS NOT NULL)),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
) STRICT;

INSERT INTO print_jobs_v5
  (id, kind, sale_id, return_id, copy_number, status, attempts, last_error, last_error_code, payload,
   requested_by, printer_name, created_at, updated_at, completed_at)
SELECT id, kind, sale_id, NULL, copy_number, status, attempts, last_error, last_error_code, payload,
       requested_by, printer_name, created_at, updated_at, completed_at
  FROM print_jobs;

DROP TABLE print_jobs;
ALTER TABLE print_jobs_v5 RENAME TO print_jobs;
-- One copy number per document (a sale's receipts, or one return's receipts).
CREATE UNIQUE INDEX print_jobs_document_copy ON print_jobs (sale_id, coalesce(return_id, ''), copy_number);
CREATE INDEX print_jobs_status ON print_jobs (status, created_at);
CREATE INDEX print_jobs_return ON print_jobs (return_id);

CREATE TRIGGER print_jobs_frozen BEFORE UPDATE OF id, kind, sale_id, return_id, copy_number, payload, requested_by, created_at ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print job content is immutable'); END;
CREATE TRIGGER print_jobs_no_delete BEFORE DELETE ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print jobs are kept for audit'); END;
CREATE TRIGGER print_jobs_completed_final BEFORE UPDATE OF status ON print_jobs
WHEN OLD.status = 'completed' AND NEW.status <> 'completed'
BEGIN SELECT RAISE(ABORT, 'a completed print job cannot change status'); END;

-- ---------------------------------------------------------------------------------------------
-- Immutability of return records
-- ---------------------------------------------------------------------------------------------
CREATE TRIGGER returns_no_update BEFORE UPDATE ON returns BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER returns_no_delete BEFORE DELETE ON returns BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_items_no_update BEFORE UPDATE ON return_items BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_items_no_delete BEFORE DELETE ON return_items BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_allocations_no_update BEFORE UPDATE ON return_allocations BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_allocations_no_delete BEFORE DELETE ON return_allocations BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_item_codes_no_update BEFORE UPDATE ON return_item_codes BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER return_item_codes_no_delete BEFORE DELETE ON return_item_codes BEGIN SELECT RAISE(ABORT, 'returns are immutable'); END;
CREATE TRIGGER refunds_no_update BEFORE UPDATE ON refunds BEGIN SELECT RAISE(ABORT, 'refunds are immutable'); END;
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds BEGIN SELECT RAISE(ABORT, 'refunds are immutable'); END;
CREATE TRIGGER quarantine_lots_no_update BEFORE UPDATE ON quarantine_lots BEGIN SELECT RAISE(ABORT, 'quarantine records are immutable'); END;
CREATE TRIGGER quarantine_lots_no_delete BEFORE DELETE ON quarantine_lots BEGIN SELECT RAISE(ABORT, 'quarantine records are immutable'); END;
CREATE TRIGGER quarantine_dispositions_no_update BEFORE UPDATE ON quarantine_dispositions BEGIN SELECT RAISE(ABORT, 'quarantine records are immutable'); END;
CREATE TRIGGER quarantine_dispositions_no_delete BEFORE DELETE ON quarantine_dispositions BEGIN SELECT RAISE(ABORT, 'quarantine records are immutable'); END;
