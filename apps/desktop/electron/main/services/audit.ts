import type { LocalDatabase } from '../db/sqlite';
import { run } from '../db/query';

export interface AuditEntry {
  userId: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  summary: string;
  details?: unknown;
  at: Date;
}

/** Append-only (enforced by triggers). Call inside the same transaction as the change. */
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
}
