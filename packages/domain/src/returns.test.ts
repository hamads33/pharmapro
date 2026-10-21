import { describe, expect, it } from 'vitest';
import { allocateReturn } from './returns';

const allocs = [
  {
    id: 'a2',
    batchId: 'B',
    batchNo: 'B-2',
    expiryDate: '2027-06-30',
    soldBase: 10,
    returnedBase: 0,
  },
  {
    id: 'a1',
    batchId: 'A',
    batchNo: 'A-1',
    expiryDate: '2027-01-31',
    soldBase: 15,
    returnedBase: 0,
  },
];

describe('return attribution to sold batches (deterministic)', () => {
  it('follows the sale order (earliest expiry first) regardless of input order', () => {
    expect(allocateReturn(allocs, 20)).toEqual({
      ok: true,
      parts: [
        {
          allocationId: 'a1',
          batchId: 'A',
          batchNo: 'A-1',
          expiryDate: '2027-01-31',
          quantityBase: 15,
        },
        {
          allocationId: 'a2',
          batchId: 'B',
          batchNo: 'B-2',
          expiryDate: '2027-06-30',
          quantityBase: 5,
        },
      ],
    });
    expect(allocateReturn([...allocs].reverse(), 20)).toEqual(allocateReturn(allocs, 20));
  });

  it('skips what earlier returns took and refuses more than remains', () => {
    const after = allocs.map((a) => (a.id === 'a1' ? { ...a, returnedBase: 12 } : a));
    expect(allocateReturn(after, 5)).toMatchObject({
      ok: true,
      parts: [
        { allocationId: 'a1', quantityBase: 3 },
        { allocationId: 'a2', quantityBase: 2 },
      ],
    });
    expect(allocateReturn(after, 14)).toEqual({ ok: false, availableBase: 13 });
    expect(() => allocateReturn(allocs, 0)).toThrow(RangeError);
    expect(() => allocateReturn(allocs, 1.5)).toThrow(RangeError);
  });
});
