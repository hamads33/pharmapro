import { describe, expect, it } from 'vitest';
import { allocateFefo, eligibleBatches } from './fefo';

const today = '2026-10-21';
const batches = [
  { batchId: 'late', batchNo: 'L1', expiryDate: '2028-01-31', quantityBase: 100 },
  { batchId: 'expired', batchNo: 'X1', expiryDate: '2026-09-30', quantityBase: 500 },
  { batchId: 'early', batchNo: 'E1', expiryDate: '2027-03-31', quantityBase: 30 },
  { batchId: 'empty', batchNo: 'Z1', expiryDate: '2026-12-31', quantityBase: 0 },
];

describe('FEFO allocation (scenario A-06)', () => {
  it('takes the earliest eligible expiry first and never an expired batch', () => {
    const r = allocateFefo(batches, 50, today);
    expect(r).toEqual({
      ok: true,
      allocations: [
        { batchId: 'early', batchNo: 'E1', expiryDate: '2027-03-31', quantityBase: 30 },
        { batchId: 'late', batchNo: 'L1', expiryDate: '2028-01-31', quantityBase: 20 },
      ],
    });
  });

  it('reports insufficient eligible stock without counting expired stock', () => {
    const r = allocateFefo(batches, 131, today);
    expect(r).toMatchObject({ ok: false, reason: 'insufficient_stock', availableBase: 130 });
  });

  it('a batch expiring today is still eligible', () => {
    expect(
      eligibleBatches([{ batchId: 'a', batchNo: 'A', expiryDate: today, quantityBase: 1 }], today),
    ).toHaveLength(1);
  });

  it('rejects non-integer requests', () => {
    expect(() => allocateFefo(batches, 1.5, today)).toThrow(RangeError);
  });
});
