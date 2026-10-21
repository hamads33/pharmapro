import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeBackend, signInAdmin } from '../test/fixtures';
import { migrate } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';

/**
 * Migration 0004 rebuilds print_jobs for the printing lifecycle. Receipts of M2A sales (pending,
 * printed by an earlier build, or caught mid-print) must keep their frozen payload and map to
 * the new states without anything being re-printed automatically.
 */
describe('upgrade from schema v3 (M2A) to v4 (M2B-1 printing)', () => {
  it('keeps every print job and payload, maps old states, and installs printer defaults', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z', SQLITE_MIGRATIONS.slice(0, 3));
    await signInAdmin(t);
    const userId = (await t.ok('getAuthState')).session!.id;
    const insertSale = (n: number) => {
      const id = randomUUID();
      t.db
        .prepare(
          `INSERT INTO sales (id, receipt_seq, receipt_no, business_date, cashier_id, line_count, subtotal_paisa,
             total_paisa, payment_method, tendered_paisa, change_paisa, payload_hash, completed_at)
           VALUES (?, ?, ?, '2026-10-21', ?, 1, 100, 100, 'cash', 100, 0, 'h', '2026-10-21T05:00:00Z')`,
        )
        .run(id, n, `AB12-00000${n}`, userId);
      return id;
    };
    const states = ['pending', 'printed', 'printing', 'failed'] as const;
    const jobs = states.map((status, i) => {
      const saleId = insertSale(i + 1);
      const id = randomUUID();
      t.db
        .prepare(
          `INSERT INTO print_jobs (id, kind, sale_id, status, attempts, last_error, payload, created_at, updated_at, printed_at)
           VALUES (?, 'sale_receipt', ?, ?, ?, NULL, ?, '2026-10-21T05:00:00Z', '2026-10-21T05:00:01Z', ?)`,
        )
        .run(
          id,
          saleId,
          status,
          status === 'pending' ? 0 : 1,
          JSON.stringify({ receiptNumber: `AB12-00000${i + 1}`, lines: [] }),
          status === 'printed' ? '2026-10-21T05:00:02Z' : null,
        );
      return { id, status };
    });

    expect(migrate(t.db, SQLITE_MIGRATIONS.slice(0, 4))).toMatchObject({
      fromVersion: 3,
      toVersion: 4,
    });

    const rows = t.db
      .prepare('SELECT id, status, copy_number, kind, payload, completed_at FROM print_jobs')
      .all() as Array<Record<string, unknown>>;
    const byId = new Map(rows.map((r) => [r['id'], r]));
    expect(jobs.map((j) => byId.get(j.id)!['status'])).toEqual([
      'pending',
      'completed',
      'uncertain', // caught mid-print by an old build: never assumed printed, never auto-retried
      'failed',
    ]);
    expect(byId.get(jobs[1]!.id)!['completed_at']).toBe('2026-10-21T05:00:02Z');
    expect(rows.every((r) => r['copy_number'] === 1 && r['kind'] === 'sale_receipt')).toBe(true);
    expect(JSON.parse(byId.get(jobs[0]!.id)!['payload'] as string)).toEqual({
      receiptNumber: 'AB12-000001',
      lines: [],
    });
    expect(t.db.prepare('SELECT * FROM printer_settings').get()).toMatchObject({
      printer_name: null,
      paper_width_mm: 80,
      printable_width_mm: 72,
      auto_print: 1,
    });
    expect(t.db.prepare('SELECT count(*) AS n FROM pharmacy_profile').get()).toEqual({ n: 0 });
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(t.db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    // Triggers are active on the rebuilt table.
    expect(() => t.db.exec("UPDATE print_jobs SET payload = '{}'")).toThrow(/immutable/);
    expect(() => t.db.exec('DELETE FROM print_jobs')).toThrow(/kept for audit/);
    expect(() =>
      t.db.exec(`UPDATE print_jobs SET status = 'pending' WHERE id = '${jobs[1]!.id}'`),
    ).toThrow(/completed print job/);
  });
});
