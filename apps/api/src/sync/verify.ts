import type pg from 'pg';
import { cloudProblems, cloudSummary } from './reconcile';

export interface CloudVerification {
  ok: boolean;
  checkedAt: string;
  installations: Array<{
    installationId: string;
    acceptedThroughSeq: number;
    storedEvents: number;
    lastBatchAt: string | null;
    initialSyncComplete: boolean;
  }>;
  summary: Record<string, number | string>;
  problems: string[];
}

/**
 * Read-only check of a cloud database (the live one, or a test restore of a provider backup):
 * the event log is contiguous and complete for what was acknowledged, and the accounting
 * identities hold (sales = payments, returns = refunds, stock = movements, held returns ≤ received).
 * One REPEATABLE READ snapshot, so concurrent ingestion cannot skew it.
 */
export async function verifyCloud(pool: pg.Pool): Promise<CloudVerification> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const inst = await client.query<{
      installation_id: string;
      accepted_through_seq: number;
      last_batch_at: Date | null;
      snapshot_through_seq: number | null;
      events: number;
      max_seq: number | null;
    }>(
      `SELECT i.installation_id, i.accepted_through_seq, i.last_batch_at, i.snapshot_through_seq,
              (SELECT count(*)::int FROM sync_events e WHERE e.installation_id = i.installation_id) AS events,
              (SELECT max(seq)::int FROM sync_events e WHERE e.installation_id = i.installation_id) AS max_seq
         FROM sync_installation i ORDER BY i.installation_id`,
    );
    const problems: string[] = [];
    for (const r of inst.rows) {
      if (r.events !== r.accepted_through_seq || (r.max_seq ?? 0) !== r.accepted_through_seq)
        problems.push(
          `Installation ${r.installation_id}: ${r.events} events stored (highest ${r.max_seq ?? 0}) but ${r.accepted_through_seq} acknowledged`,
        );
      for (const p of await cloudProblems(client, r.installation_id))
        if (!problems.includes(p)) problems.push(p);
    }
    const summary = await cloudSummary(client);
    await client.query('COMMIT');
    return {
      ok: problems.length === 0,
      checkedAt: new Date().toISOString(),
      installations: inst.rows.map((r) => ({
        installationId: r.installation_id,
        acceptedThroughSeq: r.accepted_through_seq,
        storedEvents: r.events,
        lastBatchAt: r.last_batch_at?.toISOString() ?? null,
        initialSyncComplete:
          r.snapshot_through_seq !== null && r.accepted_through_seq >= r.snapshot_through_seq,
      })),
      summary,
      problems,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type BackupComparison =
  | 'matches'
  | 'cloud_ahead_of_backup'
  | 'cloud_behind_backup'
  | 'different_installation'
  | 'differs';

/**
 * Compares a cloud database with the metrics of a desktop backup taken from the same
 * installation, and says what that means for recovery. Never changes either side.
 */
export function compareWithBackup(
  cloud: CloudVerification,
  backup: {
    installationId: string | null;
    ackedSeq: number;
    latestSeq: number;
    summary: Record<string, number | string>;
  },
): {
  verdict: BackupComparison;
  detail: string;
  differences: Array<{ metric: string; backup: unknown; cloud: unknown }>;
} {
  const inst = cloud.installations.find((i) => i.installationId === backup.installationId);
  if (!inst)
    return {
      verdict: 'different_installation',
      detail: 'This cloud database holds no history for the installation in this backup.',
      differences: [],
    };
  const differences = Object.keys(backup.summary)
    .filter((m) => backup.summary[m] !== cloud.summary[m])
    .map((metric) => ({ metric, backup: backup.summary[metric], cloud: cloud.summary[metric] }));
  if (inst.acceptedThroughSeq > backup.latestSeq)
    return {
      verdict: 'cloud_ahead_of_backup',
      detail: `The cloud has changes up to ${inst.acceptedThroughSeq}; this backup only up to ${backup.latestSeq}. The cloud holds sales the backup lacks: a desktop restored from this backup will refuse to pair (by design). See DISASTER_RECOVERY.md › restored desktop older than the cloud.`,
      differences,
    };
  if (inst.acceptedThroughSeq < backup.ackedSeq)
    return {
      verdict: 'cloud_behind_backup',
      detail: `The cloud has changes up to ${inst.acceptedThroughSeq} but the desktop had confirmed ${backup.ackedSeq}: the cloud lost changes. If the desktop still holds them (30 days), Sync Center › Send lost changes again repairs it.`,
      differences,
    };
  if (inst.acceptedThroughSeq === backup.latestSeq && differences.length === 0 && cloud.ok)
    return {
      verdict: 'matches',
      detail: 'The cloud and the backup hold the same records.',
      differences,
    };
  return {
    verdict: 'differs',
    detail:
      differences.length > 0
        ? `${differences.length} totals differ although the sequence positions are compatible. Investigate before relying on either.`
        : 'The cloud holds part of the backup history (it was still uploading); totals cannot be compared yet.',
    differences,
  };
}
