/**
 * Returns (M2B-2). Pure helpers: which originally sold batch allocation each returned unit is
 * attributed to. Deterministic so the same request always produces the same provenance.
 *
 * Rule: a return is attributed to the sale's own allocations in the order they were sold
 * (earliest expiry first, then batch number, then allocation id), skipping what earlier returns
 * already took. The physical pack's batch is checked again at inspection before any release.
 */
export interface SoldAllocation {
  id: string;
  batchId: string;
  batchNo: string;
  expiryDate: string;
  soldBase: number;
  /** Already attributed to earlier returns. */
  returnedBase: number;
}

export interface ReturnAllocationPart {
  allocationId: string;
  batchId: string;
  batchNo: string;
  expiryDate: string;
  quantityBase: number;
}

export type ReturnAllocationResult =
  { ok: true; parts: ReturnAllocationPart[] } | { ok: false; availableBase: number };

export function allocateReturn(
  allocations: readonly SoldAllocation[],
  requiredBase: number,
): ReturnAllocationResult {
  if (!Number.isSafeInteger(requiredBase) || requiredBase < 1)
    throw new RangeError(`Return quantity must be a positive integer, got ${requiredBase}`);
  const ordered = [...allocations].sort(
    (a, b) =>
      a.expiryDate.localeCompare(b.expiryDate) ||
      a.batchNo.localeCompare(b.batchNo) ||
      a.id.localeCompare(b.id),
  );
  const available = ordered.reduce((s, a) => s + Math.max(0, a.soldBase - a.returnedBase), 0);
  if (available < requiredBase) return { ok: false, availableBase: available };
  const parts: ReturnAllocationPart[] = [];
  let remaining = requiredBase;
  for (const a of ordered) {
    if (remaining === 0) break;
    const free = a.soldBase - a.returnedBase;
    if (free <= 0) continue;
    const take = Math.min(free, remaining);
    parts.push({
      allocationId: a.id,
      batchId: a.batchId,
      batchNo: a.batchNo,
      expiryDate: a.expiryDate,
      quantityBase: take,
    });
    remaining -= take;
  }
  return { ok: true, parts };
}
