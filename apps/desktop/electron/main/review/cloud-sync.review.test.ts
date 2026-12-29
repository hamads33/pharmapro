/**
 * M3A: the REAL desktop sync engine against the REAL cloud API over HTTP, with a real PostgreSQL
 * database and a file-backed SQLite database. Covers pairing, the initial upload of existing
 * history, lost responses, network loss, cloud restarts, local process kills before/after the
 * acknowledgement, concurrent uploads, version mismatch, revocation, rotation, large offline
 * backlogs and full local ↔ cloud reconciliation.
 *
 * Needs TEST_DATABASE_URL (a PostgreSQL role that may create databases).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../../api/src/app';
import { loadConfig } from '../../../../api/src/config';
import { OwnerReports } from '../../../../api/src/owner/reports';
import { SyncService } from '../../../../api/src/sync/service';
import { recoveryReport } from '../../../../api/src/sync/verify';
import type { IngestHook } from '../../../../api/src/sync/service';
import { freshDatabase } from '../../../../api/src/sync/test-db';
import { createPool } from '../../../../api/src/db/pool';
import { openLocalDatabase } from '../db/sqlite';
import type { Fetch } from '../services/cloud/engine';
import { createSupplier, makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';
import { killedBySelf, TSX_IMPORT } from './child-process';

const testDb = process.env['TEST_DATABASE_URL'];
const child = resolve(import.meta.dirname, 'sale-child.ts');

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function cloud(
  afterSyncEvent?: IngestHook,
  existing?: Awaited<ReturnType<typeof freshDatabase>>,
) {
  const db = existing ?? (await freshDatabase());
  const app = await buildApp({
    config: loadConfig({ NODE_ENV: 'test' }),
    pool: db.pool,
    ...(afterSyncEvent ? { afterSyncEvent } : {}),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  if (!existing) cleanup.push(db.drop);
  cleanup.push(() => app.close());
  const service = new SyncService(db.pool);
  const count = async (table: string) =>
    (await db.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
  return { db, app, url, service, count };
}

/** A file-backed desktop database (as on the pharmacy PC). */
function desktop(fetch?: Fetch) {
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-sync-'));
  const file = join(dir, 'pharmapro.sqlite');
  const db = openLocalDatabase(file);
  const t = makeBackend('2026-10-21T05:00:00Z', undefined, { db, ...(fetch ? { fetch } : {}) });
  cleanup.push(() => {
    try {
      db.close();
    } catch {
      // already closed by the test
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return { t, dir, file };
}

/** Realistic mixed history: catalog, purchase, opening stock, adjustment, sales, returns. */
async function history(t: TestBackend, sales = 6) {
  await signInAdmin(t);
  const product = productInput();
  await t.ok('saveProduct', product);
  const other = productInput({
    brandName: 'Coughex',
    barcodes: [{ code: '8964000000028', unitId: '' }],
  });
  other.barcodes = [{ code: '8964000000028', unitId: other.unitIds.box }];
  await t.ok('saveProduct', other);
  const supplier = await createSupplier(t);
  await t.ok('postPurchase', {
    requestId: randomUUID(),
    supplierId: supplier.id,
    supplierInvoiceNo: 'INV-1',
    invoiceDate: '2026-10-20',
    notes: '',
    lines: [
      {
        productId: product.id,
        unitId: product.unitIds.box,
        quantity: 3,
        batchNo: 'B-LATE',
        expiryDate: '2027-12-31',
        unitCostPaisa: 25_000,
      },
      {
        productId: other.id,
        unitId: other.unitIds.strip,
        quantity: 20,
        batchNo: 'C-1',
        expiryDate: '2027-09-30',
        unitCostPaisa: 2_000,
      },
    ],
  });
  const op = await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: product.id,
    unitId: product.unitIds.tab,
    quantity: 25,
    batchNo: 'B-EARLY',
    expiryDate: '2027-01-31',
    unitCostPaisa: 200,
    sourceNote: 'Shelf count',
  });
  await t.ok('postAdjustment', {
    requestId: randomUUID(),
    batchId: op.batchId,
    direction: 'decrease',
    unitId: product.unitIds.tab,
    quantity: 2,
    reasonCode: 'damaged',
    note: 'Crushed',
  });
  const saleIds: string[] = [];
  for (let i = 0; i < sales; i++) {
    const lines = [
      {
        productId: product.id,
        unitId: product.unitIds.strip,
        quantity: 1 + (i % 2),
        unitPricePaisa: 3_200,
      },
      { productId: other.id, unitId: other.unitIds.tab, quantity: 3, unitPricePaisa: 350 },
    ];
    const total = lines.reduce((s, l) => s + l.quantity * l.unitPricePaisa, 0);
    const sale = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines,
      payment: { method: 'cash', tenderedPaisa: total + 100 },
      expectedTotalPaisa: total,
    });
    saleIds.push(sale.id);
  }
  const lookup = await t.ok('getSaleForReturn', { saleId: saleIds[0]! });
  await t.ok('completeReturn', {
    returnId: randomUUID(),
    saleId: saleIds[0]!,
    kind: 'refund',
    reason: 'changed_mind',
    reasonNote: 'Not needed',
    lines: [
      {
        saleItemId: lookup.lines[0]!.saleItemId,
        quantity: 1,
        condition: 'sealed_intact',
        stockAction: 'quarantine',
        serialCodeIds: [],
      },
    ],
    expectedRefundPaisa: 3_200,
    authorization: { mode: 'self' },
    confirmed: true,
  });
  await t.ok('completeReturn', {
    returnId: randomUUID(),
    saleId: saleIds[0]!,
    kind: 'inventory_only',
    reason: 'wrong_item',
    reasonNote: 'Swapped',
    lines: [
      {
        saleItemId: lookup.lines[1]!.saleItemId,
        quantity: 1,
        condition: 'damaged',
        stockAction: 'dispose',
        serialCodeIds: [],
      },
    ],
    expectedRefundPaisa: 0,
    authorization: { mode: 'self' },
    confirmed: true,
  });
  return { product, other, saleIds };
}

async function pair(t: TestBackend, c: Awaited<ReturnType<typeof cloud>>) {
  const { code } = await c.service.createPairingCode();
  return t.ok('enrollSyncDevice', { apiUrl: c.url, pairingCode: code, deviceName: 'Checkout PC' });
}

