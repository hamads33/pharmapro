import type { SyncStatus } from '@pharmapro/contracts';
import { one } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

/**
 * Status when the sync engine is not running (database unavailable, or a backend built without
 * sync). The pending count is real when the journal exists; it is never a made-up zero.
 */
export function getSyncStatus(db?: LocalDatabase | null): SyncStatus {
  let pending: number | null = null;
  try {
    pending = db
      ? (one<{ n: number }>(
          db,
          `SELECT coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal'), 0)
                - coalesce((SELECT acked_seq FROM sync_state WHERE id = 1), 0) AS n`,
        )?.n ?? null)
      : null;
  } catch {
    pending = null;
  }
  return {
    state: 'not_configured',
    phase: 'not_configured',
    pendingEvents: pending,
    lastSuccessAt: null,
    lastAttemptAt: null,
    nextAttemptAt: null,
    lastError: null,
    lastErrorCode: null,
    detail:
      pending === null
        ? 'Cloud sync is not available. The local database is not available.'
        : 'Cloud sync is not running on this computer.',
    ackedSeq: null,
    latestSeq: null,
    initialSync: null,
    connection: null,
    credentialProtection: 'unavailable',
    lastReconciliation: null,
  };
}
