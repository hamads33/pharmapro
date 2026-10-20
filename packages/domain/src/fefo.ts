import { isExpired } from './expiry';
import type { IsoDate } from './expiry';

/**
 * First-Expiry-First-Out allocation (PRD §3.3 MVP rule, scenario A-06). Pure: the caller
 * supplies batch balances. Expired and empty batches are never allocated.
 */
export interface BatchStock {
  batchId: string;
  batchNo: string;
  expiryDate: IsoDate;
  quantityBase: number;
}

export interface BatchAllocation {
  batchId: string;
  batchNo: string;
  expiryDate: IsoDate;
  quantityBase: number;
}

export type FefoResult =
  | { ok: true; allocations: BatchAllocation[] }
  | {
      ok: false;
      reason: 'insufficient_stock';
      availableBase: number;
      allocations: BatchAllocation[];
    };

export function eligibleBatches(batches: readonly BatchStock[], today: IsoDate): BatchStock[] {
  return batches
    .filter((b) => b.quantityBase > 0 && !isExpired(b.expiryDate, today))
    .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.batchNo.localeCompare(b.batchNo));
}

export function allocateFefo(
  batches: readonly BatchStock[],
  requiredBase: number,
  today: IsoDate,
): FefoResult {
  if (!Number.isSafeInteger(requiredBase) || requiredBase < 1) {
    throw new RangeError(`Required quantity must be a positive integer, got ${requiredBase}`);
  }
  const allocations: BatchAllocation[] = [];
  let remaining = requiredBase;
  let available = 0;
  for (const batch of eligibleBatches(batches, today)) {
    available += batch.quantityBase;
    if (remaining === 0) continue;
    const take = Math.min(remaining, batch.quantityBase);
    allocations.push({
      batchId: batch.batchId,
      batchNo: batch.batchNo,
      expiryDate: batch.expiryDate,
      quantityBase: take,
    });
    remaining -= take;
  }
  return remaining === 0
    ? { ok: true, allocations }
    : { ok: false, reason: 'insufficient_stock', availableBase: available, allocations };
}
