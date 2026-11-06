import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { openLocalDatabase } from '../../db/sqlite';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import { BranchMaintenance } from './branch-maintenance';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const f of cleanup.splice(0).reverse()) f();
});
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pp-branch-lock-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'branch.sqlite'),
    db = openLocalDatabase(path);
  cleanup.push(() => db.close());
  const t = makeBackend('2026-11-01T05:00:00Z', undefined, { db });
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', p);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.tab,
    quantity: 20,
    batchNo: 'B1',
    expiryDate: '2028-01-31',
    unitCostPaisa: 100,
    sourceNote: 'test count',
  });
  let now = new Date('2026-11-01T05:00:00Z');
  const lock = new BranchMaintenance(db, () => now);
  const sale = () => ({
    saleId: randomUUID(),
    lines: [{ productId: p.id, unitId: p.unitIds.tab, quantity: 1, unitPricePaisa: 350 }],
    payment: { method: 'cash' as const, tenderedPaisa: 350 },
    expectedTotalPaisa: 350,
  });
  return {
    t,
    db,
    path,
    p,
    lock,
    sale,
    tick: () => {
      now = new Date('2026-11-02T05:00:00Z');
    },
  };
}
describe('M7A branch-wide durable maintenance barrier (real SQLite)', () => {
  it('rejects service and direct SQL writes until explicit resume; reads and authentication remain available', async () => {
    const h = await setup(),
      lease = h.lock.acquire(30, 'owner');
    expect(await h.t.call('completeSale', h.sale())).toMatchObject({
      ok: false,
      error: { code: 'BLOCKED' },
    });
    expect(() => h.db.prepare("UPDATE products SET brand_name='tampered'").run()).toThrow(
      /Branch paused/,
    );
    expect((await h.t.ok('listProducts', {})).items.length).toBeGreaterThan(0);
    h.lock.release(lease.token, 'owner');
    expect((await h.t.ok('completeSale', h.sale())).totalPaisa).toBe(350);
  });
  it('survives a second connection, process restart and lease expiry without silently resuming sales', async () => {
    const h = await setup(),
      lease = h.lock.acquire(5, 'owner');
    h.tick();
    expect(h.lock.valid(lease.token)).toBe(false);
    const reopened = openLocalDatabase(h.path);
    cleanup.push(() => reopened.close());
    expect(() => reopened.prepare("UPDATE products SET brand_name='after restart'").run()).toThrow(
      /Branch paused/,
    );
    expect(() => h.lock.acquire(30, 'owner')).toThrow(/recovery/);
    h.lock.release(lease.token, 'owner');
    expect(() => reopened.prepare("UPDATE products SET brand_name='resumed'").run()).not.toThrow();
  });
  it('cannot resume while a main/client installer lacks target-version confirmation', async () => {
    const h = await setup(),
      lease = h.lock.acquire(30, 'owner');
    h.lock.startInstall(lease.token, 'counter-2', '0.1.40');
    expect(() => h.lock.release(lease.token, 'owner')).toThrow(/target version/);
    h.lock.recovered('counter-2', '0.1.39');
    expect(() => h.lock.release(lease.token, 'owner')).toThrow();
    h.lock.recovered('counter-2', '0.1.40');
    h.lock.release(lease.token, 'owner');
  });
  it('refuses stale/wrong leases and does not lock over an unresolved print', async () => {
    const h = await setup(),
      sale = await h.t.ok('completeSale', h.sale());
    h.db.prepare("UPDATE print_jobs SET status='uncertain' WHERE sale_id=?").run(sale.id);
    expect(() => h.lock.acquire(30, 'owner')).toThrow(/Resolve printing/);
    expect(() => h.lock.startInstall(randomUUID(), 'counter', '0.1.40')).toThrow(/live/);
  });
});