async function drain(t: TestBackend) {
  for (let i = 0; i < 100; i++) {
    const s = await t.ok('syncNow');
    if (s.pendingEvents === 0 || s.phase !== 'idle') return s;
  }
  throw new Error('sync did not finish');
}

async function sell(t: TestBackend, productId: string, unitId: string) {
  return t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [{ productId, unitId, quantity: 1, unitPricePaisa: 350 }],
    payment: { method: 'cash', tenderedPaisa: 350 },
    expectedTotalPaisa: 350,
  });
}

describe.skipIf(!testDb)(
  'M3A cloud sync, end to end (real PostgreSQL + file-backed SQLite)',
  () => {
    it('pairs an existing installation, uploads all history once, preserves ids and numbers, and reconciles', async () => {
      const c = await cloud();
      const { t } = desktop();
      const { saleIds } = await history(t);
      const before = await t.ok('getSyncStatus');
      expect(before).toMatchObject({ phase: 'not_configured', connection: null });
      expect(before.pendingEvents).toBeGreaterThan(50);

      const paired = await pair(t, c);
      expect(paired).toMatchObject({
        connection: { apiUrl: c.url },
        credentialProtection: 'insecure_dev',
      });
      // The stored credential is not the token in clear text... (dev store: base64 marker)
      expect(
        String(
          (t.db.prepare('SELECT credential FROM sync_state').get() as { credential: string })
            .credential,
        ),
      ).toMatch(/^dev:/);

      const done = await drain(t);
      expect(done).toMatchObject({ phase: 'idle', pendingEvents: 0, lastError: null });
      expect(done.initialSync).toMatchObject({ complete: true });
      expect(done.ackedSeq).toBe(done.latestSeq);

      // Same ids, same receipt numbers, no duplicates.
      const local = t.db
        .prepare('SELECT id, receipt_no, total_paisa FROM sales ORDER BY receipt_seq')
        .all();
      const remote = (
        await c.db.pool.query(
          'SELECT id, receipt_no, total_paisa FROM store_sales ORDER BY receipt_seq',
        )
      ).rows;
      expect(remote).toEqual(local);
      expect(remote.map((r) => (r as { id: string }).id)).toEqual(saleIds);
      expect(await c.count('store_stock_movements')).toBe(
        (t.db.prepare('SELECT count(*) AS n FROM stock_movements').get() as { n: number }).n,
      );
      expect(await c.count('sync_events')).toBe(done.ackedSeq);
      // No credentials in the cloud.
      const users = JSON.stringify((await c.db.pool.query('SELECT * FROM store_users')).rows);
      expect(users).not.toMatch(/password|scrypt|owner"/);
      // Outbox domain events are marked sent once the cloud stored them.
      expect(
        t.db.prepare("SELECT count(*) AS n FROM outbox_events WHERE status = 'pending'").get(),
      ).toEqual({ n: 0 });

      const rec = await t.ok('reconcileSync');
      expect(rec.lastReconciliation).toMatchObject({
        matched: true,
        differences: [],
        cloudProblems: [],
      });
      expect((await c.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
        status: 'receiving',
        initialSyncComplete: true,
        lastReconciliation: { matched: true },
      });
    });

    it('M3B: owner dashboard figures from the synced history equal the desktop records', async () => {
      const c = await cloud();
      const { t } = desktop();
      await history(t, 7);
      await pair(t, c);
      await drain(t);
      const one = <T>(sql: string) => t.db.prepare(sql).get() as T;
      const local = {
        sales: one<{ n: number; g: number }>(
          'SELECT count(*) AS n, coalesce(sum(total_paisa), 0) AS g FROM sales',
        ),
        paid: one<{ p: number }>('SELECT coalesce(sum(amount_paisa), 0) AS p FROM payments').p,
        refunded: one<{ r: number }>('SELECT coalesce(sum(amount_paisa), 0) AS r FROM refunds').r,
        kinds: one<{ refund: number; inv: number }>(
          "SELECT sum(kind = 'refund') AS refund, sum(kind = 'inventory_only') AS inv FROM returns",
        ),
        stock: t.db
          .prepare(
            'SELECT product_id AS id, sum(quantity_base) AS q FROM stock_balances GROUP BY product_id',
          )
          .all() as Array<{ id: string; q: number }>,
        held: one<{ h: number }>('SELECT count(*) AS h FROM quarantine_lots').h,
      };
      const reports = new OwnerReports(c.db.pool, { now: () => new Date('2026-10-21T05:00:00Z') });
      const o = await reports.overview('2026-10-01', '2026-10-31');
      expect(o.freshness).toMatchObject({ status: 'receiving' });
      expect(o.problems).toEqual([]);
      expect(o.sales).toEqual({ count: local.sales.n, grossPaisa: local.sales.g });
      expect(o.returns).toMatchObject({
        refundCount: local.kinds.refund,
        inventoryOnlyCount: local.kinds.inv,
        refundedPaisa: local.refunded,
      });
      expect(o.netSalesPaisa).toBe(local.sales.g - local.refunded);
      expect(o.cash).toEqual({
        receivedPaisa: local.paid,
        refundedPaisa: local.refunded,
        netPaisa: local.paid - local.refunded,
      });
      expect(o.stock.quarantineHeldLots).toBeLessThanOrEqual(local.held);
      const products = await reports.products({ q: '', filter: 'all', page: 1, pageSize: 100 });
      for (const l of local.stock) {
        const r = products.items.find((p) => p.productId === l.id);
        expect(r?.onHandBase, l.id).toBe(l.q);
        expect(r!.sellableBase + r!.expiredBase).toBe(r!.onHandBase);
      }
    });

    it('sales continue while the cloud is unreachable; changes are sent later in order', async () => {
      let online = false;
      const { t } = desktop(async (url, init) => {
        if (!online) throw new TypeError('fetch failed');
        return fetch(url, init);
      });
      const c = await cloud();
      const { other } = await history(t, 2);
      online = true;
      await pair(t, c);
      await drain(t);
      online = false;
      // Offline: checkout works, the sync just reports offline.
      const sale = await sell(t, other.id, other.unitIds.tab);
      const off = await t.ok('syncNow');
      expect(off).toMatchObject({ phase: 'offline', lastErrorCode: 'offline' });
      expect(off.pendingEvents).toBeGreaterThan(0);
      expect(off.detail).toMatch(/Sales continue normally/);
      online = true;
      const back = await drain(t);
      expect(back).toMatchObject({ phase: 'idle', pendingEvents: 0, lastError: null });
      expect(
        (await c.db.pool.query('SELECT id FROM store_sales WHERE id = $1', [sale.id])).rowCount,
      ).toBe(1);
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
    });

    it('a lost response after the cloud stored a batch is retried without duplicating anything', async () => {
      let loseNext = 0;
      const { t } = desktop(async (url, init) => {
        const res = await fetch(url, init);
        if (url.endsWith('/batches') && loseNext > 0) {
          loseNext--;
          await res.text();
          throw new TypeError('socket hang up');
        }
        return res;
      });
      const c = await cloud();
      await history(t, 3);
      await pair(t, c);
      loseNext = 2;
      const first = await t.ok('syncNow');
      expect(first.phase).toBe('offline');
      expect(first.ackedSeq).toBe(0);
      expect(await c.count('sync_events')).toBeGreaterThan(0); // the cloud did store it
      await t.ok('syncNow');
      const done = await drain(t);
      expect(done.pendingEvents).toBe(0);
      expect(await c.count('sync_events')).toBe(done.ackedSeq);
      const dup = await c.db.pool.query<{ d: number }>(
        'SELECT coalesce(sum(duplicates), 0)::int AS d FROM sync_batches',
      );
      expect(dup.rows[0]!.d).toBeGreaterThan(0);
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
    });

    it('a cloud failure in the middle of ingestion stores nothing; the desktop retries and the cloud restarts cleanly', async () => {
      let crashAt: number | null = 40;
      const db = await freshDatabase();
      cleanup.push(db.drop);
      let c = await cloud((seq) => {
        if (seq === crashAt)
          throw Object.assign(new Error('terminating connection'), { code: '57P01' });
      }, db);
      const { t } = desktop();
      await history(t, 3);
      await pair(t, c);
      const failed = await t.ok('syncNow');
      expect(failed.phase).toBe('offline');
      expect(failed.ackedSeq).toBe(0);
      expect(await c.count('sync_events')).toBe(0);
      // The cloud process restarts (new server, same database), then sync resumes.
      await c.app.close();
      crashAt = null;
      c = await cloud(undefined, db);
      run(t, `UPDATE sync_state SET api_url = '${c.url}'`);
      const done = await drain(t);
      expect(done).toMatchObject({ pendingEvents: 0, phase: 'idle' });
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
    });

    it('a desktop killed before sending or after the cloud answered (before the local acknowledgement) loses and duplicates nothing', async () => {
      const c = await cloud();
      const { t, dir } = desktop();
      await history(t, 4);
      await pair(t, c);
      t.db.close();
      // Async spawn: the test's cloud server runs in this process and must keep answering.
      const syncChild = (mode: string) =>
        new Promise<{
          signal: NodeJS.Signals | null;
          status: number | null;
          stdout: string;
          stderr: string;
        }>((done, fail) => {
          const p = spawn(process.execPath, [
            '--import',
            TSX_IMPORT,
            child,
            join(dir, 'pharmapro.sqlite'),
            'sync',
            '{}',
            '{}',
            mode,
          ]);
          let stdout = '';
          let stderr = '';
          p.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
          p.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
          p.on('error', fail);
          p.on('close', (status, signal) => done({ signal, status, stdout, stderr }));
        });
      const first = await syncChild('kill-before-send');
      expect(killedBySelf(first), first.stderr + first.stdout).toBe(true);
      expect(await c.count('sync_events')).toBe(0);
      expect(killedBySelf(await syncChild('kill-after-response'))).toBe(true);
      const stored = await c.count('sync_events');
      expect(stored).toBeGreaterThan(0);
      const reopened = openLocalDatabase(join(dir, 'pharmapro.sqlite'));
      // The cloud stored the batch, but this computer never recorded the acknowledgement.
      expect(reopened.prepare('SELECT acked_seq FROM sync_state').get()).toEqual({ acked_seq: 0 });
      reopened.close();
      const out = JSON.parse((await syncChild('none')).stdout) as {
        ok: boolean;
        pending: number;
        acked: number;
      };
      expect(out).toMatchObject({ ok: true, pending: 0 });
      expect(await c.count('sync_events')).toBe(out.acked);
      const dup = await c.db.pool.query<{ d: number }>(
        'SELECT coalesce(sum(duplicates), 0)::int AS d FROM sync_batches',
      );
      expect(dup.rows[0]!.d).toBeGreaterThan(0);
    });

    it('two processes uploading the same journal at the same time store every event once', async () => {
      const c = await cloud();
      const { t, dir } = desktop();
      await history(t, 6);
      await pair(t, c);
      const latest = (
        t.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal'").get() as {
          seq: number;
        }
      ).seq;
      t.db.close();
      const run2 = () =>
        new Promise<string>((done, fail) => {
          const p = spawn(process.execPath, [
            '--import',
            TSX_IMPORT,
            child,
            join(dir, 'pharmapro.sqlite'),
            'sync',
            '{}',
            '{}',
            'none',
          ]);
          let out = '';
          p.stdout.on('data', (d: Buffer) => (out += d.toString()));
          p.on('error', fail);
          p.on('close', () => done(out));
        });
      await Promise.all([run2(), run2()]);
      expect(await c.count('sync_events')).toBe(latest);
      const ev = await c.db.pool.query<{ n: number }>(
        'SELECT count(DISTINCT seq)::int AS n FROM sync_events',
      );
      expect(ev.rows[0]!.n).toBe(latest);
    });

    it('stops (never re-sends over history) when the cloud was restored from an older backup', async () => {
      const c = await cloud();
      const { t } = desktop();
      const { other } = await history(t, 2);
      await pair(t, c);
      const synced = await drain(t);
      // Simulate an operator restoring an older cloud backup: the last 10 events are gone.
      await c.db.pool.query('ALTER TABLE sync_events DISABLE TRIGGER sync_events_no_change');
      await c.db.pool.query('DELETE FROM sync_events WHERE seq > $1', [synced.ackedSeq! - 10]);
      await c.db.pool.query('UPDATE sync_installation SET accepted_through_seq = $1', [
        synced.ackedSeq! - 10,
      ]);
      await c.db.pool.query('ALTER TABLE sync_events ENABLE TRIGGER sync_events_no_change');
      await sell(t, other.id, other.unitIds.tab);
      const s = await t.ok('syncNow');
      expect(s).toMatchObject({
        phase: 'error',
        lastErrorCode: 'cloud_behind',
        nextAttemptAt: null,
      });
      expect(s.lastError).toMatch(/Send lost changes again/);
      // Nothing on this computer was changed or lost.
      expect(s.ackedSeq).toBe(synced.ackedSeq);
      expect(s.pendingEvents).toBeGreaterThan(0);
    });

    it('a protocol/spec mismatch keeps the changes on this computer and shows a clear error', async () => {
      const c = await cloud();
      const { t } = desktop(async (url, init) => {
        if (url.endsWith('/batches') && typeof init.body === 'string')
          return fetch(url, {
            ...init,
            body: init.body.replace('"specVersion":1', '"specVersion":99'),
          });
        return fetch(url, init);
      });
      await history(t, 1);
      await pair(t, c);
      const s = await t.ok('syncNow');
      expect(s).toMatchObject({
        phase: 'error',
        lastErrorCode: 'unsupported_version',
        ackedSeq: 0,
      });
      expect(s.pendingEvents).toBe(s.latestSeq);
      expect(await c.count('sync_events')).toBe(0);
      // Checkout is unaffected.
      expect((await t.ok('listSales', {})).total).toBe(1);
    });

    it('revocation stops sync at once; local work continues; re-pairing continues the same history', async () => {
      const c = await cloud();
      const { t } = desktop();
      const { other } = await history(t, 2);
      await pair(t, c);
      await drain(t);
      await c.service.revoke('active');
      await sell(t, other.id, other.unitIds.tab);
      const s = await t.ok('syncNow');
      expect(s).toMatchObject({ phase: 'revoked', lastErrorCode: 'revoked', nextAttemptAt: null });
      expect(s.pendingEvents).toBeGreaterThan(0);
      await t.ok('disconnectSync', { confirm: true });
      await pair(t, c);
      const done = await drain(t);
      expect(done.pendingEvents).toBe(0);
      expect(await c.count('sync_events')).toBe(done.ackedSeq);
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
      expect(
        t.db
          .prepare(
            "SELECT count(*) AS n FROM audit_log WHERE action IN ('sync.paired', 'sync.disconnected')",
          )
          .get(),
      ).toEqual({ n: 3 });
    });

    it('rotates the device credential without interrupting sync', async () => {
      const c = await cloud();
      const { t } = desktop();
      await history(t, 1);
      await pair(t, c);
      const before = (
        t.db.prepare('SELECT credential FROM sync_state').get() as { credential: string }
      ).credential;
      await t.ok('rotateSyncCredential');
      const after = t.db.prepare('SELECT credential, pending_credential FROM sync_state').get() as {
        credential: string;
        pending_credential: string | null;
      };
      expect(after.credential).not.toBe(before);
      expect(after.pending_credential).toBeNull();
      expect((await drain(t)).pendingEvents).toBe(0);
      expect(
        (await c.db.pool.query('SELECT rotated_at IS NOT NULL AS r FROM sync_devices')).rows[0],
      ).toEqual({ r: true });
    });

    it('a credential that cannot be decrypted (database copied to another user/PC) stops sync with a clear message', async () => {
      const c = await cloud();
      const { t } = desktop();
      await history(t, 1);
      await pair(t, c);
      t.db.exec("UPDATE sync_state SET credential = 'os:AAAA'");
      const s = await t.ok('syncNow');
      expect(s).toMatchObject({ phase: 'error', lastErrorCode: 'unauthorized', ackedSeq: 0 });
      expect(s.lastError).toMatch(/cannot read the stored sync credential/);
      expect(await c.count('sync_events')).toBe(0);
    });

    it('refuses plain http to a remote host and pairing codes it cannot verify', async () => {
      const c = await cloud();
      const { t } = desktop();
      await signInAdmin(t);
      expect(
        await t.call('enrollSyncDevice', {
          apiUrl: 'http://cloud.example.com',
          pairingCode: 'ABCD-EFGH-JKLM',
          deviceName: 'PC',
        }),
      ).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION', fieldErrors: { apiUrl: expect.stringContaining('https') } },
      });
      expect(
        await t.call('enrollSyncDevice', {
          apiUrl: c.url,
          pairingCode: 'ABCD-EFGH-JKLM',
          deviceName: 'PC',
        }),
      ).toMatchObject({ ok: false, error: { fieldErrors: { pairingCode: expect.any(String) } } });
      expect((await t.ok('getSyncStatus')).connection).toBeNull();
    });

    it('detects a cloud that disagrees with this computer', async () => {
      const c = await cloud();
      const { t } = desktop();
      await history(t, 2);
      await pair(t, c);
      await drain(t);
      await c.db.pool.query(
        'UPDATE store_sales SET total_paisa = total_paisa + 1 WHERE receipt_seq = 1',
      );
      const rec = (await t.ok('reconcileSync')).lastReconciliation!;
      expect(rec.matched).toBe(false);
      expect(rec.differences.join(' ')).toMatch(/sales.total_paisa/);
      expect(rec.cloudProblems.join(' ')).toMatch(/payments do not equal the total/);
      expect((await c.app.inject({ method: 'GET', url: '/sync/v1/status' })).json()).toMatchObject({
        status: 'inconsistent',
      });
    });

    it('uploads a multi-day offline backlog in bounded batches and reconciles', async () => {
      const c = await cloud();
      const { t } = desktop();
      const { other } = await history(t, 1);
      for (let day = 0; day < 4; day++) {
        t.setNow(`2026-10-${22 + day}T05:00:00Z`);
        for (let i = 0; i < 40; i++) await sell(t, other.id, other.unitIds.tab);
      }
      await pair(t, c);
      const started = performance.now();
      const done = await drain(t);
      const ms = performance.now() - started;
      expect(done.pendingEvents).toBe(0);
      const batches = await c.db.pool.query<{ n: number; max: number }>(
        'SELECT count(*)::int AS n, max(last_seq - first_seq + 1)::int AS max FROM sync_batches',
      );
      expect(batches.rows[0]!.max).toBeLessThanOrEqual(500);
      expect(batches.rows[0]!.n).toBeGreaterThan(1);
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
      console.info(
        `[sync perf] ${done.ackedSeq} events in ${Math.round(ms)} ms (${Math.round((done.ackedSeq! / ms) * 1000)} events/s)`,
      );
    });
  },
);

