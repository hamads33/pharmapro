import type pg from 'pg';
import { RECONCILIATION_METRICS } from '@pharmapro/contracts';
import type { CloudSyncFreshness, ReconcileResponse } from '@pharmapro/contracts';
import { sha256Hex } from './crypto';
import type { DeviceRow } from './service';
import { SyncError } from './service';

/** Format shared with the desktop: sha256 of "batch:qty" lines (non-zero, sorted by batch id). */
export function balancesDigest(rows: Array<{ batch_id: string; quantity_base: number }>): string {
  return sha256Hex(
    rows
      .filter((r) => r.quantity_base !== 0)
      .map((r) => `${r.batch_id}:${r.quantity_base}`)
      .sort()
      .join('\n'),
  );
}

const SUMS: Record<string, string> = {
  'sales.count': 'SELECT count(*)::bigint AS v FROM store_sales',
  'sales.total_paisa': 'SELECT coalesce(sum(total_paisa), 0)::bigint AS v FROM store_sales',
  'sale_items.line_total_paisa':
    'SELECT coalesce(sum(line_total_paisa), 0)::bigint AS v FROM store_sale_items',
  'payments.amount_paisa': 'SELECT coalesce(sum(amount_paisa), 0)::bigint AS v FROM store_payments',
  'returns.count': 'SELECT count(*)::bigint AS v FROM store_returns',
  'returns.refund_paisa': 'SELECT coalesce(sum(refund_paisa), 0)::bigint AS v FROM store_returns',
  'refunds.amount_paisa': 'SELECT coalesce(sum(amount_paisa), 0)::bigint AS v FROM store_refunds',
  'stock_movements.count': 'SELECT count(*)::bigint AS v FROM store_stock_movements',
  'stock_movements.quantity_base':
    'SELECT coalesce(sum(quantity_base), 0)::bigint AS v FROM store_stock_movements',
  'stock.on_hand_base':
    'SELECT coalesce(sum(quantity_base), 0)::bigint AS v FROM store_batch_balances',
  'quarantine.held_base': `SELECT (coalesce((SELECT sum(quantity_base) FROM store_quarantine_lots), 0)
      - coalesce((SELECT sum(quantity_base) FROM store_quarantine_dispositions), 0))::bigint AS v`,
  'purchases.count': 'SELECT count(*)::bigint AS v FROM store_purchases',
  'purchases.total_cost_paisa':
    'SELECT coalesce(sum(total_cost_paisa), 0)::bigint AS v FROM store_purchases',
  'products.count': 'SELECT count(*)::bigint AS v FROM store_products',
  'stock_batches.count': 'SELECT count(*)::bigint AS v FROM store_stock_batches',
  'audit_log.count': 'SELECT count(*)::bigint AS v FROM store_audit_log',
};

/** The same metrics the desktop computes from SQLite, computed independently from the cloud. */
export async function cloudSummary(
  db: pg.Pool | pg.PoolClient,
): Promise<Record<string, number | string>> {
  const out: Record<string, number | string> = {};
  for (const [metric, sql] of Object.entries(SUMS))
    out[metric] = (await db.query<{ v: number }>(sql)).rows[0]!.v;
  const balances = await db.query<{ batch_id: string; quantity_base: number }>(
    'SELECT batch_id, quantity_base FROM store_batch_balances',
  );
  out['stock.batch_balances_digest'] = balancesDigest(balances.rows);
  return out;
}

