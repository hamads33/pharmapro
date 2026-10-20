import type { SyncStatus } from '@pharmapro/contracts';

/** Cloud sync does not exist in M0. The outbox and device credentials arrive in M3. */
export function getSyncStatus(): SyncStatus {
  return {
    state: 'not_configured',
    pendingEvents: null,
    lastSuccessAt: null,
    lastError: null,
    detail: 'Cloud sync is not set up. Sales will be queued locally and sent when M3 is built.',
  };
}
