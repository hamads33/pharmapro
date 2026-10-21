-- 0004 receipt printing (M2B-1)
--
-- Print-job lifecycle (one row per physical receipt the shop intends to produce):
--   pending    → waiting to be sent (no printer chosen yet, or not started)
--   processing → handed to the Windows printer driver; the outcome is not recorded yet
--   completed  → the driver accepted the whole job (spooled). NOT proof that paper came out
--   failed     → the driver refused or reported an error; nothing is assumed printed
--   uncertain  → the app stopped (crash, power, hang) while the job was `processing`:
--                paper MAY have printed. Never retried automatically; a person decides
--   cancelled  → reserved
-- A reprint is a NEW job (kind 'sale_reprint', copy_number ≥ 2) carrying the ORIGINAL frozen
-- receipt payload. Printing never touches sales, payments or stock (those tables are immutable).

-- ---------------------------------------------------------------------------------------------
-- Rebuild print_jobs (SQLite cannot alter a CHECK). Nothing references print_jobs.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE print_jobs_v4 (
  id            TEXT PRIMARY KEY NOT NULL, -- also the client request id for reprints (idempotent)
  kind          TEXT NOT NULL CHECK (kind IN ('sale_receipt', 'sale_reprint')),
  sale_id       TEXT NOT NULL REFERENCES sales (id),
  copy_number   INTEGER NOT NULL CHECK (copy_number >= 1),
  status        TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'uncertain', 'cancelled')),
  attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error    TEXT,
  last_error_code TEXT,
  payload       TEXT NOT NULL, -- JSON receipt document frozen at sale time (reprints copy it)
  requested_by  TEXT REFERENCES users (id), -- null for the automatic original
  printer_name  TEXT, -- printer used by the latest attempt
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  completed_at  TEXT,
  UNIQUE (sale_id, copy_number),
  CHECK ((kind = 'sale_receipt') = (copy_number = 1)),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
) STRICT;

INSERT INTO print_jobs_v4
  (id, kind, sale_id, copy_number, status, attempts, last_error, last_error_code, payload, requested_by,
   printer_name, created_at, updated_at, completed_at)
SELECT id, kind, sale_id, 1,
       CASE status WHEN 'printing' THEN 'uncertain' WHEN 'printed' THEN 'completed' ELSE status END,
       attempts, last_error, NULL, payload, NULL, NULL, created_at, updated_at,
       CASE WHEN status = 'printed' THEN COALESCE(printed_at, updated_at) END
  FROM print_jobs;

DROP TABLE print_jobs;
ALTER TABLE print_jobs_v4 RENAME TO print_jobs;
CREATE INDEX print_jobs_status ON print_jobs (status, created_at);
CREATE INDEX print_jobs_sale ON print_jobs (sale_id, copy_number);

CREATE TRIGGER print_jobs_frozen BEFORE UPDATE OF id, kind, sale_id, copy_number, payload, requested_by, created_at ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print job content is immutable'); END;
CREATE TRIGGER print_jobs_no_delete BEFORE DELETE ON print_jobs
BEGIN SELECT RAISE(ABORT, 'print jobs are kept for audit'); END;
-- A completed receipt stays completed (prevents an accidental second "original").
CREATE TRIGGER print_jobs_completed_final BEFORE UPDATE OF status ON print_jobs
WHEN OLD.status = 'completed' AND NEW.status <> 'completed'
BEGIN SELECT RAISE(ABORT, 'a completed print job cannot change status'); END;

