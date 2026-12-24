import type { ReferenceService } from '../services/reference/reference-service';
import { randomUUID } from 'node:crypto';
import type {
  IpcInput,
  IpcMethod,
  IpcResponse,
  IpcResult,
  ProductInput,
} from '@pharmapro/contracts';
import { migrate } from '../db/migrate';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { openLocalDatabase } from '../db/sqlite';
import type { LocalDatabase } from '../db/sqlite';
import { createBackend } from '../handlers';
import { getDeviceStatus } from '../services/devices';
import { getSyncStatus } from '../services/sync';
import { SimulatedPrinterDriver } from '../services/printing/simulated-driver';
import { dispatch } from '../ipc';
import { InsecureDevSecretStore } from '../services/cloud/secret-store';
import type { Fetch } from '../services/cloud/engine';
import {
  BackupService,
  runPortableInline,
  runSnapshotInline,
} from '../services/backup/backup-service';
import type { BackupServiceOptions } from '../services/backup/backup-service';
import type { TestCatalogFile } from '../services/test-catalog';
import type { LicenseService } from '../services/licensing/license-service';

/**
 * Migration 0003 seeds the clock-rollback high-water mark from the REAL time. Tests run on their own
 * fixed clock, so the mark is moved back to it; otherwise every sale is (correctly) blocked as a
 * clock rollback once the real time passes the test clock.
 */
export function pinClockHighWater(db: LocalDatabase, iso: string | Date): void {
  const at = new Date(iso).toISOString();
  db.prepare("UPDATE app_meta SET value = ? WHERE key = 'clock_high_water_utc' AND value > ?").run(
    at,
    at,
  );
}

/** A real migrated in-memory database + the real IPC dispatcher, with a controllable clock. */
export function makeBackend(
  start = '2026-10-21T05:00:00Z',
  migrations = SQLITE_MIGRATIONS,
  options: {
    db?: LocalDatabase;
    printTimeoutMs?: number;
    savePdf?: (html: string, name: string) => Promise<string | null>;
    printDemand?: (html: string) => Promise<boolean>;
    fetch?: Fetch;
    /** M5 licensing service (omitted: licensing gates nothing, as in tests of other features). */
    licensing?: LicenseService;
    testCatalog?: () => TestCatalogFile | null;
    /** Built-in reference catalogue service (tests create one over a fixture bundle). */
    reference?: ReferenceService;
    /** File-backed databases only: locations for a real BackupService. */
    backup?: Pick<BackupServiceOptions, 'dbPath' | 'stateDir' | 'backupDir'> &
      Partial<Pick<BackupServiceOptions, 'runSnapshot' | 'runPortable' | 'secrets' | 'freeBytes'>>;
  } = {},
) {
  const db: LocalDatabase = options.db ?? openLocalDatabase(':memory:');
  migrate(db, migrations);
  if (migrations.length >= 3) pinClockHighWater(db, start);
  const printer = new SimulatedPrinterDriver();
  let clock = new Date(start);
  const backup = options.backup
    ? new BackupService({
        db,
        migrations,
        appVersion: '0.1.0-test',
        now: () => clock,
        runSnapshot: runSnapshotInline,
        runPortable: runPortableInline,
        secrets: new InsecureDevSecretStore(),
        ...options.backup,
      })
    : undefined;
  const backend = createBackend({
    ...(options.savePdf ? { savePdf: options.savePdf } : {}),
    ...(options.printDemand ? { printDemand: options.printDemand } : {}),
    ...(backup ? { backup } : {}),
    ...(options.licensing ? { licensing: options.licensing } : {}),
    ...(options.testCatalog ? { testCatalog: options.testCatalog } : {}),
    ...(options.reference ? { reference: options.reference } : {}),
    db,
    appInfo: () => ({
      appName: 'T',
      appVersion: '0',
      electronVersion: '0',
      platform: 'test',
      isPackaged: false,
      milestone: 'M6B',
    }),
    databaseStatus: () => ({ state: 'error', path: null, message: 'n/a' }),
    deviceStatus: getDeviceStatus,
    syncStatus: () => getSyncStatus(db),
    now: () => clock,
    scrypt: { N: 1024, r: 8, p: 1 }, // fast for tests; production uses N=32768
    // The print service needs schema v4; old-schema upgrade tests run without it.
    ...(migrations === SQLITE_MIGRATIONS ? { printerDriver: printer } : {}),
    printTimeoutMs: options.printTimeoutMs ?? 200,
    // Sync needs schema v6; the engine is not started (tests drive it with syncNow).
    ...(migrations === SQLITE_MIGRATIONS
      ? {
          sync: {
            secrets: new InsecureDevSecretStore(),
            appVersion: '0.1.0-test',
            allowInsecureHttp: true,
            ...(options.fetch ? { fetch: options.fetch } : {}),
          },
        }
      : {}),
  });
  const call = <M extends IpcMethod>(
    method: M,
    ...input: IpcInput<M> extends undefined ? [] : [IpcInput<M>]
  ) =>
    dispatch(method, input, backend.handlers, {
      sessions: backend.sessions,
      now: () => clock,
    }) as Promise<IpcResponse<IpcResult<M>>>;
  /** Unwraps a successful response or fails the test with the error. */
  const ok = async <M extends IpcMethod>(
    method: M,
    ...input: IpcInput<M> extends undefined ? [] : [IpcInput<M>]
  ) => {
    const r = await call(method, ...input);
    if (!r.ok)
      throw new Error(
        `${method} failed: ${r.error.code} ${r.error.message} ${JSON.stringify(r.error.fieldErrors ?? {})}`,
      );
    return r.data;
  };
  return {
    db,
    printer,
    backend,
    call,
    ok,
    setNow: (iso: string) => {
      clock = new Date(iso);
    },
  };
}

export type TestBackend = ReturnType<typeof makeBackend>;

export async function signInAdmin(t: TestBackend) {
  await t.ok('setupFirstAdmin', {
    username: 'owner',
    displayName: 'Owner',
    password: 'correct horse',
    confirmPassword: 'correct horse',
  });
}

export function productInput(
  overrides: Partial<ProductInput> = {},
): ProductInput & { unitIds: { tab: string; strip: string; box: string } } {
  const tab = randomUUID();
  const strip = randomUUID();
  const box = randomUUID();
  return {
    id: randomUUID(),
    brandName: 'Paramol',
    strength: '500 mg',
    dosageForm: 'Tablet',
    genericName: 'Paracetamol',
    manufacturer: 'Sample Pharma',
    sku: '',
    baseUnitPlural: 'tablets',
    units: [
      { id: box, label: 'Box', baseUnitsPerUnit: 100, pricePaisa: 30_000, isSellable: true },
      { id: strip, label: 'Strip', baseUnitsPerUnit: 10, pricePaisa: 3_200, isSellable: true },
      { id: tab, label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 350, isSellable: true },
    ],
    defaultUnitId: strip,
    barcodes: [{ code: '8964000000011', unitId: box }],
    lowStockThresholdBase: 50,
    isActive: true,
    unitIds: { tab, strip, box },
    ...overrides,
  };
}

export async function createSupplier(t: TestBackend, name = 'Distributor A') {
  return t.ok('saveSupplier', {
    id: randomUUID(),
    name,
    contactPerson: '',
    phone: '0300-1234567',
    address: '',
    notes: '',
    isActive: true,
  });
}