describe.skipIf(!testDb)('M4B sync batches never split a sale (real PostgreSQL)', () => {
  it(
    'every uploaded batch holds each sale with all its lines and payments',
    { timeout: 120_000 },
    async () => {
      const batches: Array<
        Array<{ table: string; key: string; data: Record<string, unknown> | null }>
      > = [];
      const { t } = desktop(async (url, init) => {
        if (url.endsWith('/batches'))
          batches.push((JSON.parse(String(init.body)) as { events: never[] }).events);
        return fetch(url, init);
      });
      const c = await cloud();
      const { other } = await history(t, 10);
      // Well over one 500-event batch of live changes.
      for (let i = 0; i < 60; i++) await sell(t, other.id, other.unitIds.tab);
      await pair(t, c);
      await drain(t);
      expect(batches.length).toBeGreaterThan(1);
      for (const events of batches) {
        for (const e of events.filter((x) => x.table === 'sales')) {
          const lines = events.filter(
            (x) => x.table === 'sale_items' && x.data?.['sale_id'] === e.key,
          );
          const paid = events.filter(
            (x) => x.table === 'payments' && x.data?.['sale_id'] === e.key,
          );
          expect(lines.length, `sale ${e.key}`).toBe(Number(e.data?.['line_count']));
          expect(paid.length, `sale ${e.key}`).toBe(1);
        }
      }
      expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
    },
  );
});

