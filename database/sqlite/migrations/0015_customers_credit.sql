-- 0015 customers and credit (khata).
--
-- A sale may be paid partly or wholly "on account": the customer takes the medicine now and
-- owes the amount. Money stays honest:
--   * payments gains the method 'account' (no cash changes hands: tendered = amount, change 0),
--     so every sale's payments still add up to its total (cloud identity unchanged);
--   * the cash drawer counts only 'cash' payments;
--   * what a customer owes is the sum of their ledger entries (append-only, never edited).
-- Customers and the ledger stay on this computer (not synced to the cloud yet).
--
-- payments is rebuilt only to widen its method CHECK. Nothing references payments; the copy
-- keeps every row, the index, the immutability triggers and the sync trigger exactly as before.

CREATE TABLE payments_v15 (
  id             TEXT PRIMARY KEY NOT NULL,
  sale_id        TEXT NOT NULL REFERENCES sales (id),
  method         TEXT NOT NULL CHECK (method IN ('cash', 'account')),
  amount_paisa   INTEGER NOT NULL CHECK (amount_paisa >= 0),
  tendered_paisa INTEGER NOT NULL CHECK (tendered_paisa >= amount_paisa),
  change_paisa   INTEGER NOT NULL CHECK (change_paisa = tendered_paisa - amount_paisa),
  received_at    TEXT NOT NULL,
  received_by    TEXT NOT NULL REFERENCES users (id),
  CHECK (method <> 'account' OR (tendered_paisa = amount_paisa AND amount_paisa > 0))
) STRICT;
INSERT INTO payments_v15 (id, sale_id, method, amount_paisa, tendered_paisa, change_paisa, received_at, received_by)
SELECT id, sale_id, method, amount_paisa, tendered_paisa, change_paisa, received_at, received_by FROM payments;
DROP TABLE payments;
ALTER TABLE payments_v15 RENAME TO payments;
CREATE INDEX payments_sale ON payments (sale_id);
CREATE TRIGGER payments_no_update BEFORE UPDATE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'payments are immutable'); END;
CREATE TRIGGER sync_payments_insert AFTER INSERT ON payments
BEGIN
  INSERT INTO sync_journal (event_id, table_name, op, row_key, data, origin, created_at)
  VALUES (lower(hex(randomblob(16))), 'payments', 'insert', CAST(NEW.id AS TEXT), json_object('id', NEW.id, 'sale_id', NEW.sale_id, 'method', NEW.method, 'amount_paisa', NEW.amount_paisa, 'tendered_paisa', NEW.tendered_paisa, 'change_paisa', NEW.change_paisa, 'received_at', NEW.received_at, 'received_by', NEW.received_by), 'live', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

-- refunds: a return on a sale that was partly on account credits the customer's account
-- (method 'account') instead of paying cash. One refund row per return, as before.
CREATE TABLE refunds_v15 (
  id            TEXT PRIMARY KEY NOT NULL,
  return_id     TEXT NOT NULL UNIQUE REFERENCES returns (id),
  method        TEXT NOT NULL CHECK (method IN ('cash', 'account')),
  amount_paisa  INTEGER NOT NULL CHECK (amount_paisa >= 0),
  paid_at       TEXT NOT NULL,
  paid_by       TEXT NOT NULL REFERENCES users (id),
  authorized_by TEXT NOT NULL REFERENCES users (id)
) STRICT;
INSERT INTO refunds_v15 (id, return_id, method, amount_paisa, paid_at, paid_by, authorized_by)
SELECT id, return_id, method, amount_paisa, paid_at, paid_by, authorized_by FROM refunds;
DROP TABLE refunds;
ALTER TABLE refunds_v15 RENAME TO refunds;
CREATE TRIGGER refunds_no_update BEFORE UPDATE ON refunds BEGIN SELECT RAISE(ABORT, 'refunds are immutable'); END;
CREATE TRIGGER refunds_no_delete BEFORE DELETE ON refunds BEGIN SELECT RAISE(ABORT, 'refunds are immutable'); END;
CREATE TRIGGER sync_refunds_insert AFTER INSERT ON refunds
BEGIN
  INSERT INTO sync_journal (event_id, table_name, op, row_key, data, origin, created_at)
  VALUES (lower(hex(randomblob(16))), 'refunds', 'insert', CAST(NEW.id AS TEXT), json_object('id', NEW.id, 'return_id', NEW.return_id, 'method', NEW.method, 'amount_paisa', NEW.amount_paisa, 'paid_at', NEW.paid_at, 'paid_by', NEW.paid_by, 'authorized_by', NEW.authorized_by), 'live', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TABLE customers (
  id                 TEXT PRIMARY KEY NOT NULL,
  name               TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  phone              TEXT CHECK (phone IS NULL OR length(phone) <= 30),
  notes              TEXT CHECK (notes IS NULL OR length(notes) <= 300),
  -- Most a customer may owe. 0 = no credit (customer kept for records only).
  credit_limit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_paisa >= 0),
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at         TEXT NOT NULL,
  created_by         TEXT NOT NULL REFERENCES users (id),
  updated_at         TEXT NOT NULL
) STRICT;
CREATE INDEX customers_name ON customers (name COLLATE NOCASE);
CREATE UNIQUE INDEX customers_phone ON customers (phone) WHERE phone IS NOT NULL;

-- Append-only. amount_paisa > 0 increases what the customer owes; < 0 reduces it.
CREATE TABLE customer_ledger (
  id           TEXT PRIMARY KEY NOT NULL,
  customer_id  TEXT NOT NULL REFERENCES customers (id),
  kind         TEXT NOT NULL CHECK (kind IN ('sale', 'payment', 'return', 'adjustment')),
  amount_paisa INTEGER NOT NULL CHECK (amount_paisa <> 0),
  sale_id      TEXT REFERENCES sales (id),
  return_id    TEXT REFERENCES returns (id),
  note         TEXT CHECK (note IS NULL OR length(note) <= 200),
  created_at   TEXT NOT NULL,
  created_by   TEXT NOT NULL REFERENCES users (id),
  CHECK (kind <> 'sale' OR (amount_paisa > 0 AND sale_id IS NOT NULL)),
  CHECK (kind <> 'payment' OR amount_paisa < 0),
  CHECK (kind <> 'return' OR (amount_paisa < 0 AND return_id IS NOT NULL)),
  CHECK (kind <> 'adjustment' OR note IS NOT NULL)
) STRICT;
CREATE INDEX customer_ledger_customer ON customer_ledger (customer_id, created_at);
CREATE UNIQUE INDEX customer_ledger_sale ON customer_ledger (sale_id) WHERE kind = 'sale';
CREATE UNIQUE INDEX customer_ledger_return ON customer_ledger (return_id) WHERE kind = 'return';
CREATE TRIGGER customer_ledger_no_update BEFORE UPDATE ON customer_ledger
BEGIN SELECT RAISE(ABORT, 'customer ledger entries are immutable'); END;
CREATE TRIGGER customer_ledger_no_delete BEFORE DELETE ON customer_ledger
BEGIN SELECT RAISE(ABORT, 'customer ledger entries are immutable'); END;

-- Which customer a sale was made to (also for cash sales, for the customer's history).
CREATE TABLE sale_customers (
  sale_id     TEXT PRIMARY KEY NOT NULL REFERENCES sales (id),
  customer_id TEXT NOT NULL REFERENCES customers (id)
) STRICT;
CREATE INDEX sale_customers_customer ON sale_customers (customer_id);

-- Cash a customer paid towards their balance, by shift (it goes into that drawer).
CREATE TABLE customer_payment_attribution (
  ledger_id TEXT PRIMARY KEY NOT NULL REFERENCES customer_ledger (id),
  shift_id  TEXT REFERENCES cashier_shifts (id),
  counter_id TEXT
) STRICT;
