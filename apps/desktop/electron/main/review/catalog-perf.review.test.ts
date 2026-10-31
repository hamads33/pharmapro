/**
 * M1 release review: realistic catalog performance (opt-in: PERF=1, ~1–2 min).
 * File-backed database with production pragmas (WAL, synchronous=FULL), filled through the REAL
 * services: ~6,000 medicines, 3 selling units each, barcodes, ~15,000 batches from purchases and
 * opening stock, adjustments. Then times the queries cashiers and admins actually run.
 * Results are printed as a table and written to PERF_OUT (JSON) when set. Sign-in for a kept
 * database: owner / password-1.
 */
import { randomUUID } from 'node:crypto';
import { pinClockHighWater } from '../test/fixtures';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initLocalDatabase } from '../db/local-database';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { createBackend } from '../handlers';
import { dispatch } from '../ipc';
import { getDeviceStatus } from '../services/devices';
import { getSyncStatus } from '../services/sync';

const RUN = process.env['PERF'] === '1';
const PRODUCTS = Number(process.env['PERF_PRODUCTS'] ?? 6000);

const STEMS = [
  'Para',
  'Amoxi',
  'Cefi',
  'Azi',
  'Metro',
  'Ome',
  'Eso',
  'Panto',
  'Ibu',
  'Diclo',
  'Napro',
  'Cetri',
  'Lora',
  'Fexo',
  'Monte',
  'Salbu',
  'Gluco',
  'Metfo',
  'Amlo',
  'Losa',
  'Ator',
  'Rosu',
  'Clopi',
  'Aspi',
  'Levo',
  'Cipro',
  'Doxy',
  'Fluco',
  'Predni',
  'Dexa',
  'Vita',
  'Calci',
  'Ferro',
  'Zinco',
  'Lacto',
  'Dompe',
  'Ondan',
  'Rani',
  'Famo',
  'Insu',
];
const SUFFIX = [
  'mol',
  'cil',
  'fix',
  'max',
  'zol',
  'pra',
  'zole',
  'fen',
  'nac',
  'xen',
  'zin',
  'tin',
  'fast',
  'kast',
  'tol',
  'con',
  'pin',
  'tan',
  'stat',
  'gel',
  'cin',
  'cycline',
  'sone',
  'plex',
  'cal',
  'fer',
  'vit',
  'bac',
  'done',
  'tron',
];
const GENERICS = [
  'Paracetamol',
  'Amoxicillin',
  'Cefixime',
  'Azithromycin',
  'Metronidazole',
  'Omeprazole',
  'Esomeprazole',
  'Pantoprazole',
  'Ibuprofen',
  'Diclofenac sodium',
  'Naproxen',
  'Cetirizine',
  'Loratadine',
  'Fexofenadine',
  'Montelukast',
  'Salbutamol',
  'Glimepiride',
  'Metformin',
  'Amlodipine',
  'Losartan',
  'Atorvastatin',
  'Rosuvastatin',
  'Clopidogrel',
  'Aspirin',
  'Levofloxacin',
  'Ciprofloxacin',
  'Doxycycline',
  'Fluconazole',
  'Prednisolone',
  'Dexamethasone',
];
const FORMS: Array<{ form: string; plural: string; units: Array<[string, number]> }> = [
  {
    form: 'Tablet',
    plural: 'tablets',
    units: [
      ['Tablet', 1],
      ['Strip', 10],
      ['Box', 100],
    ],
  },
  {
    form: 'Capsule',
    plural: 'capsules',
    units: [
      ['Capsule', 1],
      ['Strip', 14],
      ['Box', 28],
    ],
  },
  { form: 'Syrup', plural: 'bottles', units: [['Bottle', 1]] },
  {
    form: 'Injection',
    plural: 'vials',
    units: [
      ['Vial', 1],
      ['Box', 10],
    ],
  },
  {
    form: 'Sachet',
    plural: 'sachets',
    units: [
      ['Sachet', 1],
      ['Box', 20],
    ],
  },
];
const STRENGTHS = [
  '5 mg',
  '10 mg',
  '20 mg',
  '40 mg',
  '250 mg',
  '500 mg',
  '625 mg',
  '1 g',
  '120 mg/5 ml',
];