describe.skipIf(!testDb)('M4B Q-66 dry-run recovery report (real PostgreSQL)', () => {
  const journal = (t: TestBackend) =>
    (
      t.db
        .prepare(
          'SELECT seq, event_id AS eventId, table_name AS "table" FROM sync_journal ORDER BY seq',
        )
        .all() as Array<{ seq: number; eventId: string; table: string }>
    ).map((e) => ({ ...e, seq: Number(e.seq) }));
  const installation = (t: TestBackend) =>
    (t.db.prepare('SELECT installation_id AS id FROM sync_state').get() as { id: string }).id;

  it('lists exactly the receipts the cloud holds beyond an older backup, never allows activation, and detects divergence', async () => {
    const c = await cloud();
    const { t, dir } = desktop();
    const { other } = await history(t, 2);
    await pair(t, c);
    await drain(t);
    const atBackup = journal(t); // what a backup taken now would hold
    const backupFile = join(dir, 'backup.sqlite');
    t.db.exec(`VACUUM INTO '${backupFile}'`);
    expect((await recoveryReport(c.db.pool, installation(t), atBackup)).verdict).toBe(
      'same_history',
    );
    const later = [];
    for (let i = 0; i < 3; i++) later.push(await sell(t, other.id, other.unitIds.tab));
    await drain(t);
    const r = await recoveryReport(c.db.pool, installation(t), atBackup);
    expect(r.verdict).toBe('cloud_has_newer_records');
    expect(r.activationAllowed).toBe(false);
    expect(r.cloudOnly.sales.map((s) => s.receiptNo).sort()).toEqual(
      later.map((s) => s.receiptNo).sort(),
    );
    expect(r.cloudOnly.salesTotalPaisa).toBe(later.reduce((a, s) => a + s.totalPaisa, 0));
    expect(r.cloudOnly.paymentsPaisa).toBe(r.cloudOnly.salesTotalPaisa);
    expect(r.compared.matched).toBe(atBackup.length);
    // Another installation wrote different events under the same sequence numbers.
    const forged = atBackup.map((e, i) => (i === 5 ? { ...e, eventId: 'f'.repeat(32) } : e));
    const d = await recoveryReport(c.db.pool, installation(t), forged);
    expect(d.verdict).toBe('histories_diverged');
    expect(d.divergedAt?.seq).toBe(atBackup[5]!.seq);
    // The operator script gives the same answer from the backup FILE (a real tsx process).
    const out = spawnSync(
      process.execPath,
      ['--import', TSX_IMPORT, 'scripts/recovery/compare-backup.ts', backupFile],
      {
        cwd: resolve(import.meta.dirname, '../../../../..'),
        env: { ...process.env, DATABASE_URL: c.db.url },
        encoding: 'utf8',
      },
    );
    expect(out.error).toBeUndefined();
    expect(out.status, out.stderr).toBe(2); // the cloud is ahead of this backup
    const parsed = JSON.parse(out.stdout.slice(out.stdout.indexOf('{'))) as {
      verdict: string;
      recovery: { verdict: string; cloudOnly: { sales: unknown[] } };
    };
    expect(parsed.verdict).toBe('cloud_ahead_of_backup');
    expect(parsed.recovery.verdict).toBe('cloud_has_newer_records');
    expect(parsed.recovery.cloudOnly.sales).toHaveLength(3);
    // The report changed nothing in the cloud.
    expect((await t.ok('reconcileSync')).lastReconciliation?.matched).toBe(true);
  });
});

