-- 0007 backup and recovery (M4A)
--
-- * backup_settings: one row, local only (never synced). Where automatic backups go, how often,
--   how many are kept and the outcome of the last attempt. The backups themselves are files
--   outside the live database folder, each with a JSON manifest; the folder is the source of truth.
-- * Controlled resend after a cloud restore: acked_seq normally only moves forward. An
--   administrator-authorised recovery may move it BACK to what the cloud still holds, so the same
--   events (same ids) are sent again. The database refuses the rewind unless it was armed in the
--   same transaction (rewind_to) and every event in the rewound range is still in the journal.
--   Nothing is regenerated, so the cloud can never receive a different version of an event.

CREATE TABLE backup_settings (
  id                     INTEGER PRIMARY KEY CHECK (id = 1),
  enabled                INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  interval_hours         INTEGER NOT NULL DEFAULT 24 CHECK (interval_hours BETWEEN 1 AND 168),
  keep_count             INTEGER NOT NULL DEFAULT 14 CHECK (keep_count BETWEEN 2 AND 365),
  max_total_mb           INTEGER NOT NULL DEFAULT 5120 CHECK (max_total_mb BETWEEN 50 AND 1048576),
  -- Optional second copy (USB drive, another disk). NULL = only the default folder.
  extra_directory        TEXT CHECK (extra_directory IS NULL OR length(extra_directory) BETWEEN 3 AND 500),
  last_attempt_at        TEXT,
  last_success_at        TEXT,
  last_success_file      TEXT,
  last_error             TEXT,
  last_error_code        TEXT,
  consecutive_failures   INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL,
  updated_by             TEXT REFERENCES users(id)
) STRICT;

INSERT INTO backup_settings (id, updated_at) VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

ALTER TABLE sync_state ADD COLUMN rewind_to INTEGER CHECK (rewind_to IS NULL OR rewind_to >= 0);

DROP TRIGGER sync_state_ack_forward;
CREATE TRIGGER sync_state_ack_forward BEFORE UPDATE OF acked_seq ON sync_state
WHEN NEW.acked_seq > (SELECT coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal'), 0))
  OR (NEW.acked_seq < OLD.acked_seq AND (
        OLD.rewind_to IS NULL
     OR NEW.acked_seq <> OLD.rewind_to
     OR (SELECT count(*) FROM sync_journal WHERE seq > NEW.acked_seq AND seq <= OLD.acked_seq)
          <> OLD.acked_seq - NEW.acked_seq))
BEGIN SELECT RAISE(ABORT, 'acknowledged sequence can only move forward to an existing event'); END;
