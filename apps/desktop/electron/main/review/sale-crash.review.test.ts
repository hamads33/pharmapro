/**
 * M2A: sales under real process kills and real concurrent processes (PRD invariant 10, A-09).
 * A child process completes a sale through the real service on a database FILE and is SIGKILLed
 * at chosen points; or two processes complete sales at the same moment. The parent reopens the
 * file through the normal startup path and checks nothing is partial, lost or doubled.
 */
import { spawn, spawnSync } from 'node:child_process';
import { pinClockHighWater } from '../test/fixtures';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initLocalDatabase } from '../db/local-database';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import type { LocalDatabase } from '../db/sqlite';
import { createBackend } from '../handlers';
import { dispatch } from '../ipc';
import { getDeviceStatus } from '../services/devices';
import { getSyncStatus } from '../services/sync';
import {
  SIMULATED_PRINTER_NAME,
  SimulatedPrinterDriver,
} from '../services/printing/simulated-driver';
import { killedBySelf, TSX_IMPORT } from './child-process';

const child = resolve(import.meta.dirname, 'sale-child.ts');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const NOW = new Date('2026-10-21T05:00:00Z');
function backendFor(db: LocalDatabase) {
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
    databaseStatus: () => ({ state: 'error', path: null, message: 'n/a' }),
    deviceStatus: getDeviceStatus,
    syncStatus: () => getSyncStatus(db),
    printerDriver: new SimulatedPrinterDriver(),
    now: () => NOW,
    scrypt: { N: 1024, r: 8, p: 1 },
  });
  return async (method: string, input?: unknown) => {
    const r = await dispatch(
      method as never,
      input === undefined ? [] : [input],
      backend.handlers,
      {
        sessions: backend.sessions,
        now: () => NOW,
      },
    );
    if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
    return r.data as Record<string, unknown> & { id: string };
  };
}

/** A database FILE with an admin, one product and two batches (A: 30, B: 50 tablets). */
async function prepare() {
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-sale-crash-'));
  dirs.push(dir);
  const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
  pinClockHighWater(handle.db!, '2026-10-21T05:00:00Z');
  const call = backendFor(handle.db!);
  const admin = await call('setupFirstAdmin', {
    username: 'owner',
    displayName: 'Owner',
    password: 'password-1',
    confirmPassword: 'password-1',
  });
  const unitTab = randomUUID();
  const product = await call('saveProduct', {
    id: randomUUID(),
    brandName: 'Crashol',
    strength: '1 mg',
    dosageForm: 'Tablet',
    genericName: '',
    manufacturer: '',
    sku: '',
    baseUnitPlural: 'tablets',
    units: [
      { id: unitTab, label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 100, isSellable: true },
    ],
    defaultUnitId: unitTab,
    barcodes: [],
    lowStockThresholdBase: null,
    isActive: true,
  });
  for (const [batchNo, expiryDate, quantity] of [
    ['A', '2027-01-31', 30],
    ['B', '2027-06-30', 50],
  ] as const)
    await call('recordOpeningStock', {
      requestId: randomUUID(),
      productId: product.id,
      unitId: unitTab,
      quantity,
      batchNo,
      expiryDate,
      unitCostPaisa: 50,
      sourceNote: 'count',
    });
  handle.close();
  const saleInput = (quantity: number) => ({
    saleId: randomUUID(),
    lines: [
      {
        productId: product.id,
        unitId: unitTab,
        quantity,
        unitPricePaisa: 100,
        pinnedBatchId: null,
        packs: [],
      },
    ],
    payment: { method: 'cash', tenderedPaisa: quantity * 100 },
    expectedTotalPaisa: quantity * 100,
  });
  return { dir, admin, saleInput, productId: product.id, unitTab };
}

const args = (dir: string, op: string, input: unknown, actor: unknown, mode: string) => [
  '--import',
  TSX_IMPORT,
  child,
  join(dir, 'pharmapro.sqlite'),
  op,
  JSON.stringify(input),
  JSON.stringify(actor),
  mode,
];
const runChild = (dir: string, op: string, input: unknown, actor: unknown, mode: string) =>
  spawnSync(process.execPath, args(dir, op, input, actor, mode), {
    encoding: 'utf8',
    timeout: 60_000,
  });
