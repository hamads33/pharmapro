-- 0017 update history (Phase 3). ADDITIVE ONLY. Append-only record of every update step on this
-- computer: what was checked, offered, downloaded and verified, installation attempts and their
-- outcome. "installed" is only recorded when the NEW version actually starts (never because a
-- file was downloaded).
CREATE TABLE update_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  event      TEXT NOT NULL CHECK (event IN ('checked', 'offered', 'not_offered', 'downloaded',
               'verify_failed', 'install_refused', 'install_started', 'installed', 'install_failed',
               'offline_verified', 'offline_rejected', 'window_opened', 'window_closed')),
  version    TEXT,
  channel    TEXT,
  release_id TEXT,
  detail     TEXT CHECK (detail IS NULL OR length(detail) <= 500)
) STRICT;
CREATE TRIGGER update_history_no_update BEFORE UPDATE ON update_history
BEGIN SELECT RAISE(ABORT, 'update history is append-only'); END;
CREATE TRIGGER update_history_no_delete BEFORE DELETE ON update_history
BEGIN SELECT RAISE(ABORT, 'update history is append-only'); END;