/** Accounting identities that must hold inside the cloud data alone. */
export async function cloudProblems(
  db: pg.Pool | pg.PoolClient,
  installationId: string,
): Promise<string[]> {
  const problems: string[] = [];
  const list = async (
    sql: string,
    fmt: (r: Record<string, unknown>) => string,
    params: unknown[] = [],
  ) => {
    for (const r of (await db.query(sql, params)).rows) problems.push(fmt(r));
  };
  await list(
    `SELECT s.receipt_no FROM store_sales s
       LEFT JOIN (SELECT sale_id, sum(amount_paisa) AS paid FROM store_payments GROUP BY sale_id) p ON p.sale_id = s.id
      WHERE s.total_paisa <> coalesce(p.paid, 0)
      LIMIT 20`,
    (r) => `Sale ${String(r['receipt_no'])}: payments do not equal the total`,
  );
  await list(
    `SELECT s.receipt_no FROM store_sales s
       LEFT JOIN (SELECT sale_id, sum(line_total_paisa) AS total, count(*) AS n FROM store_sale_items GROUP BY sale_id) i
         ON i.sale_id = s.id
      WHERE s.subtotal_paisa <> coalesce(i.total, 0) OR s.line_count <> coalesce(i.n, 0)
      LIMIT 20`,
    (r) => `Sale ${String(r['receipt_no'])}: lines do not add up to the sale`,
  );
  await list(
    `SELECT r.return_no FROM store_returns r
      WHERE r.refund_paisa <> coalesce((SELECT sum(i.refund_paisa) FROM store_return_items i WHERE i.return_id = r.id), 0)
         OR (r.kind = 'refund') <> EXISTS (SELECT 1 FROM store_refunds f WHERE f.return_id = r.id)
         OR (r.kind = 'refund' AND r.refund_paisa <> (SELECT amount_paisa FROM store_refunds f WHERE f.return_id = r.id))
      LIMIT 20`,
    (r) => `Return ${String(r['return_no'])}: refund does not match its lines or payment record`,
  );
  await list(
    `SELECT b.batch_id, b.quantity_base, coalesce(m.total, 0) AS ledger
       FROM store_batch_balances b
       LEFT JOIN (SELECT batch_id, sum(quantity_base) AS total FROM store_stock_movements GROUP BY batch_id) m
         ON m.batch_id = b.batch_id
      WHERE b.quantity_base <> coalesce(m.total, 0) OR b.quantity_base < 0
      LIMIT 20`,
    (r) =>
      `Batch ${String(r['batch_id'])}: balance ${String(r['quantity_base'])} vs movements ${String(r['ledger'])}`,
  );
  await list(
    `SELECT l.id FROM store_quarantine_lots l
       JOIN (SELECT lot_id, sum(quantity_base) AS decided FROM store_quarantine_dispositions GROUP BY lot_id) d
         ON d.lot_id = l.id
      WHERE d.decided > l.quantity_base
      LIMIT 20`,
    (r) => `Returned-stock lot ${String(r['id'])}: more decided than held`,
  );
  await list(
    `SELECT i.installation_id, i.accepted_through_seq, (SELECT count(*) FROM sync_events e WHERE e.installation_id = i.installation_id) AS n
       FROM sync_installation i WHERE i.installation_id = $1
        AND i.accepted_through_seq <> (SELECT count(*) FROM sync_events e WHERE e.installation_id = i.installation_id)`,
    (r) =>
      `Event log has ${String(r['n'])} events but ${String(r['accepted_through_seq'])} were acknowledged`,
    [installationId],
  );
  await list(
    'SELECT seq, problem FROM sync_integrity_issues ORDER BY id LIMIT 20',
    (r) => `Event ${String(r['seq'])}: ${String(r['problem'])}`,
  );
  return problems;
}