describe.skipIf(!testDb)(
  'M4A cloud database restored to an earlier point (real PostgreSQL)',
  () => {
    /** A cloud API on a given database URL (own pool), listening on a fresh port. */
    async function apiOn(url: string) {
      const pool = createPool(url);
      const app = await buildApp({ config: loadConfig({ NODE_ENV: 'test' }), pool });
      await app.listen({ host: '127.0.0.1', port: 0 });
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      return {
        base,
        close: async () => {
          await app.close();
          await pool.end();
        },
      };
    }
    async function admin(sql: string) {
      const c = createPool(testDb!);
      try {
        await c.query(sql);
      } finally {
        await c.end();
      }
    }

    async function scenario(options: { ageBeforeRestore?: boolean } = {}) {
      const db = await freshDatabase();
      const name = new URL(db.url).pathname.slice(1);
      await db.pool.end();
      const snap = `${name}_pitr`;
      const snapUrl = Object.assign(new URL(db.url), { pathname: `/${snap}` }).toString();
      cleanup.push(async () => {
        await admin(`DROP DATABASE IF EXISTS ${snap} WITH (FORCE)`);
        await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      });
      const { t } = desktop();
      const { other } = await history(t, 3);
      // 1. Paired and synced; the cloud provider takes its backup here.
      let api = await apiOn(db.url);
      const pairingPool = createPool(db.url);
      const { code } = await new SyncService(pairingPool).createPairingCode();
      await pairingPool.end();
      await t.ok('enrollSyncDevice', {
        apiUrl: api.base,
        pairingCode: code,
        deviceName: 'Checkout PC',
      });
      await drain(t);
      await api.close();
      await admin(`CREATE DATABASE ${snap} TEMPLATE ${name}`);
      // 2. More sales reach the cloud after its backup.
      api = await apiOn(db.url);
      t.db.prepare('UPDATE sync_state SET api_url = ?').run(api.base);
      for (let i = 0; i < 4; i++) await sell(t, other.id, other.unitIds.tab);
      let before = await drain(t);
      if (options.ageBeforeRestore) {
        // 31 days later: one more sale and sync; pruning moves every older confirmed event into
        // the local archive (Q-67), so the journal alone could no longer repair the cloud.
        // Journal rows are stamped by SQLite's own clock (the real date), so "31 days later" is
        // measured from whichever is later: the test's start date or today.
        const start = Math.max(Date.parse('2026-10-21T05:00:00Z'), Date.now());
        t.setNow(new Date(start + 31 * 86_400_000).toISOString());
        await sell(t, other.id, other.unitIds.tab);
        before = await drain(t);
      }
      await api.close();
      // 3. The provider restores the backup (point in time before step 2).
      api = await apiOn(snapUrl);
      cleanup.push(() => api.close());
      t.db.prepare('UPDATE sync_state SET api_url = ?').run(api.base);
      await sell(t, other.id, other.unitIds.tab);
      return { t, snapUrl, before };
    }

    it(
      'detects the rollback, then an administrator resends the lost changes unchanged and the cloud matches again',
      { timeout: 60_000 },
      async () => {
        const { t, snapUrl, before } = await scenario();
        const stopped = await t.ok('syncNow');
        expect(stopped).toMatchObject({ phase: 'error', lastErrorCode: 'cloud_behind' });
        expect(stopped.detail).toMatch(/Send lost changes again/);
        // Wrong password: refused, nothing changes.
        const wrong = await t.call('resendToCloud', { password: 'nope', confirm: true });
        expect(wrong.ok).toBe(false);
        expect((await t.ok('getSyncStatus')).ackedSeq).toBe(before.ackedSeq);
        const resent = await t.ok('resendToCloud', { password: 'correct horse', confirm: true });
        expect(resent.ackedSeq).toBeLessThan(before.ackedSeq!);
        const done = await drain(t);
        expect(done).toMatchObject({ pendingEvents: 0, lastError: null });
        expect((await t.ok('reconcileSync')).lastReconciliation).toMatchObject({
          matched: true,
          differences: [],
        });
        const pool = createPoolOnce(snapUrl, cleanup);
        const remote = (
          await pool.query('SELECT id FROM store_sales ORDER BY receipt_seq')
        ).rows.map((r) => (r as { id: string }).id);
        const local = (
          t.db.prepare('SELECT id FROM sales ORDER BY receipt_seq').all() as Array<{ id: string }>
        ).map((r) => r.id);
        expect(remote).toEqual(local); // no duplicates, nothing missing
        const audit = t.db
          .prepare("SELECT summary FROM audit_log WHERE action = 'sync.resend_authorised'")
          .all();
        expect(audit).toHaveLength(1);
      },
    );

    it(
      'Q-67: beyond 30 days the original events come back from the local archive; the cloud matches again',
      { timeout: 60_000 },
      async () => {
        const { t, snapUrl, before } = await scenario({ ageBeforeRestore: true });
        const archived = t.db
          .prepare('SELECT sum(event_count) AS n FROM sync_journal_archive')
          .get() as { n: number };
        expect(archived.n).toBeGreaterThan(0);
        const pool = createPoolOnce(snapUrl, cleanup);
        const cloudHas = Number(
          (
            (await pool.query('SELECT accepted_through_seq AS n FROM sync_installation'))
              .rows[0] as {
              n: number;
            }
          ).n,
        );
        // The journal alone no longer holds what the cloud lost.
        const inJournal = t.db
          .prepare('SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND seq <= ?')
          .get(cloudHas, before.ackedSeq) as { n: number };
        expect(inJournal.n).toBeLessThan(before.ackedSeq! - cloudHas);
        expect((await t.ok('syncNow')).lastErrorCode).toBe('cloud_behind');
        await t.ok('resendToCloud', { password: 'correct horse', confirm: true });
        expect(await drain(t)).toMatchObject({ pendingEvents: 0, lastError: null });
        expect((await t.ok('reconcileSync')).lastReconciliation).toMatchObject({
          matched: true,
          differences: [],
        });
        const remote = (
          await pool.query('SELECT id FROM store_sales ORDER BY receipt_seq')
        ).rows.map((r) => (r as { id: string }).id);
        const local = (
          t.db.prepare('SELECT id FROM sales ORDER BY receipt_seq').all() as Array<{ id: string }>
        ).map((r) => r.id);
        expect(remote).toEqual(local);
        const audit = t.db
          .prepare("SELECT summary FROM audit_log WHERE action = 'sync.resend_authorised'")
          .get() as { summary: string };
        expect(audit.summary).toMatch(/restored from the local archive/);
        expect(() => t.db.exec('DELETE FROM sync_journal_archive')).toThrow(/append-only/);
      },
    );

    /** A sale of two lines followed at once by a cash refund of one unit of the first line. */
    async function saleWithRefund(t: TestBackend, productId: string, tab: string, strip: string) {
      const lines = [
        { productId, unitId: tab, quantity: 2, unitPricePaisa: 350 },
        { productId, unitId: strip, quantity: 1, unitPricePaisa: 3_200 },
      ];
      const sale = await t.ok('completeSale', {
        saleId: randomUUID(),
        lines,
        payment: { method: 'cash', tenderedPaisa: 3_900 },
        expectedTotalPaisa: 3_900,
      });
      const lookup = await t.ok('getSaleForReturn', { saleId: sale.id });
      await t.ok('completeReturn', {
        returnId: randomUUID(),
        saleId: sale.id,
        kind: 'refund',
        reason: 'changed_mind',
        reasonNote: 'Not needed',
        lines: [
          {
            saleItemId: lookup.lines[0]!.saleItemId,
            quantity: 1,
            condition: 'sealed_intact',
            stockAction: 'quarantine',
            serialCodeIds: [],
          },
        ],
        expectedRefundPaisa: 350,
        authorization: { mode: 'self' },
        confirmed: true,
      });
    }

    /**
     * Q-67 over a long history: the cloud's backup is taken on day 0, then the pharmacy trades for
     * 75 more days (sales and refunds, synced every few days, so pruning archives several separate
     * ranges), then the provider restores day 0. The cloud lost 75 days, most of them no longer
     * in the live journal.
     */
    async function longScenario() {
      // The sync triggers stamp new events with SQLite's clock. Advance that clock with
      // the simulated sales so a 75-day history isn't recorded in one real-world minute.
      let now = '2026-10-21T05:00:00.000Z';
      const db = await freshDatabase();
      const name = new URL(db.url).pathname.slice(1);
      await db.pool.end();
      const snap = `${name}_pitr`;
      const snapUrl = Object.assign(new URL(db.url), { pathname: `/${snap}` }).toString();
      cleanup.push(async () => {
        await admin(`DROP DATABASE IF EXISTS ${snap} WITH (FORCE)`);
        await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      });
      const { t } = desktop();
      t.db.function('strftime', (format, source) => {
        if (format !== '%Y-%m-%dT%H:%M:%fZ' || source !== 'now')
          throw new Error('Unexpected timestamp expression in the sync fixture.');
        return now;
      });
      const { other } = await history(t, 3);
      let api = await apiOn(db.url);
      const pairingPool = createPool(db.url);
      const { code } = await new SyncService(pairingPool).createPairingCode();
      await pairingPool.end();
      await t.ok('enrollSyncDevice', { apiUrl: api.base, pairingCode: code, deviceName: 'PC' });
      await drain(t);
      await api.close();
      await admin(`CREATE DATABASE ${snap} TEMPLATE ${name}`);
      api = await apiOn(db.url);
      t.db.prepare('UPDATE sync_state SET api_url = ?').run(api.base);
      const day0 = Date.parse(now);
      for (const d of [3, 12, 24, 33, 41, 52, 60, 68, 75]) {
        now = new Date(day0 + d * 86_400_000).toISOString();
        t.setNow(now);
        await sell(t, other.id, other.unitIds.tab);
        await saleWithRefund(t, other.id, other.unitIds.tab, other.unitIds.strip);
        await drain(t);
      }
      const before = await t.ok('getSyncStatus');
      await api.close();
      api = await apiOn(snapUrl);
      cleanup.push(() => api.close());
      t.db.prepare('UPDATE sync_state SET api_url = ?').run(api.base);
      await sell(t, other.id, other.unitIds.tab); // the pharmacy keeps selling
      expect((await t.ok('syncNow')).lastErrorCode).toBe('cloud_behind');
      const cloud = createPoolOnce(snapUrl, cleanup);
      return { t, cloud, before };
    }
    const journalCount = (t: TestBackend) =>
      (t.db.prepare('SELECT count(*) AS n FROM sync_journal').get() as { n: number }).n;
    const archives = (t: TestBackend) =>
      t.db
        .prepare(
          'SELECT id, from_seq, to_seq, event_count FROM sync_journal_archive ORDER BY from_seq',
        )
        .all() as Array<{ id: number; from_seq: number; to_seq: number; event_count: number }>;
    /** Simulates damage below the application (disk, manual edit): the triggers are bypassed. */
    function tamper(t: TestBackend, sql: string, ...args: unknown[]) {
      t.db.exec(
        'DROP TRIGGER sync_journal_archive_no_update; DROP TRIGGER sync_journal_archive_no_delete;',
      );
      t.db.prepare(sql).run(...(args as never[]));
    }
    async function expectRefusedUnchanged(
      t: TestBackend,
      before: { ackedSeq: number | null },
      message: RegExp,
    ) {
      const journal = journalCount(t);
      const r = await t.call('resendToCloud', { password: 'correct horse', confirm: true });
      expect(r.ok === false && r.error.code).toBe('BLOCKED');
      expect(r.ok === false && r.error.message).toMatch(message);
      expect(journalCount(t)).toBe(journal); // nothing half-restored (one transaction)
      expect((await t.ok('getSyncStatus')).ackedSeq).toBe(before.ackedSeq);
    }

    it(
      'Q-67 long history: 75 days of sales and refunds come back from several archives; every sale and return is whole and the money reconciles',
      { timeout: 180_000 },
      async () => {
        const { t, cloud, before } = await longScenario();
        const ranges = archives(t);
        expect(ranges.length).toBeGreaterThanOrEqual(3); // pruned on several different days
        const cloudHas = Number(
          (
            (await cloud.query('SELECT accepted_through_seq AS n FROM sync_installation'))
              .rows[0] as { n: number }
          ).n,
        );
        const lost = before.ackedSeq! - cloudHas;
        const inJournal = (
          t.db
            .prepare('SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND seq <= ?')
            .get(cloudHas, before.ackedSeq) as { n: number }
        ).n;
        expect(inJournal).toBeLessThan(lost / 2); // most of what the cloud lost is archive-only
        // A duplicated archive entry (e.g. written twice) is harmless: same events, same ids.
        const first = ranges.find((r) => r.to_seq > cloudHas)!;
        t.db
          .prepare(
            'INSERT INTO sync_journal_archive (from_seq, to_seq, event_count, sha256, payload, archived_at) SELECT from_seq, to_seq, event_count, sha256, payload, archived_at FROM sync_journal_archive WHERE id = ?',
          )
          .run(first.id);
        await t.ok('resendToCloud', { password: 'correct horse', confirm: true });
        expect(await drain(t)).toMatchObject({ pendingEvents: 0, lastError: null });
        expect((await t.ok('reconcileSync')).lastReconciliation).toMatchObject({
          matched: true,
          differences: [],
        });
        // Exactly once: a second resend has nothing to do.
        const again = await t.call('resendToCloud', { password: 'correct horse', confirm: true });
        expect(again.ok === false && again.error.code).toBe('CONFLICT');
        // Every sale and return is whole on both sides (lines, payments, refunds), no duplicates.
        const localSales = t.db
          .prepare(
            `SELECT s.id, s.total_paisa AS total, (SELECT count(*) FROM sale_items i WHERE i.sale_id = s.id) AS lines,
                    (SELECT coalesce(sum(p.amount_paisa), 0) FROM payments p WHERE p.sale_id = s.id) AS paid
               FROM sales s ORDER BY s.receipt_seq`,
          )
          .all();
        const cloudSales = (
          await cloud.query(
            `SELECT s.id, s.total_paisa AS total, (SELECT count(*) FROM store_sale_items i WHERE i.sale_id = s.id)::int AS lines,
                    (SELECT coalesce(sum(p.amount_paisa), 0) FROM store_payments p WHERE p.sale_id = s.id)::bigint AS paid
               FROM store_sales s ORDER BY s.receipt_seq`,
          )
        ).rows;
        expect(cloudSales).toEqual(localSales.map((r) => ({ ...(r as object) })));
        expect(localSales.length).toBe(3 + 2 * 9 + 1);
        const localReturns = t.db
          .prepare(
            `SELECT r.id, r.refund_paisa AS refund, (SELECT count(*) FROM return_items i WHERE i.return_id = r.id) AS lines
               FROM returns r ORDER BY r.id`,
          )
          .all();
        const cloudReturns = (
          await cloud.query(
            `SELECT r.id, r.refund_paisa AS refund, (SELECT count(*) FROM store_return_items i WHERE i.return_id = r.id)::int AS lines
               FROM store_returns r ORDER BY r.id`,
          )
        ).rows;
        expect(cloudReturns).toEqual(localReturns.map((r) => ({ ...(r as object) })));
        expect(localReturns.length).toBe(2 + 9);
        // Money: sales, payments and refunds total the same on both sides.
        const money = (rows: Array<Record<string, unknown>>, k: string) =>
          rows.reduce((s, r) => s + Number(r[k]), 0);
        expect(money(cloudSales, 'total')).toBe(money(localSales as never, 'total'));
        expect(money(cloudSales, 'paid')).toBe(money(localSales as never, 'paid'));
        expect(money(cloudReturns, 'refund')).toBe(money(localReturns as never, 'refund'));
      },
    );

    it(
      'Q-67 fails closed on a damaged, inconsistent or incomplete archive and changes nothing',
      { timeout: 180_000 },
      async () => {
        const { t, before } = await longScenario();
        const ranges = archives(t);
        const last = ranges.at(-1)!;
        // 1. Damaged bytes (checksum no longer matches). The LAST range is damaged, so earlier
        //    ranges were already restored inside the transaction: all of it must roll back.
        const saved = t.db
          .prepare('SELECT payload FROM sync_journal_archive WHERE id = ?')
          .get(last.id) as {
          payload: Uint8Array;
        };
        const flipped = Buffer.from(saved.payload);
        flipped[flipped.length - 5]! ^= 0xff;
        tamper(t, 'UPDATE sync_journal_archive SET payload = ? WHERE id = ?', flipped, last.id);
        await expectRefusedUnchanged(t, before, /archive of sent changes .* is damaged/);
        // 2. Checksum recomputed, but an event repeated in place of another (or ids changed).
        const rows = JSON.parse(gunzipSync(Buffer.from(saved.payload)).toString('utf8')) as Array<
          Record<string, unknown>
        >;
        for (const bad of [
          rows.map((r, i) => (i === 1 ? { ...rows[0]! } : r)), // duplicate event, one missing
          rows.map((r, i) => (i === 0 ? { ...r, event_id: rows[1]!.event_id } : r)), // repeated id
          rows.slice(1), // one event dropped
        ]) {
          const payload = gzipSync(Buffer.from(JSON.stringify(bad)));
          t.db
            .prepare('UPDATE sync_journal_archive SET payload = ?, sha256 = ? WHERE id = ?')
            .run(payload, createHash('sha256').update(payload).digest('hex'), last.id);
          await expectRefusedUnchanged(t, before, /inconsistent/);
        }
        // 3. Incomplete: an archived range is missing altogether (e.g. history pruned before M4B).
        t.db
          .prepare('UPDATE sync_journal_archive SET payload = ?, sha256 = ? WHERE id = ?')
          .run(
            Buffer.from(saved.payload),
            createHash('sha256').update(Buffer.from(saved.payload)).digest('hex'),
            last.id,
          );
        const middle = ranges[Math.floor(ranges.length / 2)]!;
        t.db.prepare('DELETE FROM sync_journal_archive WHERE id = ?').run(middle.id);
        await expectRefusedUnchanged(t, before, /not in its archive/);
        // Nothing was invented: the cloud still stops honestly and local sales continue.
        expect((await t.ok('syncNow')).lastErrorCode).toBe('cloud_behind');
      },
    );

    it(
      'refuses to resend when this computer already removed some of the lost changes (beyond 30 days)',
      { timeout: 60_000 },
      async () => {
        const { t, before } = await scenario();
        await t.ok('syncNow');
        // What 30-day pruning would have removed: the oldest acknowledged events.
        t.db.prepare('DELETE FROM sync_journal WHERE seq <= ?').run(before.ackedSeq! - 1);
        const r = await t.call('resendToCloud', { password: 'correct horse', confirm: true });
        expect(r.ok === false && r.error.code).toBe('BLOCKED');
        expect(r.ok === false && r.error.message).toMatch(/already removed from this computer/);
        expect((await t.ok('getSyncStatus')).ackedSeq).toBe(before.ackedSeq);
        // The database itself refuses a rewind over the gap, even if armed.
        expect(() =>
          t.db.exec(
            'BEGIN; UPDATE sync_state SET rewind_to = 0; UPDATE sync_state SET acked_seq = 0; COMMIT;',
          ),
        ).toThrow(/only move forward/);
        t.db.exec('ROLLBACK');
      },
    );
  },
);

/** A pool closed by the test cleanup. */
function createPoolOnce(url: string, list: Array<() => Promise<void> | void>) {
  const pool = createPool(url);
  list.push(() => pool.end());
  return pool;
}

function run(t: TestBackend, sql: string) {
  t.db.exec(sql);
}
