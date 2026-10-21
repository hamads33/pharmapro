/**
 * M1 release review: crash recovery (PRD invariant 10, scenario A-09 groundwork). A real child
 * process posts a purchase through the real service and is SIGKILLed mid-transaction or right
 * after commit. The parent then reopens the file exactly as the app does at startup.
 */
import { spawnSync } from 'node:child_process';
import { pinClockHighWater } from '../test/fixtures';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { initLocalDatabase } from '../db/local-database';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { createBackend } from '../handlers';
import { dispatch } from '../ipc';
import type { LocalDatabase } from '../db/sqlite';
import { getDeviceStatus } from '../services/devices';
import { getSyncStatus } from '../services/sync';

const tsxLoader = createRequire(import.meta.url).resolve('tsx/esm');
const child = resolve(import.meta.dirname, 'crash-child.ts');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function backendFor(db: LocalDatabase) {
  const backend = createBackend({
    db,
    appInfo: () => ({
      appName: 'T',
      appVersion: '0',
      electronVersion: '0',
      platform: 'test',
      isPackaged: false,
      milestone: 'M4A',
    }),
    databaseStatus: () => ({ state: 'error', path: null, message: 'n/a' }),
    deviceStatus: getDeviceStatus,
    syncStatus: getSyncStatus,
    now: () => new Date('2026-10-21T05:00:00Z'),
    scrypt: { N: 1024, r: 8, p: 1 },
  });
  const call = async (method: string, input?: unknown) => {
    const r = await dispatch(
      method as never,
      input === undefined ? [] : [input],
      backend.handlers,
      { sessions: backend.sessions, now: () => new Date('2026-10-21T05:00:00Z') },
    );
    if (!r.ok)
      throw new Error(`${method}: ${r.error.message} ${JSON.stringify(r.error.fieldErrors ?? {})}`);
    return r.data as Record<string, unknown> & { id: string };
  };
  return { call };
}

/** Prepares a real database FILE with an admin, a product and a supplier, then closes it. */
async function prepare() {
  const dir = mkdtempSync(join(tmpdir(), 'pharmapro-crash-'));
  dirs.push(dir);
  const handle = initLocalDatabase(dir, SQLITE_MIGRATIONS);
  pinClockHighWater(handle.db!, '2026-10-21T05:00:00Z');
  const { call } = backendFor(handle.db!);
  const admin = await call('setupFirstAdmin', {
    username: 'owner',
    displayName: 'Owner',
    password: 'password-1',
    confirmPassword: 'password-1',
  });
  const unitBox = randomUUID();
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
      { id: unitBox, label: 'Box', baseUnitsPerUnit: 100, pricePaisa: 9000, isSellable: true },
    ],
    defaultUnitId: unitTab,
    barcodes: [],
    lowStockThresholdBase: null,
    isActive: true,
  });
  const supplier = await call('saveSupplier', {
    id: randomUUID(),
    name: 'S',
    contactPerson: '',
    phone: '',
    address: '',
    notes: '',
    isActive: true,
  });
  handle.close();
  const input = {
    requestId: randomUUID(),
    supplierId: supplier.id,
    supplierInvoiceNo: 'CR-1',
    invoiceDate: '2026-10-20',
    notes: null,
    lines: [
      {
        productId: product.id,
        unitId: unitBox,
        quantity: 2,
        batchNo: 'A',
        expiryDate: '2027-12-31',
        unitCostPaisa: 8000,
      },
      {
        productId: product.id,
        unitId: unitTab,
        quantity: 7,
        batchNo: 'B',
        expiryDate: '2028-06-30',
        unitCostPaisa: 90,
      },
    ],
  };
  return { dir, admin, input };
}

function runChild(dir: string, input: unknown, admin: unknown, mode: 'mid' | 'after-commit') {
  return spawnSync(
    process.execPath,
    [
      '--import',
      tsxLoader,
      child,
      join(dir, 'pharmapro.sqlite'),
      JSON.stringify(input),
      JSON.stringify(admin),
      mode,
    ],
    {
      encoding: 'utf8',
      timeout: 60_000,
    },
  );
}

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

describe('M1 review — crash recovery with a real killed process', () => {
  it('a crash in the middle of posting leaves no partial purchase, and the same request can be posted again', async () => {
    const { dir, admin, input } = await prepare();
    const r = runChild(dir, input, admin, 'mid');
    expect(r.signal).toBe('SIGKILL');
    expect(r.stdout).not.toContain('completed-normally');

    const handle = reopen(dir);
    const db = handle.db!;
    for (const table of [
      'purchases',
      'purchase_items',
      'stock_movements',
      'stock_balances',
      'stock_batches',
    ])
      expect(count(db, table), table).toBe(0);
    expect(
      (
        db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'purchase.post'").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);

    // Retrying the SAME request after restart works exactly once (no lost or doubled stock).
    const { call } = backendFor(db);
    await call('signIn', { username: 'owner', password: 'password-1' });
    const posted = await call('postPurchase', input);
    expect(posted['alreadyPosted']).toBe(false);
    const again = await call('postPurchase', input);
    expect(again['alreadyPosted']).toBe(true);
    expect(db.prepare('SELECT sum(quantity_base) AS q FROM stock_balances').get()).toEqual({
      q: 207,
    });
    expect(await call('checkStockIntegrity')).toMatchObject({ mismatches: [] });
    handle.close();
  });

  it('a crash immediately after commit keeps the whole purchase (durable), and a retry is idempotent', async () => {
    const { dir, admin, input } = await prepare();
    const r = runChild(dir, input, admin, 'after-commit');
    expect(r.signal).toBe('SIGKILL');

    const handle = reopen(dir);
    const db = handle.db!;
    expect(count(db, 'purchases')).toBe(1);
    expect(count(db, 'purchase_items')).toBe(2);
    expect(count(db, 'stock_movements')).toBe(2);
    expect(db.prepare('SELECT sum(quantity_base) AS q FROM stock_balances').get()).toEqual({
      q: 207,
    });

    const { call } = backendFor(db);
    await call('signIn', { username: 'owner', password: 'password-1' });
    expect((await call('postPurchase', input))['alreadyPosted']).toBe(true);
    expect(count(db, 'stock_movements')).toBe(2);
    expect(await call('checkStockIntegrity')).toMatchObject({ mismatches: [] });
    handle.close();
  });
});
