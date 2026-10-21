import { createHash } from 'node:crypto';
import { AUDIT_LOCAL_ONLY_ACTIONS } from '@pharmapro/contracts';
import { all, one } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';

const SUMS: Record<string, string> = {
  'sales.count': 'SELECT count(*) AS v FROM sales',
  'sales.total_paisa': 'SELECT coalesce(sum(total_paisa), 0) AS v FROM sales',
  'sale_items.line_total_paisa': 'SELECT coalesce(sum(line_total_paisa), 0) AS v FROM sale_items',
  'payments.amount_paisa': 'SELECT coalesce(sum(amount_paisa), 0) AS v FROM payments',
  'returns.count': 'SELECT count(*) AS v FROM returns',
  'returns.refund_paisa': 'SELECT coalesce(sum(refund_paisa), 0) AS v FROM returns',
  'refunds.amount_paisa': 'SELECT coalesce(sum(amount_paisa), 0) AS v FROM refunds',
  'stock_movements.count': 'SELECT count(*) AS v FROM stock_movements',
  'stock_movements.quantity_base':
    'SELECT coalesce(sum(quantity_base), 0) AS v FROM stock_movements',
  // The operational balances (maintained by the ledger trigger), compared with the cloud's own
  // computation from the movements it received.
  'stock.on_hand_base': 'SELECT coalesce(sum(quantity_base), 0) AS v FROM stock_balances',
  'quarantine.held_base': `SELECT coalesce((SELECT sum(quantity_base) FROM quarantine_lots), 0)
      - coalesce((SELECT sum(quantity_base) FROM quarantine_dispositions), 0) AS v`,
  'purchases.count': 'SELECT count(*) AS v FROM purchases',
  'purchases.total_cost_paisa': 'SELECT coalesce(sum(total_cost_paisa), 0) AS v FROM purchases',
  'products.count': 'SELECT count(*) AS v FROM products',
  'stock_batches.count': 'SELECT count(*) AS v FROM stock_batches',
  // Same filter as the sync spec: local-only security entries are not in the cloud.
  'audit_log.count': `SELECT count(*) AS v FROM audit_log WHERE action NOT IN (${AUDIT_LOCAL_ONLY_ACTIONS.map((a) => `'${a}'`).join(', ')})`,
};

/** Reconciliation metrics from this computer's SQLite (same definitions as the cloud). */
export function localSummary(db: LocalDatabase): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const [metric, sql] of Object.entries(SUMS)) out[metric] = one<{ v: number }>(db, sql)!.v;
  const lines = all<{ batch_id: string; quantity_base: number }>(
    db,
    'SELECT batch_id, quantity_base FROM stock_balances WHERE quantity_base <> 0',
  )
    .map((r) => `${r.batch_id}:${r.quantity_base}`)
    .sort()
    .join('\n');
  out['stock.batch_balances_digest'] = createHash('sha256').update(lines, 'utf8').digest('hex');
  return out;
}