const runChildAsync = (dir: string, op: string, input: unknown, actor: unknown) =>
  new Promise<{ ok: boolean; code?: string; already?: boolean }>((done, fail) => {
    const p = spawn(process.execPath, args(dir, op, input, actor, 'none'));
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', fail);
    // A child that crashed prints no result: fail with its error output instead of a JSON error.
    p.on('close', (code) => {
      try {
        done(JSON.parse(out) as { ok: boolean });
      } catch {
        fail(new Error(`child exited ${code} without a result:\n${err}`));
      }
    });
  });

function reopen(dir: string) {
  const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
  pinClockHighWater(handle.db!, '2026-10-21T05:00:00Z');
  expect(handle.status().state).toBe('ready');
  const db = handle.db!;
  expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  return handle;
}
const count = (db: LocalDatabase, table: string) =>
  (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const SALE_TABLES = [
  'sales',
  'sale_items',
  'sale_allocations',
  'payments',
  'print_jobs',
  'outbox_events',
];
const onHand = (db: LocalDatabase) =>
  (db.prepare('SELECT sum(quantity_base) AS q FROM stock_balances').get() as { q: number }).q;
const receiptCounter = (db: LocalDatabase) =>
  (db.prepare("SELECT value FROM sequences WHERE name = 'receipt'").get() as { value: number })
    .value;

describe('M2A — sale crash recovery with a real killed process', () => {
  for (const mode of ['mid', 'before-commit'] as const) {
    it(`a kill ${mode === 'mid' ? 'between stock movements' : 'just before COMMIT'} leaves no partial sale; the retry completes it once`, async () => {
      const { dir, admin, saleInput } = await prepare();
      const input = saleInput(40); // spans batches A (30) and B (10): two movements
      const r = runChild(dir, 'sale', input, admin, mode);
      expect(killedBySelf(r), r.stderr).toBe(true);

      const handle = reopen(dir);
      const db = handle.db!;
      for (const table of SALE_TABLES) expect(count(db, table), table).toBe(0);
      expect(count(db, 'stock_movements')).toBe(2); // only the two opening entries
      expect(onHand(db)).toBe(80);
      expect(receiptCounter(db)).toBe(0);

      const call = backendFor(db);
      await call('signIn', { username: 'owner', password: 'password-1' });
      const sale = await call('completeSale', input);
      expect(sale).toMatchObject({
        alreadyCompleted: false,
        receiptNo: expect.stringMatching(/-000001$/),
      });
      expect((await call('completeSale', input))['alreadyCompleted']).toBe(true);
      expect(onHand(db)).toBe(40);
      expect(await call('checkStockIntegrity')).toMatchObject({ mismatches: [] });
      handle.close();
    });
  }

  it('a kill right after COMMIT keeps the whole sale; the retry returns it without a second deduction', async () => {
    const { dir, admin, saleInput } = await prepare();
    const input = saleInput(40);
    expect(killedBySelf(runChild(dir, 'sale', input, admin, 'after-commit'))).toBe(true);

    const handle = reopen(dir);
    const db = handle.db!;
    expect(SALE_TABLES.map((x) => count(db, x))).toEqual([1, 1, 2, 1, 1, 1]);
    expect(onHand(db)).toBe(40);
    const call = backendFor(db);
    await call('signIn', { username: 'owner', password: 'password-1' });
    expect((await call('completeSale', input))['alreadyCompleted']).toBe(true);
    expect(onHand(db)).toBe(40);
    expect(count(db, 'sales')).toBe(1);
    expect(
      db.prepare("SELECT count(*) AS n FROM sync_journal WHERE table_name = 'sales'").get(),
    ).toEqual({ n: 1 });
    handle.close();
  });

  it('an unfinished bill saved before a crash is restored to the same cashier after restart', async () => {
    const { dir, admin, productId, unitTab } = await prepare();
    const handle0 = initLocalDatabase(dir, SQLITE_MIGRATIONS);
    pinClockHighWater(handle0.db!, '2026-10-21T05:00:00Z');
    const call0 = backendFor(handle0.db!);
    await call0('signIn', { username: 'owner', password: 'password-1' });
    const product = (
      (await call0('refreshCheckoutProducts', { productIds: [productId] })) as unknown as {
        items: unknown[];
      }
    ).items[0];
    handle0.close();
    const saleId = randomUUID();
    const draft = {
      saleId,
      lines: [{ product, unitId: unitTab, quantity: 3, pinnedBatch: null, packs: [] }],
    };
    expect(killedBySelf(runChild(dir, 'draft', draft, admin, 'after-commit'))).toBe(true);

    const handle = reopen(dir);
    const call = backendFor(handle.db!);
    await call('signIn', { username: 'owner', password: 'password-1' });
    expect(await call('getCheckoutDraft')).toMatchObject({
      draft: { saleId, lines: [{ quantity: 3 }] },
    });
    handle.close();
  });
});

describe('M2A — two processes completing sales at the same moment', () => {
  it('the same sale id from two processes is recorded once', async () => {
    const { dir, admin, saleInput } = await prepare();
    const input = saleInput(10);
    const results = await Promise.all([
      runChildAsync(dir, 'sale', input, admin),
      runChildAsync(dir, 'sale', input, admin),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.already === false)).toHaveLength(1);
    const handle = reopen(dir);
    expect(count(handle.db!, 'sales')).toBe(1);
    expect(onHand(handle.db!)).toBe(70);
    handle.close();
  });

  it('two bills competing for the last stock never oversell', async () => {
    const { dir, admin, saleInput } = await prepare();
    const results = await Promise.all([
      runChildAsync(dir, 'sale', saleInput(50), admin),
      runChildAsync(dir, 'sale', saleInput(50), admin),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ code: 'VALIDATION' });
    const handle = reopen(dir);
    expect(onHand(handle.db!)).toBe(30);
    expect(count(handle.db!, 'sales')).toBe(1);
    handle.close();
  });
});

describe('M2B-2 — return crash recovery with a real killed process', () => {
  const RETURN_TABLES = [
    'returns',
    'return_items',
    'return_allocations',
    'refunds',
    'quarantine_lots',
    'outbox_events',
    'print_jobs',
  ];
  /** A completed 40-tablet sale (batch A 30 + batch B 10) and a full-refund return input. */
  async function soldForReturn() {
    const prepared = await prepare();
    const sale = prepared.saleInput(40);
    expect(
      JSON.parse(runChild(prepared.dir, 'sale', sale, prepared.admin, 'none').stdout),
    ).toMatchObject({ ok: true });
    const handle = initLocalDatabase(prepared.dir, SQLITE_MIGRATIONS);
    pinClockHighWater(handle.db!, '2026-10-21T05:00:00Z');
    const itemId = (
      handle.db!.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.saleId) as {
        id: string;
      }
    ).id;
    handle.close();
    const input = {
      returnId: randomUUID(),
      saleId: sale.saleId,
      kind: 'refund',
      reason: 'changed_mind',
      reasonNote: 'Not needed',
      lines: [
        {
          saleItemId: itemId,
          quantity: 40,
          condition: 'sealed_intact',
          stockAction: 'quarantine',
          serialCodeIds: [],
        },
      ],
      expectedRefundPaisa: 4_000,
      authorization: { mode: 'self' },
      confirmed: true,
    };
    return { ...prepared, input };
  }
  const before = (db: LocalDatabase) => RETURN_TABLES.map((x) => count(db, x));

  for (const mode of ['mid', 'before-commit'] as const) {
    it(`a kill ${mode === 'mid' ? 'between quarantine lots' : 'just before COMMIT'} leaves no partial return or refund; the retry records it once`, async () => {
      const { dir, admin, input } = await soldForReturn();
      let handle = reopen(dir);
      const baseline = before(handle.db!);
      handle.close();
      expect(killedBySelf(runChild(dir, 'return', input, admin, mode))).toBe(true);

      handle = reopen(dir);
      const db = handle.db!;
      expect(before(db)).toEqual(baseline);
      expect(db.prepare("SELECT value FROM sequences WHERE name = 'return'").get()).toEqual({
        value: 0,
      });
      expect(onHand(db)).toBe(40);
      const call = backendFor(db);
      await call('signIn', { username: 'owner', password: 'password-1' });
      const r = await call('completeReturn', input);
      expect(r).toMatchObject({
        alreadyCompleted: false,
        returnNo: expect.stringMatching(/-R000001$/),
        refundPaisa: 4_000,
      });
      expect((await call('completeReturn', input))['alreadyCompleted']).toBe(true);
      expect(count(db, 'refunds')).toBe(1);
      expect(count(db, 'quarantine_lots')).toBe(2);
      expect(onHand(db)).toBe(40); // quarantined, not sellable
      expect(await call('checkStockIntegrity')).toMatchObject({
        mismatches: [],
        returnsProblems: [],
      });
      handle.close();
    });
  }

  it('a kill right after COMMIT keeps the whole return; the retry never refunds twice', async () => {
    const { dir, admin, input } = await soldForReturn();
    expect(killedBySelf(runChild(dir, 'return', input, admin, 'after-commit'))).toBe(true);
    const handle = reopen(dir);
    const db = handle.db!;
    expect(count(db, 'returns')).toBe(1);
    expect(count(db, 'refunds')).toBe(1);
    const call = backendFor(db);
    await call('signIn', { username: 'owner', password: 'password-1' });
    expect((await call('completeReturn', input))['alreadyCompleted']).toBe(true);
    expect(count(db, 'refunds')).toBe(1);
    handle.close();
  });

  it('the same return from two processes at once is recorded once', async () => {
    const { dir, admin, input } = await soldForReturn();
    const results = await Promise.all([
      runChildAsync(dir, 'return', input, admin),
      runChildAsync(dir, 'return', input, admin),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.already === false)).toHaveLength(1);
    const handle = reopen(dir);
    expect(count(handle.db!, 'refunds')).toBe(1);
    handle.close();
  });
});

