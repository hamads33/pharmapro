import { createHash } from 'node:crypto';
import { openLocalDatabase } from '../../db/sqlite';
import type { LocalDatabase } from '../../db/sqlite';
import { one, run, transaction } from '../../db/query';
import type { ReleaseManifest } from '@pharmapro/licensing';

// Separate from the pharmacy ledger and its restores. Missing/corrupt state is never reset
// automatically. A restored pharmacy backup cannot reset accepted update metadata.
export function openUpdateDatabase(file: string): LocalDatabase {
  const db = openLocalDatabase(file);
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number })
    .user_version;
  if (version > 1) {
    db.close();
    throw new Error('Update security state belongs to a newer application.');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS update_history (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL,event TEXT NOT NULL,version TEXT,channel TEXT,release_id TEXT,detail TEXT);
    CREATE TRIGGER IF NOT EXISTS update_history_immutable_update BEFORE UPDATE ON update_history BEGIN SELECT RAISE(ABORT,'update history is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS update_history_immutable_delete BEFORE DELETE ON update_history BEGIN SELECT RAISE(ABORT,'update history is append-only'); END;
    CREATE TABLE IF NOT EXISTS update_manifest_state (
      channel TEXT PRIMARY KEY,sequence INTEGER NOT NULL,digest TEXT NOT NULL,clock_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS update_pending(request_id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS update_clock(id INTEGER PRIMARY KEY CHECK(id=1),clock_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS update_window (id INTEGER PRIMARY KEY CHECK(id=1), until_at TEXT NOT NULL, token TEXT NOT NULL);
    PRAGMA user_version=1;`);
  return db;
}

export function acceptFreshManifest(db: LocalDatabase, m: ReleaseManifest, now: Date) {
  // Retain observed time even when a verified but expired manifest is refused. Rolling the
  // Windows clock back after an expiry failure must not revive that signed metadata.
  const trustedClock = transaction(db, () => {
    const previous =
      one<{ clock_ms: number }>(db, 'SELECT clock_ms FROM update_clock WHERE id=1')?.clock_ms ?? 0;
    const value = Math.max(now.getTime(), previous);
    if (!Number.isFinite(value)) throw new Error('Invalid update clock.');
    run(db, 'INSERT OR REPLACE INTO update_clock VALUES(1,?)', value);
    return value;
  });
  return transaction(db, () => {
    const old = one<{ sequence: number; digest: string; clock_ms: number }>(
      db,
      'SELECT * FROM update_manifest_state WHERE channel=?',
      m.channel,
    );
    const clock = Math.max(trustedClock, old?.clock_ms ?? 0);
    const published = Date.parse(m.publishedAt),
      expiry = Date.parse(m.expiresAt);
    if (
      !Number.isFinite(clock) ||
      expiry <= clock ||
      published > clock + 300_000 ||
      expiry <= published ||
      expiry - published > 24 * 3600_000
    )
      throw new Error('Release metadata expired or has an invalid signed lifetime.');
    const digest = createHash('sha256').update(JSON.stringify(m)).digest('hex');
    if (
      old &&
      (m.sequence < old.sequence || (m.sequence === old.sequence && old.digest !== digest))
    )
      throw new Error('Stale or conflicting release sequence refused.');
    run(
      db,
      `INSERT INTO update_manifest_state(channel,sequence,digest,clock_ms) VALUES(?,?,?,?)
      ON CONFLICT(channel) DO UPDATE SET sequence=excluded.sequence,digest=excluded.digest,clock_ms=excluded.clock_ms`,
      m.channel,
      m.sequence,
      digest,
      clock,
    );
    return m;
  });
}
