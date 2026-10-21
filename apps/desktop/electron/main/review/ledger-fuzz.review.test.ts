/**
 * M1 release review: randomized, seeded ledger test. Drives the REAL IPC dispatcher + services
 * with a long mix of valid and invalid stock operations (and, since M2A, cash sales) and checks, after every step, that the
 * database agrees with an independent in-test model. Any drift is a reconciliation error.
 */
import { randomUUID } from 'node:crypto';
import { allocateFefo, isExpired } from '@pharmapro/domain';
import { describe, expect, it } from 'vitest';
import { makeBackend, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Ladder {
  label: string;
  factor: number;
}
const LADDERS: Array<{ name: string; plural: string; units: Ladder[] }> = [
  {
    name: 'Tabla',
    plural: 'tablets',
    units: [
      { label: 'Tablet', factor: 1 },
      { label: 'Strip', factor: 10 },
      { label: 'Box', factor: 100 },
    ],
  },
  {
    name: 'Capso',
    plural: 'capsules',
    units: [
      { label: 'Capsule', factor: 1 },
      { label: 'Strip', factor: 14 },
      { label: 'Box', factor: 28 },
    ],
  },
  { name: 'Syrupa', plural: 'bottles', units: [{ label: 'Bottle', factor: 1 }] },
  {
    name: 'Sacha',
    plural: 'sachets',
    units: [
      { label: 'Sachet', factor: 1 },
      { label: 'Box', factor: 20 },
    ],
  },
  {
    name: 'Injecta',
    plural: 'vials',
    units: [
      { label: 'Vial', factor: 1 },
      { label: 'Tray', factor: 5 },
      { label: 'Carton', factor: 50 },
    ],
  },
  {
    name: 'Odd',
    plural: 'tablets',
    units: [
      { label: 'Tablet', factor: 1 },
      { label: 'Strip', factor: 7 },
      { label: 'Pack', factor: 21 },
    ],
  },
];

const EXPIRIES = [
  '2026-10-25',
  '2026-11-30',
  '2027-01-31',
  '2027-06-30',
  '2028-12-31',
  '2026-09-30',
];

type Method = 'postPurchase' | 'recordOpeningStock' | 'postAdjustment' | 'completeSale';
type Model = Map<string, { productId: string; batchNo: string; expiry: string; qty: number }>;

async function setup(t: TestBackend) {
  await signInAdmin(t);
  const supplier = await t.ok('saveSupplier', {
    id: randomUUID(),
    name: 'Fuzz Supplier',
    contactPerson: '',
    phone: '',
    address: '',
    notes: '',
    isActive: true,
  });
  const products = [];
  for (const l of LADDERS) {
    const units = l.units.map((u) => ({
      id: randomUUID(),
      label: u.label,
      baseUnitsPerUnit: u.factor,
      pricePaisa: 100 * u.factor,
      isSellable: true,
    }));
    const p = await t.ok('saveProduct', {
      id: randomUUID(),
      brandName: l.name,
      strength: '1 mg',
      dosageForm: 'Form',
      genericName: '',
      manufacturer: '',
      sku: '',
      baseUnitPlural: l.plural,
      units,
      defaultUnitId: units[0]!.id,
      barcodes: [],
      lowStockThresholdBase: 30,
      isActive: true,
    });
    products.push(p);
  }
  return { supplierId: supplier.id, products };
}

const counts = (t: TestBackend) =>
  Object.fromEntries(
    [
      'purchases',
      'purchase_items',
      'opening_stock_entries',
      'stock_adjustments',
      'stock_movements',
      'stock_batches',
      'audit_log',
      'sales',
      'sale_allocations',
      'payments',
      'outbox_events',
    ].map((tb) => [tb, (t.db.prepare(`SELECT count(*) AS n FROM ${tb}`).get() as { n: number }).n]),
  );

function assertDbMatchesModel(t: TestBackend, model: Model) {
  const rows = t.db
    .prepare(
      'SELECT b.product_id, b.batch_no, b.expiry_date, COALESCE(s.quantity_base, 0) AS q FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id',
    )
    .all() as Array<{ product_id: string; batch_no: string; expiry_date: string; q: number }>;
  const db = new Map(rows.map((r) => [`${r.product_id}|${r.batch_no.toLowerCase()}`, r]));
  expect(db.size).toBe(model.size);
  for (const [key, m] of model) {
    const r = db.get(key);
    expect(r, key).toBeDefined();
    expect(r!.q, key).toBe(m.qty);
    expect(r!.expiry_date, key).toBe(m.expiry);
    expect(m.qty).toBeGreaterThanOrEqual(0);
  }
}

describe('M1/M2A review — randomized ledger reconciliation', () => {
  for (const seed of [1, 7, 2026]) {
    it(`seed ${seed}: ~600 mixed operations keep ledger, balances and views consistent`, async () => {
      const rand = prng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
      const t = makeBackend('2026-10-21T05:00:00Z');
      const { supplierId, products } = await setup(t);
      const model: Model = new Map();
      const replayable: Array<{
        method: Method;
        input: Record<string, unknown>;
      }> = [];
      const stats = { ok: 0, refused: 0, replays: 0, sales: 0 };
      let invoice = 1;
      let day = 21;

      const expectRefusedWithoutWrites = async (method: Method, input: Record<string, unknown>) => {
        const before = counts(t);
        const r = await (t.call as unknown as (m: string, i: unknown) => Promise<{ ok: boolean }>)(
          method,
          input,
        );
        expect(r.ok, `${method} should be refused`).toBe(false);
        expect(counts(t), 'refused operation wrote rows').toEqual(before);
        stats.refused += 1;
      };

      const batchFor = (productId: string, batchNo: string) =>
        model.get(`${productId}|${batchNo.toLowerCase()}`);

      for (let step = 0; step < 600; step += 1) {
        const today = `2026-10-${String(day).padStart(2, '0')}`;
        const roll = rand();
        const p = pick(products);
        const unit = pick(p.units);
        const batchNo = `${p.brandName.slice(0, 2).toUpperCase()}-${Math.floor(rand() * 6)}`;
        const known = batchFor(p.id, batchNo);
        const expiry = known?.expiry ?? pick(EXPIRIES);

        if (roll < 0.3) {
          // Purchase (sometimes invalid on purpose)
          const qty = 1 + Math.floor(rand() * 5);
          const variant = rand();
          const line = {
            productId: p.id,
            unitId: unit.id,
            quantity: qty,
            batchNo,
            expiryDate: expiry,
            unitCostPaisa: 50 * unit.baseUnitsPerUnit,
          };
          const input = {
            requestId: randomUUID(),
            supplierId,
            supplierInvoiceNo: `F-${invoice}`,
            invoiceDate: today,
            notes: '',
            lines: [line],
          };
          if (variant < 0.1 && known) {
            await expectRefusedWithoutWrites('postPurchase', {
              ...input,
              lines: [
                {
                  ...line,
                  expiryDate: known.expiry === '2028-12-31' ? '2027-06-30' : '2028-12-31',
                },
              ],
            });
          } else if (variant < 0.2 && invoice > 1) {
            await expectRefusedWithoutWrites('postPurchase', {
              ...input,
              supplierInvoiceNo: `F-${invoice - 1}`,
            }); // duplicate invoice
          } else if (isExpired(expiry, today)) {
            await expectRefusedWithoutWrites('postPurchase', input); // cannot receive expired batches
          } else {
            const r = await t.ok('postPurchase', input);
            expect(r.alreadyPosted).toBe(false);
            expect(r.lines[0]!.baseQuantity).toBe(qty * unit.baseUnitsPerUnit);
            const m = known ?? { productId: p.id, batchNo, expiry, qty: 0 };
            m.qty += qty * unit.baseUnitsPerUnit;
            model.set(`${p.id}|${batchNo.toLowerCase()}`, m);
            replayable.push({ method: 'postPurchase', input });
            invoice += 1;
            stats.ok += 1;
          }
        } else if (roll < 0.45) {
          // Opening stock; expired batches only with acknowledgement
          const qty = 1 + Math.floor(rand() * 4);
          const ack = rand() < 0.5;
          const input = {
            requestId: randomUUID(),
            productId: p.id,
            unitId: unit.id,
            quantity: qty,
            batchNo,
            expiryDate: expiry,
            unitCostPaisa: null,
            sourceNote: 'fuzz count',
            acknowledgeExpired: ack,
          };
          if (isExpired(expiry, today) && !ack) {
            await expectRefusedWithoutWrites('recordOpeningStock', input);
          } else {
            await t.ok('recordOpeningStock', input);
            const m = known ?? { productId: p.id, batchNo, expiry, qty: 0 };
            m.qty += qty * unit.baseUnitsPerUnit;
            model.set(`${p.id}|${batchNo.toLowerCase()}`, m);
            replayable.push({ method: 'recordOpeningStock', input });
            stats.ok += 1;
          }
        } else if (roll < 0.65 && model.size > 0) {
          // Adjustment on an existing batch (sometimes more than available)
          const [key, m] = pick([...model.entries()]);
          const prod = products.find((x) => x.id === m.productId)!;
          const u = pick(prod.units);
          const qty = 1 + Math.floor(rand() * 3);
          const decrease = rand() < 0.6;
          const batchId = (
            t.db
              .prepare('SELECT id FROM stock_batches WHERE product_id = ? AND batch_no = ?')
              .get(m.productId, m.batchNo) as { id: string }
          ).id;
          const input = {
            requestId: randomUUID(),
            batchId,
            direction: (decrease ? 'decrease' : 'increase') as 'decrease' | 'increase',
            unitId: u.id,
            quantity: qty,
            reasonCode: (decrease ? 'damaged' : 'found') as 'damaged' | 'found',
            note: 'fuzz adjustment',
          };
          const delta = qty * u.baseUnitsPerUnit * (decrease ? -1 : 1);
          if (m.qty + delta < 0) {
            await expectRefusedWithoutWrites('postAdjustment', input);
          } else {
            const r = await t.ok('postAdjustment', input);
            m.qty += delta;
            expect(r.balanceAfterBase, key).toBe(m.qty);
            replayable.push({ method: 'postAdjustment', input });
            stats.ok += 1;
          }
        } else if (roll < 0.8) {
          // Cash sale (M2A): FEFO over eligible model batches, or refused when not enough
          const qty = 1 + Math.floor(rand() * 3);
          const required = qty * unit.baseUnitsPerUnit;
          const input = {
            saleId: randomUUID(),
            lines: [
              { productId: p.id, unitId: unit.id, quantity: qty, unitPricePaisa: unit.pricePaisa! },
            ],
            payment: { method: 'cash' as const, tenderedPaisa: qty * unit.pricePaisa! + 500 },
            expectedTotalPaisa: qty * unit.pricePaisa!,
          };
          const mine = [...model.values()].filter((m) => m.productId === p.id);
          const plan = allocateFefo(
            mine.map((m) => ({
              batchId: m.batchNo,
              batchNo: m.batchNo,
              expiryDate: m.expiry,
              quantityBase: m.qty,
            })),
            required,
            today,
          );
          if (!plan.ok) {
            await expectRefusedWithoutWrites('completeSale', input);
          } else {
            const r = await t.ok('completeSale', input);
            expect(r.changePaisa).toBe(500);
            expect(r.lines[0]!.allocations.map((a) => [a.batchNo, a.quantityBase])).toEqual(
              plan.allocations.map((a) => [a.batchNo, a.quantityBase]),
            );
            for (const a of plan.allocations) {
              expect(isExpired(a.expiryDate, today)).toBe(false);
              batchFor(p.id, a.batchNo)!.qty -= a.quantityBase;
            }
            replayable.push({ method: 'completeSale', input });
            stats.ok += 1;
            stats.sales += 1;
          }
        } else if (roll < 0.95 && replayable.length) {
          // Replay a previous request: must not change anything (idempotency)
          const prev = pick(replayable);
          const before = counts(t);
          const r = (
            await (
              t.call as unknown as (
                m: string,
                i: unknown,
              ) => Promise<{ ok: boolean; data: Record<string, unknown> }>
            )(prev.method, prev.input)
          ).data;
          expect(r['alreadyPosted'] ?? r['alreadyRecorded'] ?? r['alreadyCompleted']).toBe(true);
          expect(counts(t)).toEqual(before);
          // Same id, different content → conflict, still no writes
          const tampered =
            prev.method === 'postPurchase'
              ? { ...prev.input, notes: 'tampered' }
              : prev.method === 'recordOpeningStock'
                ? { ...prev.input, sourceNote: 'tampered note' }
                : prev.method === 'completeSale'
                  ? { ...prev.input, payment: { method: 'cash', tenderedPaisa: 99_999 } }
                  : { ...prev.input, note: 'tampered note' };
          await expectRefusedWithoutWrites(prev.method, tampered);
          stats.replays += 1;
        } else if (day < 31) {
          day += 1; // time passes; batches cross their expiry date
          t.setNow(`2026-10-${String(day).padStart(2, '0')}T05:00:00Z`);
        }
        assertDbMatchesModel(t, model);
      }

      // Ledger: each batch's movement chain is a correct running sum ending at the balance.
      const moves = t.db
        .prepare(
          'SELECT batch_id, quantity_base, balance_after_base FROM stock_movements ORDER BY id',
        )
        .all() as Array<{ batch_id: string; quantity_base: number; balance_after_base: number }>;
      const running = new Map<string, number>();
      for (const mv of moves) {
        const next = (running.get(mv.batch_id) ?? 0) + mv.quantity_base;
        expect(next).toBe(mv.balance_after_base);
        expect(next).toBeGreaterThanOrEqual(0);
        running.set(mv.batch_id, next);
      }
      expect(await t.ok('checkStockIntegrity')).toMatchObject({ mismatches: [] });

      // Pack conversion recorded on every purchase line.
      const bad = t.db
        .prepare(
          'SELECT count(*) AS n FROM purchase_items i JOIN product_units u ON u.id = i.unit_id WHERE i.base_quantity <> i.quantity * u.base_units_per_unit OR i.line_cost_paisa <> i.quantity * i.unit_cost_paisa',
        )
        .get() as { n: number };
      expect(bad.n).toBe(0);
      const badTotals = t.db
        .prepare(
          'SELECT count(*) AS n FROM purchases p WHERE total_cost_paisa <> (SELECT sum(line_cost_paisa) FROM purchase_items i WHERE i.purchase_id = p.id)',
        )
        .get() as { n: number };
      expect(badTotals.n).toBe(0);

      // Product-level views agree with the model split into eligible / expired as of "today".
      const today = `2026-10-${String(day).padStart(2, '0')}`;
      const view = await t.ok('listProductStock', { limit: 500 });
      for (const p of products) {
        const mine = [...model.values()].filter((m) => m.productId === p.id);
        const eligible = mine
          .filter((m) => !isExpired(m.expiry, today))
          .reduce((s, m) => s + m.qty, 0);
        const expired = mine
          .filter((m) => isExpired(m.expiry, today))
          .reduce((s, m) => s + m.qty, 0);
        const row = view.items.find((r) => r.productId === p.id)!;
        expect([row.eligibleBase, row.expiredBase], p.brandName).toEqual([eligible, expired]);
        // Checkout sees exactly the same eligible quantity.
        const lookup = await t.ok('checkoutLookup', { query: p.brandName });
        const item =
          lookup.kind === 'results' ? lookup.items.find((i) => i.id === p.id) : undefined;
        expect(item?.eligibleBaseQuantity).toBe(eligible);
        // FEFO over the listed batches never touches an expired batch and covers eligible stock exactly.
        const batches = await t.ok('listBatchStock', {
          productId: p.id,
          filter: 'all',
          limit: 500,
        });
        if (eligible > 0) {
          const fefo = allocateFefo(
            batches.items.map((b) => ({
              batchId: b.batchId,
              batchNo: b.batchNo,
              expiryDate: b.expiryDate,
              quantityBase: b.quantityBase,
            })),
            eligible,
            batches.today,
          );
          expect(fefo.ok).toBe(true);
          if (fefo.ok)
            for (const a of fefo.allocations) expect(isExpired(a.expiryDate, today)).toBe(false);
        }
      }

      // Every successful write has exactly one audit entry; refusals and replays have none.
      const audited = (
        t.db
          .prepare(
            "SELECT count(*) AS n FROM audit_log WHERE action IN ('purchase.post', 'stock.opening', 'stock.adjustment', 'sale.complete')",
          )
          .get() as { n: number }
      ).n;
      expect(audited).toBe(stats.ok);
      expect(stats.ok).toBeGreaterThan(150);
      expect(stats.refused).toBeGreaterThan(30);
      expect(stats.replays).toBeGreaterThan(20);
      expect(stats.sales).toBeGreaterThan(30);
      // Every sale: header total = Σ lines = payment; allocations = line base quantity.
      const badSales = t.db
        .prepare(
          `SELECT count(*) AS n FROM sales s
            WHERE s.total_paisa <> (SELECT sum(line_total_paisa) FROM sale_items i WHERE i.sale_id = s.id)
               OR s.total_paisa <> (SELECT amount_paisa FROM payments p WHERE p.sale_id = s.id)
               OR (SELECT sum(base_quantity) FROM sale_items i WHERE i.sale_id = s.id)
                  <> (SELECT sum(quantity_base) FROM sale_allocations a WHERE a.sale_id = s.id)
               OR (SELECT sum(quantity_base) FROM sale_allocations a WHERE a.sale_id = s.id)
                  <> -(SELECT sum(quantity_base) FROM stock_movements m WHERE m.source_id = s.id AND m.kind = 'sale')`,
        )
        .get() as { n: number };
      expect(badSales.n).toBe(0);
      // Every change is journaled for sync, including one row per completed sale.
      const sync = await t.ok('getSyncStatus');
      expect(sync.pendingEvents).toBe(sync.latestSeq);
      expect(
        (
          t.db
            .prepare("SELECT count(*) AS n FROM sync_journal WHERE table_name = 'sales'")
            .get() as { n: number }
        ).n,
      ).toBe(stats.sales);
    }, 120_000);
  }
});
