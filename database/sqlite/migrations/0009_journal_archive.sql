-- 0009 durable archive of confirmed sync events (M4B; decision Q-67).
--
-- The live journal still keeps confirmed events for 30 days (unchanged). Instead of being thrown
-- away after that, pruned events are MOVED here in the same transaction: gzip-compressed JSON
-- of the original rows (same seq, event id, data), with a SHA-256 of the compressed bytes. The
-- archive is append-only and travels in every backup. If the cloud ever loses older history,
-- "Send lost changes again" restores the original events from here and resends them unchanged;
-- nothing is regenerated. Events pruned before this migration are not in the archive.

CREATE TABLE sync_journal_archive (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  from_seq    INTEGER NOT NULL CHECK (from_seq >= 1),
  to_seq      INTEGER NOT NULL CHECK (to_seq >= from_seq),
  event_count INTEGER NOT NULL CHECK (event_count = to_seq - from_seq + 1),
  sha256      TEXT NOT NULL CHECK (length(sha256) = 64),
  payload     BLOB NOT NULL,
  archived_at TEXT NOT NULL
) STRICT;
CREATE INDEX sync_journal_archive_range ON sync_journal_archive (from_seq, to_seq);
CREATE TRIGGER sync_journal_archive_no_update BEFORE UPDATE ON sync_journal_archive
BEGIN SELECT RAISE(ABORT, 'the journal archive is append-only'); END;
CREATE TRIGGER sync_journal_archive_no_delete BEFORE DELETE ON sync_journal_archive
BEGIN SELECT RAISE(ABORT, 'the journal archive is append-only'); END;
