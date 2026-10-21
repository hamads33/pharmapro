import { randomUUID } from 'node:crypto';
import { SYNC_TABLES } from '@pharmapro/contracts';
import { describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import { migrate } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

const count = (t: ReturnType<typeof makeBackend>, sql: string, ...p: unknown[]) =>
  (t.db.prepare(sql).get(...(p as never[])) as { n: number }).n;

/**
 * Migration 0006 back-fills a snapshot of every synced row into sync_journal in the migration
 * transaction (one consistent checkpoint) and installs change-capture triggers.
 */
describe('upgrade from schema v5 (M2B-2) to v6 (M3A sync journal)', () => {
  it('snapshots every existing business row once, in order, without secrets; then captures live changes', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS.slice(0, 5));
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

    expect(migrate(t.db, SQLITE_MIGRATIONS)).toMatchObject({
      fromVersion: 5,
      toVersion: SQLITE_MIGRATIONS.length,
    });

    const state = t.db.prepare('SELECT * FROM sync_state').get() as {
      installation_id: string;
      snapshot_through_seq: number;
      acked_seq: number;
    };
    expect(state.installation_id).toMatch(/^[0-9a-f]{32}$/);
    expect(state.acked_seq).toBe(0);
    const total = count(t, 'SELECT count(*) AS n FROM sync_journal');
    expect(state.snapshot_through_seq).toBe(total);
    // Contiguous from 1.
    expect(count(t, 'SELECT max(seq) AS n FROM sync_journal')).toBe(total);
    for (const spec of SYNC_TABLES) {
      const rows = count(
        t,
        `SELECT count(*) AS n FROM ${spec.name} R${spec.where ? ` WHERE ${spec.where}` : ''}`,
      );
      expect(
        count(t, 'SELECT count(*) AS n FROM sync_journal WHERE table_name = ?', spec.name),
        spec.name,
      ).toBe(rows);
    }
    expect(count(t, "SELECT count(*) AS n FROM sync_journal WHERE table_name = 'sales'")).toBe(1);
    expect(
      count(t, "SELECT count(*) AS n FROM sync_journal WHERE table_name = 'stock_movements'"),
    ).toBe(4);
    const all = JSON.stringify(t.db.prepare('SELECT data FROM sync_journal').all());
    expect(all).not.toMatch(/password_hash|scrypt|failed_attempts|"username"/);
    // The snapshot preserves source ids and receipt numbers exactly.
    const sale = t.db.prepare("SELECT data FROM sync_journal WHERE table_name = 'sales'").get() as {
      data: string;
    };
    const local = t.db.prepare('SELECT id, receipt_no, total_paisa FROM sales').get();
    expect(JSON.parse(sale.data)).toMatchObject(local as object);

    // Live capture: a product edit is journaled; a failed sign-in (updated_at only) is not.
    const before = total;
    await t.ok('saveProduct', { ...product, brandName: 'Paramol Forte' });
    const live = t.db
      .prepare('SELECT table_name, op, origin FROM sync_journal WHERE seq > ?')
      .all(before) as Array<{
      table_name: string;
    }>;
    expect(live.map((r) => r.table_name)).toContain('products');
    expect(live.every((r) => (r as unknown as { origin: string }).origin === 'live')).toBe(true);
    const afterEdit = count(t, 'SELECT max(seq) AS n FROM sync_journal');
    await t.ok('signOut');
    await t.call('signIn', { username: 'owner', password: 'wrong password' });
    // Its audit entry is synced; the users row (lockout counter only) is not.
    expect(
      count(
        t,
        "SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND table_name = 'users'",
        afterEdit,
      ),
    ).toBe(0);
    expect(
      count(
        t,
        "SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND table_name = 'audit_log'",
        afterEdit,
      ),
    ).toBeGreaterThan(0);
    // ...but the failed sign-in entry (it quotes what was typed) never leaves this computer.
    expect(
      t.db
        .prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'auth.sign_in_failed'")
        .get(),
    ).toEqual({ n: 1 });
    expect(JSON.stringify(t.db.prepare('SELECT data FROM sync_journal').all())).not.toContain(
      'sign_in_failed',
    );

    // Journal rows are immutable; unacknowledged rows cannot be pruned.
    expect(() => t.db.exec("UPDATE sync_journal SET data = '{}' WHERE seq = 1")).toThrow(
      /immutable/,
    );
    expect(() => t.db.exec('DELETE FROM sync_journal WHERE seq = 1')).toThrow(/acknowledged/);
    expect(() => t.db.exec('UPDATE sync_state SET acked_seq = 999999')).toThrow(/forward/);
  });

  it('every synced table keeps its change-capture triggers in a fully migrated database', () => {
    // A later migration that rebuilds a table drops its triggers; this catches it.
    const t = makeBackend();
    const names = new Set(
      (
        t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name),
    );
    for (const spec of SYNC_TABLES) {
      expect(names.has(`sync_${spec.name}_insert`), spec.name).toBe(true);
      if (spec.mutable) expect(names.has(`sync_${spec.name}_update`), spec.name).toBe(true);
      if (spec.deletes) expect(names.has(`sync_${spec.name}_delete`), spec.name).toBe(true);
    }
  });
});
