import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';

describe('reorder list', () => {
  it('lists out-of-stock and below-level medicines with last supplier and estimated cost', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z');
    await signInAdmin(t);
    const low = productInput({ brandName: 'Lowmol', lowStockThresholdBase: 50 });
    const empty = productInput({ brandName: 'Emptymol', lowStockThresholdBase: 20, barcodes: [] });
    const fine = productInput({ brandName: 'Finemol', lowStockThresholdBase: 10, barcodes: [] });
    const untracked = productInput({
      brandName: 'Quietmol',
      lowStockThresholdBase: null,
      barcodes: [],
    });
    for (const p of [low, empty, fine, untracked]) await t.ok('saveProduct', p);
    const supplier = await createSupplier(t, 'Muller & Phipps');
    const line = (p: typeof low, quantity: number, batchNo: string) => ({
      productId: p.id,
      unitId: p.unitIds.strip,
      quantity,
      batchNo,
      expiryDate: '2027-12-31',
      unitCostPaisa: 2_000, // Rs 20 per strip of 10 = 200 paisa per tablet
    });
    await t.ok('postPurchase', {
      requestId: randomUUID(),
      supplierId: supplier.id,
      supplierInvoiceNo: 'INV-1',
      invoiceDate: '2026-10-20',
      notes: '',
      lines: [line(low, 3, 'L-1'), line(fine, 10, 'F-1')],
    });

    const list = await t.ok('getReorderList');
    const names = list.items.map((i) => i.name);
    expect(names.some((n) => n.startsWith('Lowmol'))).toBe(true);
    // Has a reorder level and nothing on hand: order it.
    expect(list.items.find((i) => i.name.startsWith('Emptymol'))?.reason).toBe('out_of_stock');
    expect(names.some((n) => n.startsWith('Finemol'))).toBe(false);
    expect(names.some((n) => n.startsWith('Quietmol'))).toBe(false);
    const l = list.items.find((i) => i.name.startsWith('Lowmol'))!;
    expect(l).toMatchObject({
      onHandBase: 30,
      reason: 'below_threshold',
      lastSupplier: 'Muller & Phipps',
      lastCostPerBasePaisa: 200,
      suggestedBase: 70, // twice the reorder level (100) minus 30 on hand
      estimatedCostPaisa: 14_000,
    });
    expect(list.estimatedTotalPaisa).toBeGreaterThanOrEqual(14_000);
  });
});

describe('custom report ranges', () => {
  it('a single day, a range, and refusals for an inverted or too-long range', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z'); // business date 2026-10-21
    await signInAdmin(t);
    const day = await t.ok('getReportsOverview', {
      period: 'custom',
      from: '2026-10-15',
      to: '2026-10-15',
    });
    expect(day).toMatchObject({ period: 'custom', from: '2026-10-15', to: '2026-10-15' });
    expect(day.series.map((s) => s.date)).toEqual(['2026-10-15']);

    const range = await t.ok('getReportsOverview', {
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-10',
    });
    expect(range.series).toHaveLength(10);
    expect(range.series[0]!.date).toBe('2026-10-01');

    // Longer than about two months: one bar per month.
    const long = await t.ok('getReportsOverview', {
      period: 'custom',
      from: '2026-01-15',
      to: '2026-10-21',
    });
    expect(long.series.map((s) => s.label)).toEqual([
      'Jan 26',
      'Feb 26',
      'Mar 26',
      'Apr 26',
      'May 26',
      'Jun 26',
      'Jul 26',
      'Aug 26',
      'Sep 26',
      'Oct 26',
    ]);

    // The end is never later than today.
    const future = await t.ok('getReportsOverview', {
      period: 'custom',
      from: '2026-10-20',
      to: '2026-12-31',
    });
    expect(future.to).toBe('2026-10-21');

    for (const bad of [
      { period: 'custom' as const, from: '2026-10-10', to: '2026-10-01' },
      { period: 'custom' as const, from: '2024-01-01', to: '2026-10-21' },
      { period: 'custom' as const, from: null, to: '2026-10-21' },
    ]) {
      const r = await t.call('getReportsOverview', bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('VALIDATION');
    }
  });

  it('sales history filters by a business-date range', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z');
    await signInAdmin(t);
    const r = await t.ok('listSales', { dateFrom: '2026-10-01', dateTo: '2026-10-21' });
    expect(r.total).toBe(0);
  });
});
