import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

/** Rules the database itself enforces, even if application code had a bug. */
let t: TestBackend;
let product: ReturnType<typeof productInput>;
let batchId: string;
let userId: string;

beforeEach(async () => {
  t = makeBackend();
  await signInAdmin(t);
  userId = (await t.ok('getAuthState')).session!.id;
  product = productInput();
  await t.ok('saveProduct', product);
  batchId = (
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: product.id,
      unitId: product.unitIds.tab,
      quantity: 5,
      batchNo: 'B1',
      expiryDate: '2027-01-31',
      unitCostPaisa: null,
      sourceNote: 'count',
    })
  ).batchId;
});

const insertMovement = (qty: number, balanceAfter: number) =>
  t.db
    .prepare(
      `INSERT INTO stock_movements (product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, user_id, occurred_at)
       VALUES (?, ?, 'adjustment', ?, ?, ?, ?, 1, ?, '2026-10-21T00:00:00Z')`,
    )
    .run(product.id, batchId, qty, balanceAfter, randomUUID(), product.unitIds.tab, userId);

describe('database-level invariants', () => {
  it('stock movements, posted documents and the audit log are immutable', () => {
    expect(() => t.db.exec('UPDATE stock_movements SET quantity_base = 999')).toThrow(/immutable/);
    expect(() => t.db.exec('DELETE FROM stock_movements')).toThrow(/immutable/);
    expect(() => t.db.exec('DELETE FROM opening_stock_entries')).toThrow(/immutable/);
    expect(() => t.db.exec("UPDATE audit_log SET summary = 'x'")).toThrow(/append-only/);
    expect(() => t.db.exec("UPDATE stock_batches SET expiry_date = '2030-01-01'")).toThrow(
      /immutable/,
    );
  });

  it('negative stock is impossible even with a raw insert', () => {
    expect(() => insertMovement(-6, -1)).toThrow(/CHECK constraint/);
    expect(() => insertMovement(-6, 0)).toThrow(); // balance would be -1
    expect(
      t.db.prepare('SELECT quantity_base FROM stock_balances WHERE batch_id = ?').get(batchId),
    ).toEqual({ quantity_base: 5 });
  });

  it('a movement with a wrong running balance is refused', () => {
    expect(() => insertMovement(1, 10)).toThrow(/balance mismatch/);
  });

  it("a barcode cannot point at another product's unit", () => {
    const other = productInput({ brandName: 'Other', barcodes: [] });
    return t.ok('saveProduct', other).then(() => {
      expect(() =>
        t.db
          .prepare(
            "INSERT INTO product_barcodes (code, product_id, unit_id, created_at, created_by) VALUES ('99990000', ?, ?, 'x', ?)",
          )
          .run(product.id, other.unitIds.tab, userId),
      ).toThrow(/FOREIGN KEY/);
    });
  });

  it('a product cannot have two base units or a fractional pack size', () => {
    expect(() =>
      t.db
        .prepare(
          "INSERT INTO product_units (id, product_id, label, base_units_per_unit, price_paisa) VALUES (?, ?, 'Pill', 1, 1)",
        )
        .run(randomUUID(), product.id),
    ).toThrow(/UNIQUE/);
    expect(() =>
      t.db
        .prepare(
          "INSERT INTO product_units (id, product_id, label, base_units_per_unit, price_paisa) VALUES (?, ?, 'Half', 0.5, 1)",
        )
        .run(randomUUID(), product.id),
    ).toThrow();
  });

  it('prices and quantities must be integers (STRICT tables)', () => {
    expect(() =>
      t.db
        .prepare('UPDATE product_units SET price_paisa = 10.5 WHERE id = ?')
        .run(product.unitIds.tab),
    ).toThrow();
  });
});