describe('M2B-1 — app killed while a receipt is printing', () => {
  it('the receipt becomes "uncertain" after restart, the sale is intact and nothing reprints by itself', async () => {
    const { dir, admin, saleInput } = await prepare();
    const input = saleInput(10);
    expect(JSON.parse(runChild(dir, 'sale', input, admin, 'none').stdout)).toMatchObject({
      ok: true,
    });
    let handle = reopen(dir);
    let call = backendFor(handle.db!);
    await call('signIn', { username: 'owner', password: 'password-1' });
    await call('savePrinterSettings', {
      printerName: SIMULATED_PRINTER_NAME,
      format: {
        paperWidthMm: 80,
        printableWidthMm: 72,
        marginTopMm: 2,
        marginRightMm: 0,
        marginBottomMm: 4,
        marginLeftMm: 0,
        fontSize: 'normal',
      },
      autoPrint: false,
    });
    const sale = await call('getSale', { id: input.saleId });
    const jobId = (sale['printJob'] as { id: string }).id;
    handle.close();

    const r = runChild(dir, 'print', { jobId }, admin, 'kill-in-driver');
    expect(killedBySelf(r), r.stderr).toBe(true);

    handle = reopen(dir);
    const db = handle.db!;
    // The claim was durable; the outcome was never written.
    expect(db.prepare('SELECT status, attempts FROM print_jobs WHERE id = ?').get(jobId)).toEqual({
      status: 'processing',
      attempts: 1,
    });
    call = backendFor(db); // app start → recovery
    await call('signIn', { username: 'owner', password: 'password-1' });
    expect(
      db.prepare('SELECT status, last_error_code FROM print_jobs WHERE id = ?').get(jobId),
    ).toEqual({
      status: 'uncertain',
      last_error_code: 'interrupted',
    });
    expect(db.prepare('SELECT outcome FROM print_attempts').all()).toEqual([
      { outcome: 'uncertain' },
    ]);
    expect(count(db, 'sales')).toBe(1);
    expect(onHand(db)).toBe(70);
    await expect(call('printJob', { jobId })).rejects.toThrow(/CONFLICT/);
    handle.close();
  });
});