-- ---------------------------------------------------------------------------------------------
-- Every hand-over to a printer driver, kept forever (PRT-05 "recorded reprint attempt").
-- ---------------------------------------------------------------------------------------------
CREATE TABLE print_attempts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id        TEXT NOT NULL REFERENCES print_jobs (id),
  attempt_no    INTEGER NOT NULL CHECK (attempt_no >= 1),
  printer_name  TEXT NOT NULL,
  simulated     INTEGER NOT NULL CHECK (simulated IN (0, 1)),
  started_by    TEXT REFERENCES users (id),
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  outcome       TEXT CHECK (outcome IN ('completed', 'failed', 'uncertain')),
  error_code    TEXT,
  error_message TEXT,
  UNIQUE (job_id, attempt_no),
  CHECK ((outcome IS NULL) = (finished_at IS NULL))
) STRICT;
CREATE TRIGGER print_attempts_no_delete BEFORE DELETE ON print_attempts
BEGIN SELECT RAISE(ABORT, 'print attempts are kept for audit'); END;
-- An attempt is written once when it starts and closed once; history never changes after.
CREATE TRIGGER print_attempts_close_once BEFORE UPDATE ON print_attempts
WHEN OLD.outcome IS NOT NULL
  OR NEW.id <> OLD.id OR NEW.job_id <> OLD.job_id OR NEW.attempt_no <> OLD.attempt_no
  OR NEW.printer_name <> OLD.printer_name OR NEW.simulated <> OLD.simulated
  OR NEW.started_at <> OLD.started_at OR NEW.started_by IS NOT OLD.started_by
BEGIN SELECT RAISE(ABORT, 'print attempts are append-only'); END;

-- ---------------------------------------------------------------------------------------------
-- Pharmacy identity printed on receipts (single row). Snapshotted into each new sale's receipt.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE pharmacy_profile (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  name        TEXT NOT NULL CHECK (length(name) <= 60),
  address1    TEXT NOT NULL CHECK (length(address1) <= 60),
  address2    TEXT NOT NULL CHECK (length(address2) <= 60),
  phone       TEXT NOT NULL CHECK (length(phone) <= 30),
  licence_no  TEXT NOT NULL CHECK (length(licence_no) <= 40),
  footer      TEXT NOT NULL CHECK (length(footer) <= 200),
  updated_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL REFERENCES users (id)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Receipt printer settings (single row). Whole millimetres only.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE printer_settings (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  printer_name         TEXT, -- Windows printer queue name; NULL = not chosen
  paper_width_mm       INTEGER NOT NULL CHECK (paper_width_mm IN (58, 80)),
  printable_width_mm   INTEGER NOT NULL CHECK (printable_width_mm BETWEEN 40 AND 80 AND printable_width_mm <= paper_width_mm),
  margin_top_mm        INTEGER NOT NULL CHECK (margin_top_mm BETWEEN 0 AND 20),
  margin_right_mm      INTEGER NOT NULL CHECK (margin_right_mm BETWEEN 0 AND 15),
  margin_bottom_mm     INTEGER NOT NULL CHECK (margin_bottom_mm BETWEEN 0 AND 30),
  margin_left_mm       INTEGER NOT NULL CHECK (margin_left_mm BETWEEN 0 AND 15),
  font_size            TEXT NOT NULL CHECK (font_size IN ('normal', 'large')),
  auto_print           INTEGER NOT NULL CHECK (auto_print IN (0, 1)),
  -- Last test print as reported by the driver, and a PERSON's confirmation that paper came out.
  last_test_at         TEXT,
  last_test_outcome    TEXT CHECK (last_test_outcome IN ('completed', 'failed', 'uncertain')),
  last_test_message    TEXT,
  last_test_simulated  INTEGER CHECK (last_test_simulated IN (0, 1)),
  confirmed_at         TEXT,
  confirmed_by         TEXT REFERENCES users (id),
  confirmed_printer    TEXT,
  updated_at           TEXT NOT NULL,
  updated_by           TEXT REFERENCES users (id)
) STRICT;

-- Defaults for the confirmed hardware: Xprinter XP-T80Q, 80 mm paper, 72 mm print width.
INSERT INTO printer_settings
  (id, printer_name, paper_width_mm, printable_width_mm, margin_top_mm, margin_right_mm, margin_bottom_mm,
   margin_left_mm, font_size, auto_print, updated_at, updated_by)
VALUES (1, NULL, 80, 72, 2, 0, 4, 0, 'normal', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL);
