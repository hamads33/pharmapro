import type { LocalDatabase } from '../db/sqlite';
import { run } from '../db/query';
import { advanceClockHighWater } from './clock';

export interface AuditEntry {
  userId: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  summary: string;
  details?: unknown;
  at: Date;
}

/**
 * Append-only (enforced by triggers). Call inside the same transaction as the change. Every audited
 * action also advances the clock high-water mark used by the clock-rollback guard.
 */
export function writeAudit(db: LocalDatabase, e: AuditEntry): void {
  run(
    db,
    `INSERT INTO audit_log (occurred_at, user_id, action, entity_type, entity_id, summary, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    e.at.toISOString(),
    e.userId,
    e.action,
    e.entityType ?? null,
    e.entityId ?? null,
    e.summary,
    e.details === undefined ? null : JSON.stringify(e.details),
  );
  advanceClockHighWater(db, e.at);
}
