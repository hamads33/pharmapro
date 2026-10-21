import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import { migrate } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

/**
 * Migration 0005 rebuilds stock_movements (referenced by sale_allocations) and print_jobs
 * (referenced by print_attempts) while M2A/M2B-1 data exists. Every sale, allocation, movement
 * and print job must survive unchanged, with foreign keys intact.
 */
describe('upgrade from schema v4 (M2B-1) to v5 (M2B-2 returns)', () => {
  it('keeps sales, multi-batch allocations, movements and print jobs; installs safe return defaults', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS.slice(0, 4));
    await signInAdmin(t);
    const product = productInput();
    await t.ok('saveProduct', product);
    for (const [batchNo, expiryDate] of [
      ['A', '2027-01-31'],
      ['B', '2027-06-30'],
    ] as const)
      await t.ok('recordOpeningStock', {
        requestId: randomUUID(),
        productId: product.id,
        unitId: product.unitIds.tab,
        quantity: 15,
        batchNo,
        expiryDate,
        unitCostPaisa: 100,
        sourceNote: 'count',
      });
    // The sale commits with the v4 schema; only the response read-back (which now also reads
    // v5 return tables) fails, so the result is checked directly in the database.
    await t.call('completeSale', {
      saleId: randomUUID(),
      lines: [
        {
          productId: product.id,
          unitId: product.unitIds.strip,
          quantity: 2,
          unitPricePaisa: 3_200,
        },
      ],
      payment: { method: 'cash', tenderedPaisa: 6_400 },
      expectedTotalPaisa: 6_400,
    });
    expect(t.db.prepare('SELECT count(*) AS n FROM sales').get()).toEqual({ n: 1 });
    const snapshot = (sql: string) => t.db.prepare(sql).all();
    const before = {
      movements: snapshot('SELECT * FROM stock_movements ORDER BY id'),
      allocations: snapshot('SELECT * FROM sale_allocations ORDER BY id'),
      jobs: snapshot('SELECT * FROM print_jobs ORDER BY id'),
      balances: snapshot('SELECT * FROM stock_balances ORDER BY batch_id'),
    };
    expect(before.allocations).toHaveLength(2); // the sale spanned both batches

    expect(migrate(t.db, SQLITE_MIGRATIONS.slice(0, 5))).toMatchObject({
      fromVersion: 4,
      toVersion: 5,
    });

    expect(snapshot('SELECT * FROM stock_movements ORDER BY id')).toEqual(before.movements);
    expect(snapshot('SELECT * FROM sale_allocations ORDER BY id')).toEqual(before.allocations);
    expect(snapshot('SELECT * FROM stock_balances ORDER BY batch_id')).toEqual(before.balances);
    expect(
      (snapshot('SELECT * FROM print_jobs ORDER BY id') as Array<Record<string, unknown>>).map(
        ({ return_id, ...rest }) => {
          expect(return_id).toBeNull();
          return rest;
        },
      ),
    ).toEqual(before.jobs);
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(t.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(t.db.prepare("SELECT value FROM sequences WHERE name = 'return'").get()).toEqual({
      value: 0,
    });
    expect(
      t.db.prepare("SELECT value FROM app_meta WHERE key = 'returns_release_enabled'").get(),
    ).toEqual({
      value: '0',
    });
    // Rebuilt tables keep their rules.
    expect(() => t.db.exec('DELETE FROM stock_movements')).toThrow(/immutable/);
    expect(() => t.db.exec("UPDATE print_jobs SET payload = '{}'")).toThrow(/immutable/);
    expect(() => t.db.exec('DELETE FROM print_jobs')).toThrow(/kept for audit/);
    const anyMove = before.movements[0] as Record<string, unknown>;
    expect(() =>
      t.db
        .prepare(
          `INSERT INTO stock_movements (product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, user_id, occurred_at)
           VALUES (?, ?, 'return_release', -1, 0, 'x', ?, 1, ?, 'now')`,
        )
        .run(
          anyMove['product_id'] as string,
          anyMove['batch_id'] as string,
          anyMove['unit_id'] as string,
          anyMove['user_id'] as string,
        ),
    ).toThrow(/CHECK/);
  });
});
