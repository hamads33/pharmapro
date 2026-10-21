import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import { migrate } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

/**
 * Migration 0003 rebuilds stock_movements (to allow kind 'sale'). An M1 database full of real
 * ledger rows must come through unchanged, with balances, triggers and id sequence intact.
 */
describe('upgrade from schema v2 (M1) to v3 (M2A)', () => {
  it('preserves every stock movement and balance and keeps the ledger rules enforced', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS.slice(0, 2));
    await signInAdmin(t);
    const product = productInput();
    await t.ok('saveProduct', product);
    for (const [batchNo, expiryDate, quantity] of [
      ['A', '2027-01-31', 30],
      ['B', '2027-06-30', 50],
    ] as const)
      await t.ok('recordOpeningStock', {
        requestId: randomUUID(),
        productId: product.id,
        unitId: product.unitIds.tab,
        quantity,
        batchNo,
        expiryDate,
        unitCostPaisa: 100,
        sourceNote: 'count',
      });
    const batchA = t.db.prepare("SELECT id FROM stock_batches WHERE batch_no = 'A'").get() as {
      id: string;
    };
    await t.ok('postAdjustment', {
      requestId: randomUUID(),
      batchId: batchA.id,
      unitId: product.unitIds.tab,
      quantity: 4,
      direction: 'decrease',
      reasonCode: 'damaged',
      note: 'crushed strip',
    });
    const movementsBefore = t.db.prepare('SELECT * FROM stock_movements ORDER BY id').all();
    const balancesBefore = t.db.prepare('SELECT * FROM stock_balances ORDER BY batch_id').all();
    const lastAudit = (
      t.db.prepare('SELECT max(occurred_at) AS m FROM audit_log').get() as { m: string }
    ).m;

    const result = migrate(t.db, SQLITE_MIGRATIONS);
    expect(result).toMatchObject({ fromVersion: 2, toVersion: SQLITE_MIGRATIONS.length });

    expect(t.db.prepare('SELECT * FROM stock_movements ORDER BY id').all()).toEqual(
      movementsBefore,
    );
    expect(t.db.prepare('SELECT * FROM stock_balances ORDER BY batch_id').all()).toEqual(
      balancesBefore,
    );
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(t.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
    const meta = Object.fromEntries(
      (
        t.db.prepare('SELECT key, value FROM app_meta').all() as { key: string; value: string }[]
      ).map((r) => [r.key, r.value]),
    );
    expect(meta['clock_high_water_utc']).toBe(lastAudit);
    expect(meta['receipt_prefix']).toMatch(/^[0-9A-F]{4}$/);

    // Triggers were recreated on the rebuilt table.
    expect(() => t.db.exec('DELETE FROM stock_movements')).toThrow(/immutable/);
    expect(() => t.db.exec('UPDATE stock_movements SET quantity_base = 1')).toThrow(/immutable/);

    // The first sale after upgrade gets the next movement id and the balance trigger applies it.
    const sale = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [
        { productId: product.id, unitId: product.unitIds.tab, quantity: 30, unitPricePaisa: 350 },
      ],
      payment: { method: 'cash', tenderedPaisa: 10_500 },
      expectedTotalPaisa: 10_500,
    });
    expect(sale.lines[0]!.allocations).toEqual([
      { batchNo: 'A', expiryDate: '2027-01-31', quantityBase: 26 },
      { batchNo: 'B', expiryDate: '2027-06-30', quantityBase: 4 },
    ]);
    const ids = (
      t.db.prepare("SELECT id FROM stock_movements WHERE kind = 'sale' ORDER BY id").all() as {
        id: number;
      }[]
    ).map((r) => r.id);
    expect(ids).toEqual([movementsBefore.length + 1, movementsBefore.length + 2]);
    expect((await t.ok('checkStockIntegrity')).mismatches).toEqual([]);
  });
});
