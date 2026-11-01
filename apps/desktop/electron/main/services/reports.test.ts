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
