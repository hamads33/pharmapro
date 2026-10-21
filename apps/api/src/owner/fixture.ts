import { randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL_VERSION, SYNC_SPEC_VERSION } from '@pharmapro/contracts';
import type { SyncEvent } from '@pharmapro/contracts';
import type { SyncService } from '../sync/service';

/**
 * TEST/BENCHMARK ONLY. Generates a realistic, internally consistent pharmacy history (catalog,
 * purchases, opening stock, adjustments, FEFO sales across batches, cash payments, refunds,
 * no-refund returns, quarantine and disposals) as M3A sync rows, and computes the expected report
 * figures independently in JavaScript. The rows are stored through the real sync ingestion path.
 * Nothing here is used by the running service.
 */

export interface FixtureOptions {
  products: number;
  days: number;
  salesPerDay: number;
  /** Last business day (Karachi), usually "today". */
  endDate: string;
  seed?: number;
  /** Share of the history marked as the initial snapshot (pre-M3A records). */
  snapshotShare?: number;
}

interface Row {
  table: string;
  op: 'insert' | 'upsert';
  key: string;
  data: Record<string, unknown>;
}

export interface FixtureExpected {
  salesCount: number;
  grossPaisa: number;
  refundedPaisa: number;
  cashReceivedPaisa: number;
  byDay: Map<string, { count: number; gross: number; refunded: number }>;
  batchBalance: Map<string, number>;
  batchExpiry: Map<string, string>;
  batchProduct: Map<string, string>;
  /** Cost per base unit (paisa) per batch; null = a receipt without cost. */
  batchCost: Map<string, number | null>;
  productActive: Map<string, boolean>;
  quarantineHeld: number;
  returnsCount: number;
  inventoryOnlyCount: number;
  soldBaseByProduct: Map<string, number>;
  revenueByProduct: Map<string, number>;
  firstDate: string;
}

const addDays = (d: string, n: number) =>
  new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEMS = [
  'Paramol',
  'Amoxil',
  'Cefix',
  'Azith',
  'Metro',
  'Omepra',
  'Panto',
  'Ibuf',
  'Diclo',
  'Cetri',
  'Lorat',
  'Monte',
  'Metfo',
  'Amlo',
  'Losar',
  'Ator',
  'Rosu',
  'Clopi',
  'Levo',
  'Cipro',
];

