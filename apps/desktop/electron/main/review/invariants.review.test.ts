/** M1 release review: targeted probes not covered by the M1 feature tests. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';

describe('M1 review — hostile input and attribution', () => {
  it('search strings cannot inject SQL or wildcards', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    await t.ok('saveProduct', productInput());
    for (const q of [
      "'; DROP TABLE products; --",
      '" OR 1=1 --',
      '%',
      '_',
      '\\',
      'para%',
      "Paramol' OR '1'='1",
    ]) {
      const r = await t.ok('checkoutLookup', { query: q });
      expect(['no_results', 'barcode_unknown']).toContain(r.kind);
      expect((await t.ok('listProducts', { query: q })).items).toHaveLength(0);
    }
    expect(t.db.prepare('SELECT count(*) AS n FROM products').get()).toEqual({ n: 1 });
  });

  it('every write is attributed to the signed-in administrator', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const admin = (await t.ok('getAuthState')).session!;
    const p = productInput();
    await t.ok('saveProduct', p);
    const s = await createSupplier(t);
    await t.ok('postPurchase', {
      requestId: randomUUID(),
      supplierId: s.id,
      supplierInvoiceNo: 'A-1',
      invoiceDate: '2026-10-20',
      notes: '',
      lines: [
        {
          productId: p.id,
          unitId: p.unitIds.strip,
          quantity: 1,
          batchNo: 'B',
          expiryDate: '2027-12-31',
          unitCostPaisa: 100,
        },
      ],
    });
    const rows = t.db
      .prepare(
        `SELECT 'product' AS t, created_by AS u FROM products UNION ALL SELECT 'supplier', created_by FROM suppliers
         UNION ALL SELECT 'purchase', posted_by FROM purchases UNION ALL SELECT 'movement', user_id FROM stock_movements
         UNION ALL SELECT 'barcode', created_by FROM product_barcodes UNION ALL SELECT 'price', changed_by FROM product_price_history
         UNION ALL SELECT 'audit', user_id FROM audit_log WHERE action NOT LIKE 'auth.%' AND action <> 'user.setup_first_admin'`,
      )
      .all() as Array<{ t: string; u: string }>;
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) expect(r.u, r.t).toBe(admin.id);
  });

  it('amounts beyond safe integer range are refused as validation errors, not crashes', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const p = productInput();
    await t.ok('saveProduct', p);
    const s = await createSupplier(t);
    const r = await t.call('postPurchase', {
      requestId: randomUUID(),
      supplierId: s.id,
      supplierInvoiceNo: 'BIG-1',
      invoiceDate: '2026-10-20',
      notes: '',
      lines: [
        {
          productId: p.id,
          unitId: p.unitIds.box,
          quantity: 1_000_000,
          batchNo: 'B',
          expiryDate: '2027-12-31',
          unitCostPaisa: 10_000_000_000,
        },
      ],
    });
    expect(r).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        fieldErrors: { 'lines.0.unitCostPaisa': expect.stringMatching(/too large/) },
      },
    });
    expect(t.db.prepare('SELECT count(*) AS n FROM purchases').get()).toEqual({ n: 0 });
  });
});