function percentile(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

describe.skipIf(!RUN)('M1 review — realistic catalog performance', () => {
  it(`catalog of ${PRODUCTS} medicines stays fast`, async () => {
    // PERF_DB_DIR=<userData dir> keeps the generated database for the UI latency check (E2E).
    const keepDir = process.env['PERF_DB_DIR'];
    const dir = keepDir ? join(keepDir, 'data') : mkdtempSync(join(tmpdir(), 'pharmapro-perf-'));
    const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
    pinClockHighWater(handle.db!, '2026-10-21T05:00:00Z');
    const db = handle.db!;
    let clock = new Date('2026-10-21T05:00:00Z');
    const backend = createBackend({
      db,
      appInfo: () => ({
        appName: 'T',
        appVersion: '0',
        electronVersion: '0',
        platform: 'test',
        isPackaged: false,
        milestone: 'M6A',
      }),
      databaseStatus: () => handle.status(),
      deviceStatus: getDeviceStatus,
      syncStatus: getSyncStatus,
      now: () => clock,
      scrypt: { N: 1024, r: 8, p: 1 },
    });
    const call = async (method: string, input?: unknown) => {
      const r = await dispatch(
        method as never,
        input === undefined ? [] : [input],
        backend.handlers,
        { sessions: backend.sessions, now: () => clock },
      );
      if (!r.ok)
        throw new Error(
          `${method}: ${r.error.message} ${JSON.stringify(r.error.fieldErrors ?? {})}`,
        );
      return r.data as never as Record<string, unknown>;
    };
    const timings: Record<string, number[]> = {};
    const time = async (name: string, fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      const result = await fn();
      (timings[name] ??= []).push(performance.now() - t0);
      return result;
    };

    await call('setupFirstAdmin', {
      username: 'owner',
      displayName: 'Owner',
      password: 'password-1',
      confirmPassword: 'password-1',
    });
    const supplier = (await call('saveSupplier', {
      id: randomUUID(),
      name: 'Perf Distributor',
      contactPerson: '',
      phone: '',
      address: '',
      notes: '',
      isActive: true,
    })) as { id: string };

    // ---- Catalog through the real saveProduct path
    const products: Array<{
      id: string;
      name: string;
      generic: string;
      units: Array<{ id: string; factor: number }>;
      barcode: string;
    }> = [];
    let seq = 0;
    for (let i = 0; i < PRODUCTS; i += 1) {
      const f = FORMS[i % FORMS.length]!;
      const brand = `${STEMS[i % STEMS.length]}${SUFFIX[Math.floor(i / STEMS.length) % SUFFIX.length]}${i >= STEMS.length * SUFFIX.length ? ` ${Math.floor(i / (STEMS.length * SUFFIX.length)) + 1}` : ''}`;
      const strength = STRENGTHS[i % STRENGTHS.length]!;
      const generic = GENERICS[i % GENERICS.length]!;
      const units = f.units.map(([label, factor]) => ({
        id: randomUUID(),
        label,
        baseUnitsPerUnit: factor,
        pricePaisa: 150 * factor,
        isSellable: true,
      }));
      const barcode = `896${String(1_000_000_000 + i).padStart(10, '0')}`;
      seq += 1;
      await time('write: saveProduct', () =>
        call('saveProduct', {
          id: randomUUID(),
          brandName: brand,
          strength,
          dosageForm: f.form,
          genericName: generic,
          manufacturer: `Maker ${i % 60}`,
          sku: `SKU-${seq}`,
          baseUnitPlural: f.plural,
          units,
          defaultUnitId: units[Math.min(1, units.length - 1)]!.id,
          barcodes: [{ code: barcode, unitId: units[units.length - 1]!.id }],
          lowStockThresholdBase: 50,
          isActive: true,
        }).then((p) =>
          products.push({
            id: p['id'] as string,
            name: `${brand} ${strength}`,
            generic,
            units: units.map((u) => ({ id: u.id, factor: u.baseUnitsPerUnit })),
            barcode,
          }),
        ),
      );
    }

    // ---- Stock: opening stock for every product + 180 purchase invoices of 50 lines + adjustments
    const batchesOf = new Map<string, string[]>();
    for (const [i, p] of products.entries()) {
      const batchNo = `OP-${i}`;
      await time('write: recordOpeningStock', () =>
        call('recordOpeningStock', {
          requestId: randomUUID(),
          productId: p.id,
          unitId: p.units[0]!.id,
          quantity: 20 + (i % 200),
          batchNo,
          expiryDate: i % 23 === 0 ? '2026-09-30' : '2027-06-30',
          unitCostPaisa: null,
          sourceNote: 'perf',
          acknowledgeExpired: true,
        }),
      );
      batchesOf.set(p.id, [batchNo]);
    }
    for (let inv = 0; inv < 180; inv += 1) {
      const lines = Array.from({ length: 50 }, (_, k) => {
        const p = products[(inv * 50 + k * 7) % products.length]!;
        const batchNo = `PB-${inv}-${k}`;
        batchesOf.get(p.id)!.push(batchNo);
        return {
          productId: p.id,
          unitId: p.units[p.units.length - 1]!.id,
          quantity: 1 + (k % 5),
          batchNo,
          expiryDate: ['2026-12-31', '2027-03-31', '2027-11-30', '2028-05-31'][k % 4]!,
          unitCostPaisa: 1000 + k,
        };
      });
      await time('write: postPurchase (50 lines)', () =>
        call('postPurchase', {
          requestId: randomUUID(),
          supplierId: supplier.id,
          supplierInvoiceNo: `PERF-${inv}`,
          invoiceDate: '2026-10-20',
          notes: '',
          lines,
        }),
      );
    }
    const batchIds = db
      .prepare('SELECT id FROM stock_batches ORDER BY rowid LIMIT 3000')
      .all() as Array<{ id: string }>;
    for (const [i, b] of batchIds.entries()) {
      const unit = db
        .prepare(
          'SELECT u.id FROM stock_batches s JOIN product_units u ON u.product_id = s.product_id AND u.base_units_per_unit = 1 WHERE s.id = ?',
        )
        .get(b.id) as { id: string };
      await time('write: postAdjustment', () =>
        call('postAdjustment', {
          requestId: randomUUID(),
          batchId: b.id,
          direction: i % 3 ? 'decrease' : 'increase',
          unitId: unit.id,
          quantity: 1,
          reasonCode: 'count_correction',
          note: 'perf recount',
        }),
      );
    }

    // ---- Sales (M2A): 1,000 cash sales of 5 lines through the real completeSale path
    const saleIds: string[] = [];
    for (let n = 0; n < 1_000; n += 1) {
      const lines = Array.from({ length: 5 }, (_, k) => {
        const p = products[(n * 5 + k * 13 + 1) % products.length]!;
        return { productId: p.id, unitId: p.units[0]!.id, quantity: 1, unitPricePaisa: 150 };
      });
      const saleId = randomUUID();
      saleIds.push(saleId);
      await time('write: completeSale (5 lines)', () =>
        call('completeSale', {
          saleId,
          lines,
          payment: { method: 'cash', tenderedPaisa: 1_000 },
          expectedTotalPaisa: 750,
        }),
      );
    }
    for (let n = 0; n < 50; n += 1)
      await time('write: completeSale replay (idempotent)', () =>
        call('completeSale', {
          saleId: saleIds[n]!,
          lines: Array.from({ length: 5 }, (_, k) => {
            const p = products[(n * 5 + k * 13 + 1) % products.length]!;
            return { productId: p.id, unitId: p.units[0]!.id, quantity: 1, unitPricePaisa: 150 };
          }),
          payment: { method: 'cash', tenderedPaisa: 1_000 },
          expectedTotalPaisa: 750,
        }),
      );

    // ---- Read workload
    const sizes = Object.fromEntries(
      [
        'products',
        'product_units',
        'product_barcodes',
        'stock_batches',
        'stock_movements',
        'purchase_items',
        'audit_log',
        'sales',
        'outbox_events',
      ].map((t) => [t, (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n]),
    );
    const prefixes = [
      'pa',
      'par',
      'amo',
      'ome',
      'cet',
      'met',
      'insu',
      'para 500',
      'amoxicillin',
      'omeprazole 20',
      'syrup',
      'xyzzy',
    ];
    for (let r = 0; r < 25; r += 1) {
      for (const q of prefixes)
        await time('checkout: name search', () => call('checkoutLookup', { query: q }));
      for (let k = 0; k < 12; k += 1)
        await time('checkout: barcode scan', () =>
          call('checkoutLookup', { query: products[(r * 97 + k * 31) % products.length]!.barcode }),
        );
      await time('checkout: unknown barcode', () =>
        call('checkoutLookup', { query: '4006381333931' }),
      );
    }
    for (let r = 0; r < 10; r += 1) {
      await time('products: list page (500)', () => call('listProducts', { limit: 500 }));
      await time('products: search', () => call('listProducts', { query: 'amox', limit: 500 }));
      await time('products: open editor', () => call('getProduct', { id: products[r * 13]!.id }));
      await time('inventory: by product (all)', () => call('listProductStock', { limit: 500 }));
      await time('inventory: low stock', () =>
        call('listProductStock', { filter: 'low_stock', limit: 500 }),
      );
      await time('inventory: by batch (500)', () => call('listBatchStock', { limit: 500 }));
      await time('inventory: expiring', () =>
        call('listBatchStock', { filter: 'expiring', limit: 500 }),
      );
      await time('inventory: history (300)', () => call('listMovements', { limit: 300 }));
      await time('purchases: list', () => call('listPurchases', { limit: 200 }));
      await time('sales: history (200)', () => call('listSales', { limit: 200 }));
      await time('sales: open detail', () => call('getSale', { id: saleIds[saleIds.length - 1]! }));
      await time('audit: list (300)', () => call('listAuditLog', { limit: 300 }));
    }
    const integrity = (await time('diagnostics: ledger reconciliation', () =>
      call('checkStockIntegrity'),
    )) as { mismatches: unknown[]; checkedBatches: number };

    const summary = Object.entries(timings).map(([name, xs]) => ({
      operation: name,
      n: xs.length,
      p50_ms: Number(percentile(xs, 50).toFixed(1)),
      p95_ms: Number(percentile(xs, 95).toFixed(1)),
      max_ms: Number(Math.max(...xs).toFixed(1)),
    }));
    const report = {
      products: PRODUCTS,
      sizes,
      dbFileMB: Number((statSync(join(dir, 'pharmapro.sqlite')).size / 1048576).toFixed(1)),
      summary,
      integrity: {
        checkedBatches: integrity.checkedBatches,
        mismatches: integrity.mismatches.length,
      },
    };
    console.info(JSON.stringify({ sizes, dbFileMB: report.dbFileMB }));
    // eslint-disable-next-line no-console -- benchmark report for the reviewer
    console.table(summary);
    if (process.env['PERF_OUT'])
      writeFileSync(process.env['PERF_OUT'], JSON.stringify(report, null, 2));
    handle.close();
    if (!keepDir) rmSync(dir, { recursive: true, force: true });

    expect(integrity.mismatches).toEqual([]);
    const p95 = (name: string) => summary.find((s) => s.operation === name)!.p95_ms;
    // Budgets: scanning must feel instant; management screens must stay responsive.
    expect(p95('checkout: barcode scan')).toBeLessThan(25);
    expect(p95('checkout: name search')).toBeLessThan(100);
    // A cash sale must complete well within a cashier's patience (one transaction, fsync'd).
    expect(p95('write: completeSale (5 lines)')).toBeLessThan(150);
    for (const s of summary.filter(
      (x) =>
        !x.operation.startsWith('write') &&
        !x.operation.startsWith('checkout') &&
        !x.operation.startsWith('diagnostics'),
    )) {
      expect(s.p95_ms, s.operation).toBeLessThan(500);
    }
    clock = new Date(clock);
  }, 900_000);
});