export function buildFixture(o: FixtureOptions): { rows: Row[]; expected: FixtureExpected } {
  const rand = rng(o.seed ?? 7);
  const rows: Row[] = [];
  const add = (
    table: string,
    data: Record<string, unknown>,
    key = 'id',
    op: Row['op'] = 'insert',
  ) => rows.push({ table, op, key: String(data[key]), data });
  const firstDate = addDays(o.endDate, -(o.days - 1));
  const t0 = `${addDays(firstDate, -2)}T04:00:00.000Z`;
  const e: FixtureExpected = {
    salesCount: 0,
    grossPaisa: 0,
    refundedPaisa: 0,
    cashReceivedPaisa: 0,
    byDay: new Map(),
    batchBalance: new Map(),
    batchExpiry: new Map(),
    batchProduct: new Map(),
    batchCost: new Map(),
    productActive: new Map(),
    quarantineHeld: 0,
    returnsCount: 0,
    inventoryOnlyCount: 0,
    soldBaseByProduct: new Map(),
    revenueByProduct: new Map(),
    firstDate,
  };

  const batchNo = new Map<string, string>();
  const ADMIN = 'u-admin';
  const CASH = 'u-cash';
  add(
    'users',
    {
      id: ADMIN,
      display_name: 'Owner',
      role: 'admin',
      is_active: 1,
      created_at: t0,
      created_by: null,
      updated_at: t0,
    },
    'id',
    'upsert',
  );
  add(
    'users',
    {
      id: CASH,
      display_name: 'Cashier One',
      role: 'cashier',
      is_active: 1,
      created_at: t0,
      created_by: ADMIN,
      updated_at: t0,
    },
    'id',
    'upsert',
  );
  add(
    'suppliers',
    {
      id: 'sup-1',
      name: 'Distributor A',
      contact_person: null,
      phone: '0300-1234567',
      address: null,
      notes: null,
      is_active: 1,
      created_at: t0,
      created_by: ADMIN,
      updated_at: t0,
      updated_by: ADMIN,
    },
    'id',
    'upsert',
  );

  let movementId = 0;
  const movement = (
    productId: string,
    batchId: string,
    kind: string,
    qty: number,
    sourceId: string,
    unitId: string,
    at: string,
    reason: string | null,
    user = ADMIN,
  ) => {
    const bal = (e.batchBalance.get(batchId) ?? 0) + qty;
    if (bal < 0) throw new Error('fixture would go negative');
    e.batchBalance.set(batchId, bal);
    movementId++;
    add('stock_movements', {
      id: movementId,
      product_id: productId,
      batch_id: batchId,
      kind,
      quantity_base: qty,
      balance_after_base: bal,
      source_id: sourceId,
      unit_id: unitId,
      unit_quantity: qty,
      reason,
      user_id: user,
      occurred_at: at,
    });
    return movementId;
  };

  interface P {
    id: string;
    name: string[];
    tab: string;
    strip: string;
    tabPrice: number;
    stripPrice: number;
    active: boolean;
    batches: string[];
  }
  const products: P[] = [];
  const purchaseLines: Array<{ p: P; batch: string; strips: number }> = [];
  for (let i = 0; i < o.products; i++) {
    const id = `p${i}`;
    const active = i % 50 !== 49;
    const p: P = {
      id,
      name: [`${STEMS[i % STEMS.length]} ${i}`, '500 mg', 'Tablet'],
      tab: `${id}-tab`,
      strip: `${id}-strip`,
      tabPrice: 500 + (i % 7) * 100,
      stripPrice: 0,
      active,
      batches: [],
    };
    p.stripPrice = p.tabPrice * 9;
    products.push(p);
    e.productActive.set(id, active);
    add(
      'products',
      {
        id,
        brand_name: p.name[0],
        strength: p.name[1],
        dosage_form: p.name[2],
        generic_name: i % 2 ? 'Paracetamol' : null,
        manufacturer: 'Sample Pharma',
        sku: null,
        base_unit_plural: 'tablets',
        default_unit_id: p.strip,
        low_stock_threshold_base: i % 3 === 0 ? 100 : null,
        is_active: active ? 1 : 0,
        created_at: t0,
        created_by: ADMIN,
        updated_at: t0,
        updated_by: ADMIN,
      },
      'id',
      'upsert',
    );
    add(
      'product_units',
      {
        id: p.tab,
        product_id: id,
        label: 'Tablet',
        base_units_per_unit: 1,
        price_paisa: p.tabPrice,
        is_sellable: 1,
        is_active: 1,
        sort_order: 2,
      },
      'id',
      'upsert',
    );
    add(
      'product_units',
      {
        id: p.strip,
        product_id: id,
        label: 'Strip',
        base_units_per_unit: 10,
        price_paisa: p.stripPrice,
        is_sellable: 1,
        is_active: 1,
        sort_order: 1,
      },
      'id',
      'upsert',
    );
    const batch = (suffix: string, expiry: string) => {
      const b = `${id}-${suffix}`;
      add('stock_batches', {
        id: b,
        product_id: id,
        batch_no: `${suffix}-${1000 + i}`,
        expiry_date: expiry,
        created_at: t0,
      });
      e.batchExpiry.set(b, expiry);
      batchNo.set(b, `${suffix}-${1000 + i}`);
      e.batchProduct.set(b, id);
      e.batchBalance.set(b, 0);
      p.batches.push(b);
      return b;
    };
    const main = batch('A', addDays(o.endDate, 400));
    purchaseLines.push({ p, batch: main, strips: 200 });
    e.batchCost.set(main, 300);
    if (i % 5 === 0) {
      const near = batch('C', addDays(o.endDate, 30));
      purchaseLines.push({ p, batch: near, strips: 30 });
      e.batchCost.set(near, 300);
    }
    if (i % 4 === 0) {
      const old = batch('B', addDays(o.endDate, -10));
      e.batchCost.set(old, i % 8 === 0 ? null : 250);
      const entry = `open-${id}`;
      add('opening_stock_entries', {
        id: entry,
        product_id: id,
        unit_id: p.tab,
        quantity: 50,
        base_quantity: 50,
        batch_id: old,
        unit_cost_paisa: i % 8 === 0 ? null : 250,
        source_note: 'Shelf count',
        created_at: t0,
        created_by: ADMIN,
      });
      movement(id, old, 'opening', 50, entry, p.tab, t0, 'Shelf count');
    }
  }
  // Purchases of 50 lines each, received before the first business day.
  for (let k = 0; k * 50 < purchaseLines.length; k++) {
    const lines = purchaseLines.slice(k * 50, k * 50 + 50);
    const id = `pur-${k}`;
    const at = `${addDays(firstDate, -1)}T05:${String(k % 60).padStart(2, '0')}:00.000Z`;
    add('purchases', {
      id,
      supplier_id: 'sup-1',
      supplier_invoice_no: `INV-${1000 + k}`,
      invoice_date: addDays(firstDate, -1),
      total_cost_paisa: lines.reduce((s, l) => s + l.strips * 3000, 0),
      notes: null,
      posted_at: at,
      posted_by: ADMIN,
    });
    lines.forEach((l, n) => {
      const itemId = `${id}-${n + 1}`;
      add('purchase_items', {
        id: itemId,
        purchase_id: id,
        line_no: n + 1,
        product_id: l.p.id,
        unit_id: l.p.strip,
        quantity: l.strips,
        base_quantity: l.strips * 10,
        unit_cost_paisa: 3000,
        line_cost_paisa: l.strips * 3000,
        batch_id: l.batch,
      });
      movement(l.p.id, l.batch, 'purchase', l.strips * 10, id, l.p.strip, at, null);
    });
  }

  let receiptSeq = 0;
  let returnSeq = 0;
  for (let d = 0; d < o.days; d++) {
    const day = addDays(firstDate, d);
    for (let k = 0; k < o.salesPerDay; k++) {
      // 04:00–17:59 UTC = 09:00–22:59 in Karachi: same business date.
      const at = `${day}T${String(4 + Math.floor((k / o.salesPerDay) * 14)).padStart(2, '0')}:${String(k % 60).padStart(2, '0')}:${String(d % 60).padStart(2, '0')}.000Z`;
      const saleId = randomUUID();
      const picks = new Set<number>();
      const lineCount = rand() < 0.4 ? 2 : 1;
      while (picks.size < lineCount) picks.add(Math.floor(rand() * products.length));
      const lines: Array<{
        itemId: string;
        p: P;
        unit: 'tab' | 'strip';
        qty: number;
        base: number;
        price: number;
        allocs: Array<{ id: string; batch: string; qty: number; movement: number }>;
      }> = [];
      for (const idx of picks) {
        const p = products[idx]!;
        if (!p.active) continue;
        const unit: 'tab' | 'strip' = rand() < 0.6 ? 'strip' : 'tab';
        const qty = unit === 'strip' ? 1 : 3;
        const base = unit === 'strip' ? 10 : 3;
        // FEFO over non-expired batches with stock.
        const fefo = p.batches
          .filter((b) => e.batchExpiry.get(b)! >= day && e.batchBalance.get(b)! > 0)
          .sort((a, b) => e.batchExpiry.get(a)!.localeCompare(e.batchExpiry.get(b)!));
        if (fefo.reduce((s, b) => s + e.batchBalance.get(b)!, 0) < base) continue;
        lines.push({
          itemId: randomUUID(),
          p,
          unit,
          qty,
          base,
          price: unit === 'strip' ? p.stripPrice : p.tabPrice,
          allocs: [],
        });
        let left = base;
        for (const b of fefo) {
          if (left === 0) break;
          const take = Math.min(left, e.batchBalance.get(b)!);
          lines.at(-1)!.allocs.push({ id: randomUUID(), batch: b, qty: take, movement: 0 });
          left -= take;
        }
      }
      if (lines.length === 0) continue;
      receiptSeq++;
      const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
      const tendered = Math.ceil(total / 10_000) * 10_000;
      add('sales', {
        id: saleId,
        receipt_seq: receiptSeq,
        receipt_no: `AB12-${String(receiptSeq).padStart(6, '0')}`,
        business_date: day,
        cashier_id: CASH,
        line_count: lines.length,
        subtotal_paisa: total,
        discount_paisa: 0,
        tax_paisa: 0,
        total_paisa: total,
        payment_method: 'cash',
        tendered_paisa: tendered,
        change_paisa: tendered - total,
        completed_at: at,
      });
      lines.forEach((l, n) => {
        add('sale_items', {
          id: l.itemId,
          sale_id: saleId,
          line_no: n + 1,
          product_id: l.p.id,
          unit_id: l.unit === 'strip' ? l.p.strip : l.p.tab,
          brand_name: l.p.name[0],
          strength: l.p.name[1],
          dosage_form: l.p.name[2],
          generic_name: null,
          unit_label: l.unit === 'strip' ? 'Strip' : 'Tablet',
          base_units_per_unit: l.unit === 'strip' ? 10 : 1,
          base_unit_plural: 'tablets',
          quantity: l.qty,
          base_quantity: l.base,
          unit_price_paisa: l.price,
          line_total_paisa: l.qty * l.price,
          pinned_batch_id: null,
        });
        for (const a of l.allocs) {
          a.movement = movement(l.p.id, a.batch, 'sale', -a.qty, saleId, l.p.tab, at, null, CASH);
          add('sale_allocations', {
            id: a.id,
            sale_id: saleId,
            sale_item_id: l.itemId,
            product_id: l.p.id,
            batch_id: a.batch,
            batch_no: batchNo.get(a.batch),
            expiry_date: e.batchExpiry.get(a.batch),
            quantity_base: a.qty,
            movement_id: a.movement,
          });
        }
        e.soldBaseByProduct.set(l.p.id, (e.soldBaseByProduct.get(l.p.id) ?? 0) + l.base);
        e.revenueByProduct.set(l.p.id, (e.revenueByProduct.get(l.p.id) ?? 0) + l.qty * l.price);
      });
      add('payments', {
        id: randomUUID(),
        sale_id: saleId,
        method: 'cash',
        amount_paisa: total,
        tendered_paisa: tendered,
        change_paisa: tendered - total,
        received_at: at,
        received_by: CASH,
      });
      e.salesCount++;
      e.grossPaisa += total;
      e.cashReceivedPaisa += total;
      const bd = e.byDay.get(day) ?? { count: 0, gross: 0, refunded: 0 };
      bd.count++;
      bd.gross += total;
      e.byDay.set(day, bd);

      // Returns: every 7th sale refunds one unit of its first line; every 21st is goods-only.
      if (receiptSeq % 7 === 0) {
        const l = lines[0]!;
        const kind = receiptSeq % 21 === 0 ? 'inventory_only' : 'refund';
        const refund = kind === 'refund' ? l.price : 0;
        const a = l.allocs[0]!;
        const returnBase = Math.min(l.base / l.qty, a.qty) === l.base / l.qty ? l.base / l.qty : 0;
        if (returnBase === 0) continue;
        returnSeq++;
        const retId = randomUUID();
        const riId = randomUUID();
        const raId = randomUUID();
        const lot = randomUUID();
        add('returns', {
          id: retId,
          return_seq: returnSeq,
          return_no: `AB12-R${String(returnSeq).padStart(6, '0')}`,
          sale_id: saleId,
          business_date: day,
          kind,
          reason_code: 'changed_mind',
          reason_note: 'Not needed',
          line_count: 1,
          refund_paisa: refund,
          recorded_by: CASH,
          authorized_by: ADMIN,
          created_at: at,
        });
        add('return_items', {
          id: riId,
          return_id: retId,
          line_no: 1,
          sale_item_id: l.itemId,
          product_id: l.p.id,
          unit_id: l.unit === 'strip' ? l.p.strip : l.p.tab,
          brand_name: l.p.name[0],
          strength: l.p.name[1],
          dosage_form: l.p.name[2],
          unit_label: l.unit === 'strip' ? 'Strip' : 'Tablet',
          base_units_per_unit: l.base / l.qty,
          base_unit_plural: 'tablets',
          unit_price_paisa: l.price,
          quantity: 1,
          base_quantity: returnBase,
          refund_paisa: refund,
          condition: 'sealed_intact',
          stock_action: 'quarantine',
        });
        add('return_allocations', {
          id: raId,
          return_id: retId,
          return_item_id: riId,
          sale_allocation_id: a.id,
          product_id: l.p.id,
          batch_id: a.batch,
          batch_no: batchNo.get(a.batch),
          expiry_date: e.batchExpiry.get(a.batch),
          quantity_base: returnBase,
        });
        if (kind === 'refund')
          add('refunds', {
            id: randomUUID(),
            return_id: retId,
            method: 'cash',
            amount_paisa: refund,
            paid_at: at,
            paid_by: CASH,
            authorized_by: ADMIN,
          });
        add('quarantine_lots', {
          id: lot,
          return_id: retId,
          return_allocation_id: raId,
          product_id: l.p.id,
          batch_id: a.batch,
          quantity_base: returnBase,
          condition: 'sealed_intact',
          serialized: 0,
          created_at: at,
        });
        e.returnsCount++;
        if (kind === 'inventory_only') e.inventoryOnlyCount++;
        e.refundedPaisa += refund;
        bd.refunded += refund;
        if (returnSeq % 3 === 0) {
          add('quarantine_dispositions', {
            id: randomUUID(),
            lot_id: lot,
            decision: 'dispose',
            quantity_base: returnBase,
            inspection: null,
            note: 'Disposed',
            decided_by: ADMIN,
            decided_at: at,
            movement_id: null,
          });
        } else e.quarantineHeld += returnBase;
      }
    }
    // A damage adjustment every 10 days.
    if (d % 10 === 5) {
      const p = products[(d * 13) % products.length]!;
      const b = p.batches[0]!;
      if (e.batchBalance.get(b)! >= 2) {
        const adj = randomUUID();
        const at = `${day}T16:30:00.000Z`;
        add('stock_adjustments', {
          id: adj,
          product_id: p.id,
          batch_id: b,
          unit_id: p.tab,
          unit_quantity: -2,
          quantity_base: -2,
          reason_code: 'damaged',
          note: 'Crushed strip',
          created_at: at,
          created_by: ADMIN,
        });
        movement(p.id, b, 'adjustment', -2, adj, p.tab, at, 'damaged: Crushed strip');
      }
    }
  }
  return { rows, expected: e };
}

