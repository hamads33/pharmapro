import type { SyncStatus } from '@pharmapro/contracts';
import { one } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

/**
 * Cloud sync is not built until M3. Since M2A every completed sale writes a durable outbox event in
 * the same transaction, so the count of events waiting to be sent is real (never a made-up zero).
 */
export function getSyncStatus(db?: LocalDatabase | null): SyncStatus {
  const pending = db
    ? (one<{ n: number }>(db, "SELECT count(*) AS n FROM outbox_events WHERE status = 'pending'")
        ?.n ?? 0)
    : null;
  return {
    state: 'not_configured',
    pendingEvents: pending,
    lastSuccessAt: null,
    lastError: null,
    detail:
      pending === null
        ? 'Cloud sync is not set up. The local database is not available.'
        : `Cloud sync is not set up yet (M3). ${pending} sale${pending === 1 ? '' : 's'} saved on this computer ${pending === 1 ? 'is' : 'are'} queued to send later.`,
  };
}
