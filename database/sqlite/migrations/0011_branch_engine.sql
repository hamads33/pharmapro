-- 0011 branch engine (M6B). ADDITIVE ONLY: no existing table is rebuilt and no existing row is
-- changed. See docs/M6B_REPORT.md and docs/M6_DEPLOYMENT_OPTION_A.md.
--
-- Under the approved Option A the main checkout PC's database is the branch's only ledger;
-- other counters reach it over the LAN. These tables record WHERE and IN WHICH SHIFT a document
-- was made, keep each counter's unfinished bills apart, and hold the LAN pairing material.
-- Sales and returns made before this migration have no attribution row: they belong to the
-- branch's main counter (the only counter that existed).

-- ---------------------------------------------------------------------------------------------
-- Cashier shifts (Q-87: opening cash required; a variance above the branch threshold needs a
-- manager's approval). Closed shifts are immutable.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE cashier_shifts (
  id                  TEXT PRIMARY KEY NOT NULL,
  counter_id          TEXT NOT NULL REFERENCES counters (id),
  cashier_id          TEXT NOT NULL REFERENCES users (id),
  status              TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  opened_at           TEXT NOT NULL,
  opening_float_paisa INTEGER NOT NULL CHECK (opening_float_paisa >= 0),
  closed_at           TEXT,
  closed_by           TEXT REFERENCES users (id),
  expected_cash_paisa INTEGER,
  counted_cash_paisa  INTEGER CHECK (counted_cash_paisa IS NULL OR counted_cash_paisa >= 0),
  variance_paisa      INTEGER,
  approved_by         TEXT REFERENCES users (id),
  close_note          TEXT CHECK (close_note IS NULL OR length(close_note) <= 300),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK (status = 'open' OR (expected_cash_paisa IS NOT NULL AND counted_cash_paisa IS NOT NULL
         AND variance_paisa = counted_cash_paisa - expected_cash_paisa))
) STRICT;
-- One open shift per counter: two cashiers never share a drawer silently.
CREATE UNIQUE INDEX cashier_shifts_one_open ON cashier_shifts (counter_id) WHERE status = 'open';
CREATE INDEX cashier_shifts_cashier ON cashier_shifts (cashier_id, opened_at);
CREATE TRIGGER cashier_shifts_closed_final BEFORE UPDATE ON cashier_shifts
WHEN OLD.status = 'closed'
BEGIN SELECT RAISE(ABORT, 'a closed shift is final'); END;
CREATE TRIGGER cashier_shifts_identity BEFORE UPDATE OF id, counter_id, cashier_id, opened_at, opening_float_paisa ON cashier_shifts
BEGIN SELECT RAISE(ABORT, 'shift identity is immutable'); END;
CREATE TRIGGER cashier_shifts_no_delete BEFORE DELETE ON cashier_shifts
BEGIN SELECT RAISE(ABORT, 'shifts are never deleted'); END;

-- ---------------------------------------------------------------------------------------------
-- Where a sale / return was made. Written in the SAME transaction as the document.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE sale_attribution (
  sale_id    TEXT PRIMARY KEY NOT NULL REFERENCES sales (id),
  counter_id TEXT NOT NULL REFERENCES counters (id),
  shift_id   TEXT REFERENCES cashier_shifts (id),
  cashier_id TEXT NOT NULL REFERENCES users (id)
) STRICT;
CREATE INDEX sale_attribution_shift ON sale_attribution (shift_id);
CREATE INDEX sale_attribution_counter ON sale_attribution (counter_id);
CREATE TABLE return_attribution (
  return_id  TEXT PRIMARY KEY NOT NULL REFERENCES returns (id),
  counter_id TEXT NOT NULL REFERENCES counters (id),
  shift_id   TEXT REFERENCES cashier_shifts (id),
  cashier_id TEXT NOT NULL REFERENCES users (id)
) STRICT;
CREATE INDEX return_attribution_shift ON return_attribution (shift_id);
CREATE TRIGGER sale_attribution_no_update BEFORE UPDATE ON sale_attribution
BEGIN SELECT RAISE(ABORT, 'attribution is immutable'); END;
CREATE TRIGGER sale_attribution_no_delete BEFORE DELETE ON sale_attribution
BEGIN SELECT RAISE(ABORT, 'attribution is immutable'); END;
CREATE TRIGGER return_attribution_no_update BEFORE UPDATE ON return_attribution
BEGIN SELECT RAISE(ABORT, 'attribution is immutable'); END;
CREATE TRIGGER return_attribution_no_delete BEFORE DELETE ON return_attribution
BEGIN SELECT RAISE(ABORT, 'attribution is immutable'); END;
-- A sale can only be booked to a shift that is open, at the shift's own counter and cashier.
CREATE TRIGGER sale_attribution_open_shift BEFORE INSERT ON sale_attribution
WHEN NEW.shift_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM cashier_shifts s WHERE s.id = NEW.shift_id AND s.status = 'open'
     AND s.counter_id = NEW.counter_id AND s.cashier_id = NEW.cashier_id)
BEGIN SELECT RAISE(ABORT, 'the shift is not open at this counter for this cashier'); END;
CREATE TRIGGER return_attribution_open_shift BEFORE INSERT ON return_attribution
WHEN NEW.shift_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM cashier_shifts s WHERE s.id = NEW.shift_id AND s.status = 'open'
     AND s.counter_id = NEW.counter_id AND s.cashier_id = NEW.cashier_id)
BEGIN SELECT RAISE(ABORT, 'the shift is not open at this counter for this cashier'); END;

-- ---------------------------------------------------------------------------------------------
-- Unfinished bills of LAN counters, one per (counter, cashier). The main counter keeps using
-- sale_drafts exactly as before, so its existing parked bills are untouched.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE counter_drafts (
  counter_id TEXT NOT NULL REFERENCES counters (id),
  cashier_id TEXT NOT NULL REFERENCES users (id),
  sale_id    TEXT NOT NULL UNIQUE,
  line_count INTEGER NOT NULL CHECK (line_count >= 1),
  lines_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (counter_id, cashier_id)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- LAN pairing (main PC side). A counter's TLS certificate is pinned by its SHA-256 fingerprint;
-- pairing codes are stored only as a slow key derived from the code.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE lan_counter_certs (
  counter_id       TEXT PRIMARY KEY NOT NULL REFERENCES counters (id),
  cert_fingerprint TEXT NOT NULL UNIQUE CHECK (length(cert_fingerprint) = 64),
  paired_at        TEXT NOT NULL,
  paired_by        TEXT REFERENCES users (id)
) STRICT;
CREATE TABLE lan_pairing_codes (
  counter_id TEXT PRIMARY KEY NOT NULL REFERENCES counters (id),
  code_key   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES users (id),
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
) STRICT;

-- Responses to state-changing LAN requests, so a retry after a lost answer returns the same
-- outcome instead of acting twice (sales and returns are also idempotent by their own ids).
CREATE TABLE engine_requests (
  request_id   TEXT PRIMARY KEY NOT NULL,
  counter_id   TEXT NOT NULL REFERENCES counters (id),
  method       TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  response     TEXT NOT NULL CHECK (json_valid(response)),
  created_at   TEXT NOT NULL
) STRICT;

-- Q-87: a closing variance larger than this (either way) needs a manager's approval.
INSERT INTO app_meta (key, value, updated_at)
VALUES ('shift_variance_approval_paisa', '50000', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO NOTHING;
