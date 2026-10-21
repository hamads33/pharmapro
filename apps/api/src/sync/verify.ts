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

/** One journal event of the desktop, as held in a backup (seq, immutable id, table). */
export interface LocalEvent {
  seq: number;
  eventId: string;
  table: string;
}

export interface RecoveryReport {
  verdict:
    | 'same_history'
    | 'cloud_has_newer_records'
    | 'cloud_missing_records'
    | 'histories_diverged'
    | 'different_installation';
  /** Always false: this is a dry run. Activation of a recovered state stays blocked here. */
  activationAllowed: false;
  compared: { from: number; to: number; matched: number };
  divergedAt: { seq: number; local: string; cloud: string } | null;
  cloudOnly: {
    fromSeq: number;
    events: number;
    byTable: Record<string, number>;
    sales: Array<{ receiptNo: string; totalPaisa: number; completedAt: string; eventId: string }>;
    salesTotalPaisa: number;
    paymentsPaisa: number;
    refundsPaisa: number;
    stockMovements: number;
  };
  localOnly: { fromSeq: number; events: number };
  nextSteps: string[];
}

/**
 * Q-66 dry-run discrepancy report for a desktop backup that is older than the cloud (or otherwise
 * disagrees with it). Compares the immutable event ids seq by seq where both sides still hold the
 * event, then lists exactly what only the cloud holds (receipts, amounts) and what only the
 * backup holds. Read-only on both sides; it never activates or merges anything.
 */
export async function recoveryReport(
  pool: pg.Pool,
  installationId: string,
  local: LocalEvent[],
): Promise<RecoveryReport> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const inst = await client.query<{ accepted_through_seq: number }>(
      'SELECT accepted_through_seq FROM sync_installation WHERE installation_id = $1',
      [installationId],
    );
    const empty = {
      fromSeq: 0,
      events: 0,
      byTable: {},
      sales: [],
      salesTotalPaisa: 0,
      paymentsPaisa: 0,
      refundsPaisa: 0,
      stockMovements: 0,
    };
    if (!inst.rows[0]) {
      await client.query('COMMIT');
      return {
        verdict: 'different_installation',
        activationAllowed: false,
        compared: { from: 0, to: 0, matched: 0 },
        divergedAt: null,
        cloudOnly: empty,
        localOnly: { fromSeq: 0, events: local.length },
        nextSteps: [
          'This cloud database holds no history for the installation in this backup. Check that the right backup and cloud are being compared.',
        ],
      };
    }
    const cloudHas = Number(inst.rows[0].accepted_through_seq);
    const localMax = local.reduce((m, e) => Math.max(m, e.seq), 0);
    const localMin = local.reduce((m, e) => Math.min(m, e.seq), Number.MAX_SAFE_INTEGER);
    const overlapTo = Math.min(cloudHas, localMax);
    const cloudIds = new Map<number, string>();
    if (local.length > 0 && overlapTo >= localMin) {
      const r = await client.query<{ seq: string; event_id: string }>(
        'SELECT seq, event_id FROM sync_events WHERE installation_id = $1 AND seq BETWEEN $2 AND $3',
        [installationId, localMin, overlapTo],
      );
      for (const row of r.rows) cloudIds.set(Number(row.seq), row.event_id);
    }
    let matched = 0;
    let divergedAt: RecoveryReport['divergedAt'] = null;
    for (const e of [...local].sort((a, b) => a.seq - b.seq)) {
      if (e.seq > overlapTo) break;
      const c = cloudIds.get(e.seq);
      if (c === undefined) continue;
      if (c !== e.eventId) {
        divergedAt = { seq: e.seq, local: e.eventId, cloud: c };
        break;
      }
      matched++;
    }
    const cloudOnly = {
      ...empty,
      fromSeq: localMax + 1,
      byTable: {} as Record<string, number>,
      sales: [] as RecoveryReport['cloudOnly']['sales'],
    };
    if (cloudHas > localMax) {
      const r = await client.query<{
        table_name: string;
        event_id: string;
        data: Record<string, unknown> | null;
      }>(
        'SELECT table_name, event_id, data FROM sync_events WHERE installation_id = $1 AND seq > $2 ORDER BY seq',
        [installationId, localMax],
      );
      for (const row of r.rows) {
        cloudOnly.events++;
        cloudOnly.byTable[row.table_name] = (cloudOnly.byTable[row.table_name] ?? 0) + 1;
        const d = row.data ?? {};
        if (row.table_name === 'sales') {
          cloudOnly.sales.push({
            receiptNo: String(d['receipt_no']),
            totalPaisa: Number(d['total_paisa']),
            completedAt: String(d['completed_at']),
            eventId: row.event_id,
          });
          cloudOnly.salesTotalPaisa += Number(d['total_paisa'] ?? 0);
        }
        if (row.table_name === 'payments')
          cloudOnly.paymentsPaisa += Number(d['amount_paisa'] ?? 0);
        if (row.table_name === 'refunds') cloudOnly.refundsPaisa += Number(d['amount_paisa'] ?? 0);
        if (row.table_name === 'stock_movements') cloudOnly.stockMovements++;
      }
    }
    await client.query('COMMIT');
    const localOnly = {
      fromSeq: cloudHas + 1,
      events: local.filter((e) => e.seq > cloudHas).length,
    };
    const verdict: RecoveryReport['verdict'] = divergedAt
      ? 'histories_diverged'
      : cloudOnly.events > 0
        ? 'cloud_has_newer_records'
        : localOnly.events > 0
          ? 'cloud_missing_records'
          : 'same_history';
    const nextSteps =
      verdict === 'histories_diverged'
        ? [
            `The backup and the cloud recorded DIFFERENT events at change ${divergedAt!.seq}: two installations wrote under the same identity. Stop using both until support investigates. Nothing may be activated.`,
          ]
        : verdict === 'cloud_has_newer_records'
          ? [
              `The cloud holds ${cloudOnly.events} changes made after this backup, including ${cloudOnly.sales.length} sales (${(cloudOnly.salesTotalPaisa / 100).toFixed(2)} PKR, receipts listed). A desktop restored from this backup will refuse to pair (by design).`,
              'Option A (recommended): use a newer backup that contains these sales (check the extra copy and the USB drive).',
              'Option B: keep this backup and re-enter the listed sales as NEW sales from the paper receipts after support approval; they get new receipt numbers. The old cloud history is then kept read-only and a new cloud database is started for the installation.',
              'Never copy the listed records into the desktop database by hand.',
            ]
          : verdict === 'cloud_missing_records'
            ? [
                `The cloud lacks ${localOnly.events} changes that this backup holds. After restoring and pairing, the desktop sends them (or use Sync Center › Send lost changes again).`,
              ]
            : ['The backup and the cloud hold the same history up to this backup.'];
    return {
      verdict,
      activationAllowed: false,
      compared: { from: local.length ? localMin : 0, to: overlapTo, matched },
      divergedAt,
      cloudOnly,
      localOnly,
      nextSteps,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