/** Pairs a device and stores the rows through the real ingestion path (batches of 500). */
export async function ingestFixture(service: SyncService, rows: Row[], snapshotShare = 0.5) {
  const installationId = 'f'.repeat(32);
  const { code } = await service.createPairingCode();
  const { deviceId, token } = await service.enroll({
    pairingCode: code,
    installationId,
    deviceName: 'Fixture PC',
    appVersion: 'fixture',
  });
  const device = await service.authenticate(deviceId, token.split('.')[1]!);
  const snapshotThrough = Math.floor(rows.length * snapshotShare);
  for (let i = 0; i < rows.length; i += 500) {
    const events: SyncEvent[] = rows.slice(i, i + 500).map((r, j) => ({
      seq: i + j + 1,
      eventId: randomUUID().replaceAll('-', ''),
      table: r.table,
      op: r.op,
      key: r.key,
      data: r.data,
      origin: i + j < snapshotThrough ? 'snapshot' : 'live',
      createdAt: new Date().toISOString(),
    }));
    await service.ingest(device, {
      protocol: SYNC_PROTOCOL_VERSION,
      specVersion: SYNC_SPEC_VERSION,
      installationId,
      localSchemaVersion: 6,
      appVersion: 'fixture',
      snapshotThroughSeq: snapshotThrough,
      events,
    });
  }
  return { device, installationId, events: rows.length };
}
