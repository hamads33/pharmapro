import { daysUntil } from '@pharmapro/domain';
import type { IsoDate } from '@pharmapro/domain';
import { all } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

/** Provisional thresholds (Q-08): near expiry = within 90 days. */
export const NEAR_EXPIRY_DAYS = 90;

export interface StockSummary {
  onHand: number;
  eligible: number;
  expired: number;
  nearestEligibleExpiry: IsoDate | null;
  batchCount: number;
}

export const EMPTY_STOCK: StockSummary = {
  onHand: 0,
  eligible: 0,
  expired: 0,
  nearestEligibleExpiry: null,
  batchCount: 0,
};

/** Per-product stock from the balance projection. "Eligible" = not expired as of `today`. */
export function stockSummaries(
  db: LocalDatabase,
  productIds: string[],
  today: IsoDate,
): Map<string, StockSummary> {
  const map = new Map<string, StockSummary>();
  if (productIds.length === 0) return map;
  const rows = all<{
    product_id: string;
    on_hand: number;
    eligible: number;
    expired: number;
    nearest: string | null;
    batch_count: number;
  }>(
    db,
    `SELECT b.product_id,
            COALESCE(SUM(s.quantity_base), 0) AS on_hand,
            COALESCE(SUM(CASE WHEN b.expiry_date >= ?1 THEN s.quantity_base ELSE 0 END), 0) AS eligible,
            COALESCE(SUM(CASE WHEN b.expiry_date < ?1 THEN s.quantity_base ELSE 0 END), 0) AS expired,
            MIN(CASE WHEN b.expiry_date >= ?1 AND s.quantity_base > 0 THEN b.expiry_date END) AS nearest,
            SUM(CASE WHEN s.quantity_base > 0 THEN 1 ELSE 0 END) AS batch_count
       FROM stock_batches b JOIN stock_balances s ON s.batch_id = b.id
      WHERE b.product_id IN (SELECT value FROM json_each(?2))
      GROUP BY b.product_id`,
    today,
    JSON.stringify(productIds),
  );
  for (const r of rows) {
    map.set(r.product_id, {
      onHand: r.on_hand,
      eligible: r.eligible,
      expired: r.expired,
      nearestEligibleExpiry: r.nearest,
      batchCount: r.batch_count,
    });
  }
  return map;
}

export function availabilityOf(
  stock: StockSummary,
  lowStockThresholdBase: number | null,
  today: IsoDate,
): 'in_stock' | 'low_stock' | 'near_expiry' | 'out_of_stock' | 'expired_only' {
  if (stock.eligible <= 0) return stock.expired > 0 ? 'expired_only' : 'out_of_stock';
  if (
    stock.nearestEligibleExpiry &&
    daysUntil(stock.nearestEligibleExpiry, today) <= NEAR_EXPIRY_DAYS
  )
    return 'near_expiry';
  if (lowStockThresholdBase !== null && stock.eligible <= lowStockThresholdBase) return 'low_stock';
  return 'in_stock';
}