export async function reconcile(
  pool: pg.Pool,
  device: DeviceRow,
  throughSeq: number,
  local: Record<string, number | string>,
): Promise<ReconcileResponse> {
  const client = await pool.connect();
  try {
    // One snapshot of the cloud data: concurrent ingestion cannot skew the comparison.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const inst = await client.query<{ accepted_through_seq: number }>(
      'SELECT accepted_through_seq FROM sync_installation WHERE installation_id = $1',
      [device.installation_id],
    );
    const accepted = inst.rows[0]?.accepted_through_seq ?? 0;
    if (accepted !== throughSeq)
      throw new SyncError(
        'sequence_gap',
        409,
        `The cloud holds events up to ${accepted}; the desktop compared up to ${throughSeq}. Sync first, then compare.`,
        { expectedSeq: accepted + 1 },
      );
    const cloud = await cloudSummary(client);
    const problems = await cloudProblems(client, device.installation_id);
    await client.query('COMMIT');
    const differences = RECONCILIATION_METRICS.filter((m) => local[m] !== cloud[m]).map(
      (metric) => ({
        metric,
        local: local[metric] ?? null,
        cloud: cloud[metric] ?? null,
      }),
    );
    const matched = differences.length === 0 && problems.length === 0;
    const row = await pool.query<{ checked_at: Date }>(
      `INSERT INTO sync_reconciliations (device_id, through_seq, matched, differences, cloud_problems)
       VALUES ($1, $2, $3, $4, $5) RETURNING checked_at`,
      [device.id, throughSeq, matched, JSON.stringify(differences), JSON.stringify(problems)],
    );
    return {
      matched,
      throughSeq,
      differences,
      cloudProblems: problems,
      checkedAt: row.rows[0]!.checked_at.toISOString(),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Minutes without a batch after which cloud data is reported as possibly out of date. */
export const STALE_AFTER_MINUTES = 30;

/** Freshness only (no business data), for the read-only dashboard and /health. */
export async function freshness(pool: pg.Pool): Promise<CloudSyncFreshness> {
  const inst = await pool.query<{
    installation_id: string;
    accepted_through_seq: number;
    snapshot_through_seq: number;
    last_batch_at: Date | null;
  }>(
    'SELECT installation_id, accepted_through_seq, snapshot_through_seq, last_batch_at FROM sync_installation',
  );
  const i = inst.rows[0];
  if (!i)
    return {
      status: 'not_enrolled',
      lastBatchAt: null,
      acceptedThroughSeq: 0,
      initialSyncComplete: false,
      lastReconciliation: null,
      detail: 'No checkout computer has been paired. No business data is in the cloud.',
    };
  const active = await pool.query("SELECT 1 FROM sync_devices WHERE status = 'active'");
  const rec = await pool.query<{ checked_at: Date; matched: boolean; through_seq: number }>(
    'SELECT checked_at, matched, through_seq FROM sync_reconciliations ORDER BY id DESC LIMIT 1',
  );
  const issues = await pool.query('SELECT 1 FROM sync_integrity_issues LIMIT 1');
  const last = rec.rows[0];
  const initialSyncComplete =
    i.accepted_through_seq >= i.snapshot_through_seq && i.snapshot_through_seq > 0;
  const lastBatchAt = i.last_batch_at?.toISOString() ?? null;
  const base = {
    lastBatchAt,
    acceptedThroughSeq: i.accepted_through_seq,
    initialSyncComplete,
    lastReconciliation: last
      ? {
          checkedAt: last.checked_at.toISOString(),
          matched: last.matched,
          throughSeq: last.through_seq,
        }
      : null,
  };
  if (issues.rowCount || (last && !last.matched))
    return {
      ...base,
      status: 'inconsistent',
      detail: 'Cloud data failed a consistency check. Do not rely on it until investigated.',
    };
  if (!active.rowCount)
    return {
      ...base,
      status: 'revoked',
      detail: 'The checkout computer was disconnected. Cloud data stops at the last batch.',
    };
  if (!initialSyncComplete)
    return {
      ...base,
      status: 'stale',
      detail: 'Initial upload of existing records is still in progress. Totals are incomplete.',
    };
  const ageMin = i.last_batch_at ? (Date.now() - i.last_batch_at.getTime()) / 60_000 : Infinity;
  if (ageMin > STALE_AFTER_MINUTES)
    return {
      ...base,
      status: 'stale',
      detail: `No data received for ${Math.round(ageMin)} minutes. The checkout computer may be offline or closed; newer sales may exist.`,
    };
  return { ...base, status: 'receiving', detail: 'Receiving data from the checkout computer.' };
}
