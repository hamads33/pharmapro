import { DISPLAY_NAME } from '../../brand';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  Notification,
  safeStorage,
  session,
  shell,
} from 'electron';
import type { AppInfo, Branding } from '@pharmapro/contracts';
import { DATABASE_FILE_NAME, defaultBackupDir, initLocalDatabase } from './db/local-database';
import type { LocalDatabaseHandle } from './db/local-database';
import { SQLITE_MIGRATIONS } from './db/migrations';
import { createBackend } from './handlers';
import { registerIpcHandlers } from './ipc';
import { createTrustedUrlCheck, secureWebPreferences } from './security';
import { getDeviceStatus } from './services/devices';
import { getSyncStatus } from './services/sync';
import { BackupService } from './services/backup/backup-service';
import { applyPendingRestore } from './services/backup/restore-apply';
import { writeAudit } from './services/audit';
import type { SyncEngine } from './services/cloud/engine';
import {
  InsecureDevSecretStore,
  OsSecretStore,
  UnavailableSecretStore,
} from './services/cloud/secret-store';
import type { SecretStore } from './services/cloud/secret-store';
import type { PrinterDriver } from './services/printing/driver';
import { ElectronPrinterDriver } from './services/printing/electron-driver';
import { SimulatedPrinterDriver } from './services/printing/simulated-driver';
import { readClockHighWater } from './services/clock';
import { LicenseService } from './services/licensing/license-service';
import { openUpdateDatabase } from './services/updates/update-state';
import { BranchMaintenance } from './services/updates/branch-maintenance';
import type { UpdateCoordination } from './services/updates/branch-maintenance';
import type { InstalledState } from '@pharmapro/licensing';
import type { MaintenanceState } from './services/updates/update-service';
import type { LocalDatabase } from './db/sqlite';
import { UpdateService } from './services/updates/update-service';
import { ReferenceService } from './services/reference/reference-service';
import { UpdatesController } from './services/updates/updates-controller';
import { CUSTOMER_CHANNEL, loadUpdateConfig } from './services/updates/update-config';
import { monitorReleases } from './services/updates/release-monitor';
import { checkAuthenticode } from './services/updates/authenticode';
import { PROTOCOL_VERSION } from './lan/protocol';
import { spawn } from 'node:child_process';
import { loadTestCatalog } from './services/test-catalog';
import { readBranding } from './services/branding';
import { readClientBranding } from './services/client-branding';
import { DrapReference } from './services/drap-reference';
import { AppError } from './errors';
import { BranchClient } from './lan/client';
import type { ClientConfig } from './lan/client';
import { createClientHandlers } from './lan/client-handlers';
import { CounterSession } from './lan/counter-session';
import {
  LanManager,
  loadOrCreateIdentity,
  readClientConfig,
  writeClientConfig,
} from './lan/lan-manager';
import {
  LICENSE_ENFORCEMENT,
  LICENSE_SERVER_URL,
  PRODUCTION_TRUSTED_KEYS,
  REFRESH_INTERVAL_MS,
} from './services/licensing/policy';

/**
 * The test-data installer (electron-builder.test-data.yml) ships a DRAP price-list catalogue.
 * It runs under its own name and data folder (%APPDATA%\PharmaPro POS Test Data), so a test
 * installation never opens, changes or backs up a real pharmacy's database.
 */
const TEST_CATALOG_FILE = app.isPackaged
  ? join(process.resourcesPath, 'test-data', 'drap-catalog.json')
  : process.env['PHARMAPRO_TEST_CATALOG'];
const IS_TEST_DATA_EDITION = app.isPackaged && !!TEST_CATALOG_FILE && existsSync(TEST_CATALOG_FILE);
// A separate practice package keeps its accounts and records out of both installed editions.
const APP_NAME = IS_TEST_DATA_EDITION
  ? 'PharmaPro POS Test Data'
  : app.isPackaged && app.getName() === 'PharmaPro Practice'
    ? 'PharmaPro Practice'
    : 'PharmaPro POS';
let syncEngine: SyncEngine | null = null;
let backupService: BackupService | null = null;
let licenseService: LicenseService | null = null;
let updateStateDb: LocalDatabase | null = null;

/**
 * Licensing configuration (M5). An installed (packaged) build uses ONLY the build-time policy
 * constants. Development and automated tests may opt into enforcement, extra (test) signing
 * keys and a local licensing server through PHARMAPRO_LICENSE_* variables, which a packaged
 * build ignores — they can never switch licensing off in an installed app.
 */
function licensingConfig() {
  if (app.isPackaged)
    return {
      mode: LICENSE_ENFORCEMENT,
      trustedKeys: PRODUCTION_TRUSTED_KEYS,
      serverUrl: LICENSE_SERVER_URL,
      allowInsecureHttp: false,
    };
  const devKeys = process.env['PHARMAPRO_LICENSE_DEV_KEYS'];
  return {
    mode:
      process.env['PHARMAPRO_LICENSE_ENFORCE'] === '1' ? ('enforce' as const) : LICENSE_ENFORCEMENT,
    trustedKeys: {
      ...PRODUCTION_TRUSTED_KEYS,
      ...(devKeys ? (JSON.parse(devKeys) as Record<string, string>) : {}),
    },
    serverUrl: process.env['PHARMAPRO_LICENSE_SERVER_URL'] ?? LICENSE_SERVER_URL,
    allowInsecureHttp: process.env['PHARMAPRO_ALLOW_HTTP_SYNC'] === '1',
  };
}

/**
 * The cloud credential is encrypted by Windows (DPAPI via safeStorage). Linux "basic_text" storage
 * is not real protection, so it counts as unavailable. Development/tests may opt into a clearly
 * insecure store; a packaged build never does.
 */
function secretStore(): SecretStore {
  const dev = !app.isPackaged && process.env['PHARMAPRO_INSECURE_SECRET_STORE'] === '1';
  if (dev) return new InsecureDevSecretStore();
  const basicText =
    process.platform === 'linux' &&
    (safeStorage as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.() ===
      'basic_text';
  if (safeStorage.isEncryptionAvailable() && !basicText) return new OsSecretStore(safeStorage);
  return new UnavailableSecretStore();
}
const here = dirname(fileURLToPath(import.meta.url));
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const rendererFile = join(here, '../renderer/index.html');
const isTrustedUrl = createTrustedUrlCheck(devServerUrl, pathToFileURL(rendererFile).href);

const displayName = APP_NAME === 'PharmaPro POS' ? DISPLAY_NAME : APP_NAME;
app.setName(APP_NAME);
// Pakistan date conventions (dd/mm/yyyy) for built-in date inputs.
app.commandLine.appendSwitch('lang', 'en-GB');
// Explicit, stable data location: %APPDATA%\PharmaPro POS on Windows. Tests and development
// may isolate data with PHARMAPRO_USER_DATA_DIR; packaged builds ignore the override.
const userDataOverride = process.env['PHARMAPRO_USER_DATA_DIR'];
app.setPath(
  'userData',
  userDataOverride && !app.isPackaged ? userDataOverride : join(app.getPath('appData'), APP_NAME),
);

// One checkout computer, one running instance (C-02): a second copy must not open the DB.
const isPrimaryInstance = app.requestSingleInstanceLock();
if (!isPrimaryInstance) app.quit();

let lanManager: LanManager | null = null;
let counterHeartbeat: NodeJS.Timeout | null = null;
let database: LocalDatabaseHandle | null = null;
let mainWindow: BrowserWindow | null = null;

/** The app icon for the window title bar and taskbar (packaged: resources/icon.png). */
function windowIcon(): string | null {
  const file = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(here, '../../assets/icon.png');
  return existsSync(file) ? file : null;
}

function createMainWindow(): BrowserWindow {
  // Per-launch Linux display preference; keep native Wayland rendering and OS scaling.
  // A bounded page zoom changes layout density without changing other applications.
  const linuxScale = Number(app.commandLine.getSwitchValue('ui-scale'));
  const zoomFactor =
    process.platform === 'linux' &&
    Number.isFinite(linuxScale) &&
    linuxScale >= 75 &&
    linuxScale <= 150
      ? linuxScale / 100
      : 1;
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: displayName,
    ...(windowIcon() ? { icon: windowIcon()! } : {}),
    backgroundColor: '#f3f4f6',
    autoHideMenuBar: true,
    webPreferences: { ...secureWebPreferences(join(here, '../preload/index.cjs')), zoomFactor },
  });

  win.once('ready-to-show', () => {
    if (process.env['PHARMAPRO_START_MAXIMIZED'] !== '0') win.maximize();
    win.show();
  });

  // No pop-ups or in-app navigation away from the app. External https links open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault();
  });

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(rendererFile);
  return win;
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

void app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  // The renderer never needs camera, microphone, geolocation, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);

  const userData = app.getPath('userData');
  // M6B: a PC paired as an extra counter keeps NO records; it works through the main counter.
  const clientConfig = readClientConfig(userData);
  if (clientConfig) {
    void startCounterMode(userData, clientConfig);
    return;
  }
  const dataDir = join(userData, 'data');
  const backupDir = defaultBackupDir(dataDir);
  // A restore staged by an administrator is applied now, before anything opens the database.
  const restore = applyPendingRestore({
    stateDir: userData,
    dataDir,
    dbFileName: DATABASE_FILE_NAME,
  });
  if (restore.state === 'blocked') {
    console.error('[backup] restore blocked:', restore.message);
    const path = join(dataDir, DATABASE_FILE_NAME);
    database = {
      db: null,
      status: () => ({ state: 'error', path, message: restore.message }),
      close: () => {},
    };
  } else {
    database = initLocalDatabase(dataDir, SQLITE_MIGRATIONS, {
      backupDir,
      appVersion: app.getVersion(),
    });
    if (restore.state === 'applied' && database.db) {
      try {
        const known = database.db
          .prepare('SELECT id FROM users WHERE id = ?')
          .get(restore.record.stagedById);
        writeAudit(database.db, {
          userId: known ? restore.record.stagedById : null,
          action: 'backup.restored',
          entityType: 'backup',
          entityId: restore.record.file,
          summary: `Database restored from backup ${restore.record.file}; the previous database was kept in ${restore.record.previousDatabaseKeptAt}`,
          at: new Date(),
        });
      } catch (e) {
        console.error('[backup] could not audit the restore:', e);
      }
    }
  }
  const secrets = secretStore();
  backupService = new BackupService({
    secrets,
    chooseFile: async () => {
      const r = await dialog.showOpenDialog({
        title: 'Choose an encrypted Behtreen POS backup',
        filters: [{ name: 'Behtreen POS encrypted backup', extensions: ['ppbak'] }],
        properties: ['openFile'],
      });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    db: database.db,
    dbPath: join(dataDir, DATABASE_FILE_NAME),
    stateDir: userData,
    backupDir,
    migrations: SQLITE_MIGRATIONS,
    appVersion: app.getVersion(),
    relaunch: () => {
      app.relaunch();
      app.exit(0);
    },
  });

  // Receipt printing goes through the installed Windows driver. The simulated printer exists only
  // for development and automated tests, and can never be enabled in an installed (packaged) app.
  const windowsDriver = new ElectronPrinterDriver(() => mainWindow?.webContents ?? null);
  const simulated = !app.isPackaged && process.env['PHARMAPRO_SIMULATED_PRINTER'] === '1';
  const printerDriver: PrinterDriver = simulated ? new SimulatedPrinterDriver() : windowsDriver;
  if (!app.isPackaged && process.env['PHARMAPRO_E2E_HOOKS'] === '1') {
    // Test-only handles for Playwright (`app.evaluate`); absent in packaged builds.
    Object.assign(globalThis, {
      __pharmaproPrinter: printerDriver,
      __pharmaproRenderPdf: (html: string, widthMm: number) =>
        windowsDriver.renderPdf(html, widthMm),
    });
  }

  licenseService = new LicenseService({
    dir: join(userData, 'license'),
    secrets,
    ...licensingConfig(),
    appVersion: app.getVersion(),
    dbHighWater: () => (database?.db ? readClockHighWater(database.db) : null),
    chooseFile: async () => {
      const r = await dialog.showOpenDialog({
        title: 'Choose the Behtreen POS licence file',
        filters: [{ name: 'Behtreen POS licence', extensions: ['pplic', 'json'] }],
        properties: ['openFile'],
      });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    saveFile: async (suggestedName, contents) => {
      const r = await dialog.showSaveDialog({
        title: 'Save the activation request',
        defaultPath: suggestedName,
      });
      if (r.canceled || !r.filePath) return null;
      const { writeFileSync } = await import('node:fs');
      writeFileSync(r.filePath, contents);
      return r.filePath;
    },
  });

  let lan: LanManager | null = null;
  let updates: UpdatesController | null = null;
  const lanOff = () => {
    throw new Error('LAN not started');
  };
  // Built-in medicine reference (normal installers ship it under resources/reference).
  const referenceBundle = app.isPackaged
    ? join(process.resourcesPath, 'reference', 'catalogue.sqlite')
    : (process.env['PHARMAPRO_REFERENCE_BUNDLE'] ??
      join(here, '../../build-resources/reference/catalogue.sqlite'));
  const reference = new ReferenceService({
    bundled: existsSync(referenceBundle) ? referenceBundle : null,
    dir: join(userData, 'reference'),
    db: () => database?.db ?? null,
  });
  const clientBranding = app.isPackaged ? readClientBranding(process.resourcesPath) : undefined;
  const backend = createBackend({
    ...(clientBranding ? { clientBranding } : {}),
    reference,
    licensing: licenseService,
    lan: {
      status: (ctx) => (lan ?? lanOff()).status(ctx),
      setEnabled: (ctx, enabled) => (lan ?? lanOff()).setEnabled(ctx, enabled),
      pairingCode: (ctx, counterId) => (lan ?? lanOff()).pairingCode(ctx, counterId),
    },
    join: (input) => (lan ?? lanOff()).join(input),
    updates: () => updates,
    onBrandingChanged: (b) => applyBranding(b),
    printDemand: async (html) => (await savePdf(html, '', true)) !== null,
    practice: APP_NAME !== 'PharmaPro POS',
    savePdf: (html, name) => savePdf(html, name),
    // Every installer ships the DRAP list as a reference (development reads the repository copy).
    drap: new DrapReference(
      app.isPackaged
        ? ([
            join(process.resourcesPath, 'reference', 'drap-medicines.json'),
            join(process.resourcesPath, 'test-data', 'drap-catalog.json'),
          ].find((f) => existsSync(f)) ?? null)
        : join(here, '../../test-data/drap-catalog.json'),
    ),
    // Only the test-data installer ships this file; development may point at one explicitly.
    testCatalog: () => (TEST_CATALOG_FILE ? loadTestCatalog(TEST_CATALOG_FILE) : null),
    db: database.db,
    appInfo: (): AppInfo => ({
      appName: displayName,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      isPackaged: app.isPackaged,
      milestone: 'M6B',
    }),
    databaseStatus: () =>
      database?.status() ?? { state: 'error', path: null, message: 'Local database not started.' },
    deviceStatus: getDeviceStatus,
    syncStatus: () => getSyncStatus(database?.db),
    printerDriver,
    backup: backupService,
    sync: {
      secrets,
      appVersion: app.getVersion(),
      // http:// to localhost only in development/tests; installed builds require https://.
      allowInsecureHttp: !app.isPackaged && process.env['PHARMAPRO_ALLOW_HTTP_SYNC'] === '1',
    },
    // Development/test only: a short driver timeout to exercise the "uncertain" path quickly.
    ...(!app.isPackaged && process.env['PHARMAPRO_PRINT_TIMEOUT_MS']
      ? { printTimeoutMs: Number(process.env['PHARMAPRO_PRINT_TIMEOUT_MS']) }
      : {}),
  });
  syncEngine = backend.cloud;
  // Counter connections (M6B): off until a manager turns them on in Settings.
  lan = new LanManager({
    userData,
    secrets,
    getBackend: () => backend,
    maintenanceEnabled:
      loadUpdateConfig(process.env, join(userData, 'updates'), undefined, app.isPackaged).config
        .mode !== 'disabled',
    licensing: licenseService,
    ...(!app.isPackaged && process.env['PHARMAPRO_LAN_PORT']
      ? { port: Number(process.env['PHARMAPRO_LAN_PORT']) }
      : {}),
    relaunch: () => {
      app.relaunch();
      app.exit(0);
    },
  });
  lanManager = lan;
  void lan.init();

  // Security/update state is per computer and is deliberately outside pharmacy backups.
  if (database.db) {
    const branchDb = database.db;
    const coordination = new BranchMaintenance(branchDb);
    const counterId = 'main';
    const installed = (): InstalledState => ({
      version: app.getVersion(),
      schemaVersion: SQLITE_MIGRATIONS.length,
      deviceId: licenseService!.deviceId(),
      channel: app.isPackaged ? CUSTOMER_CHANNEL : 'internal',
      role: lan!.topology().isMainCounter ? 'main' : 'standalone',
      counterProtocols: Array.from(
        {
          length: Number(
            (
              branchDb
                .prepare(
                  "SELECT count(*) AS n FROM counters WHERE status='active' AND kind='client'",
                )
                .get() as { n: number }
            ).n,
          ),
        },
        () => ({ min: PROTOCOL_VERSION, max: PROTOCOL_VERSION }),
      ),
    });
    updates = runtimeUpdater(
      userData,
      installed,
      () => ({
        paymentInProgress: false,
        printsInProgress: Number(
          (
            branchDb
              .prepare(
                "SELECT count(*) AS n FROM print_jobs WHERE status IN ('processing','uncertain')",
              )
              .get() as { n: number }
          ).n,
        ),
        ...lan!.topology(),
        maintenanceApproved: false,
      }),
      {
        open: async (minutes, by) => coordination.acquire(minutes, by),
        verify: async (token) => coordination.valid(token),
        start: async (token, version) => coordination.startInstall(token, counterId, version),
        recovered: async (version) => coordination.recovered(counterId, version),
        cancel: async () => coordination.cancel(counterId),
        close: async (token, by) => coordination.release(token, by),
      },
      async () => {
        const b = await backupService!.backupNow('pre-upgrade', null);
        return { ok: true, detail: `Verified backup ${b.file}` };
      },
    );
    // A restart is not permission to resume the branch; it only acknowledges this PC's version.
    coordination.recovered(counterId, app.getVersion());
  }
  // Background upload; never blocks checkout. Starts only if this computer is paired.
  syncEngine?.start();
  // Scheduled local backups (first check two minutes after start, then every five minutes).
  backupService.start();
  // Background licence status refresh (only when a licensing server is configured).
  licenseService.start(REFRESH_INTERVAL_MS);
  registerIpcHandlers(ipcMain, backend.handlers, isTrustedUrl, {
    sessions: backend.sessions,
    now: () => new Date(),
  });

  mainWindow = createMainWindow();
  applyBranding(readBranding(database.db));
  // Prepared in the background after the window is up; checkout never waits for it.
  void reference.start();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

/**
 * Branded A4 PDF: rendered by Chromium in a hidden window with JavaScript disabled, then saved
 * where the user chooses. Development/tests may set PHARMAPRO_E2E_PDF_DIR to skip the dialog.
 */
async function savePdf(
  html: string,
  suggestedName: string,
  thermal = false,
): Promise<string | null> {
  const win = new BrowserWindow({
    show: false,
    title: displayName,
    ...(windowIcon() ? { icon: windowIcon()! } : {}),
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true },
  });
  // A temporary file, not a data: URL: Chromium refuses URLs over 2 MB, and a stock report
  // for a large catalogue is bigger than that.
  const { mkdtempSync, rmSync, writeFileSync: write } = await import('node:fs');
  const tmp = mkdtempSync(join(app.getPath('temp'), 'pharmapro-pdf-'));
  const file = join(tmp, 'document.html');
  write(file, html, 'utf8');
  try {
    await win.loadFile(file);
    if (thermal) {
      return await new Promise<string | null>((resolve, reject) => {
        win.webContents.print(
          { silent: false, margins: { marginType: 'none' }, usePrinterDefaultPageSize: true },
          (ok, reason) => {
            if (ok) resolve('submitted');
            else if (/cancel/i.test(reason)) resolve(null);
            else reject(new Error(reason || 'Printing failed'));
          },
        );
      });
    }
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
    const testDir = !app.isPackaged ? process.env['PHARMAPRO_E2E_PDF_DIR'] : undefined;
    let path: string | null;
    if (testDir) path = join(testDir, suggestedName.replace(/[\\/:*?"<>|]/g, '-'));
    else {
      const r = await dialog.showSaveDialog(mainWindow ?? win, {
        title: 'Save PDF',
        defaultPath: join(app.getPath('documents'), suggestedName.replace(/[\\/:*?"<>|]/g, '-')),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      path = r.canceled || !r.filePath ? null : r.filePath;
    }
    if (path) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(path, pdf);
      if (!testDir) void shell.openPath(path);
    }
    return path;
  } finally {
    win.destroy();
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The pharmacy's own name and logo on the window and taskbar (Settings › Branding). */
function applyBranding(b: Branding) {
  const win = mainWindow;
  if (!win) return;
  win.setTitle(b.appName ?? displayName);
  if (b.logo) {
    const icon = nativeImage.createFromDataURL(b.logo);
    if (!icon.isEmpty()) win.setIcon(icon);
  }
}

function runtimeUpdater(
  userData: string,
  installed: () => InstalledState,
  maintenance: () => MaintenanceState,
  coordination: UpdateCoordination,
  backup: (token?: string) => Promise<{ ok: boolean; detail: string }>,
) {
  const { config, warning } = loadUpdateConfig(
    process.env,
    join(userData, 'updates'),
    undefined,
    app.isPackaged,
  );
  try {
    updateStateDb = openUpdateDatabase(join(userData, 'update-security.sqlite'));
  } catch (e) {
    console.error('[updates] Security state unavailable; updates fail closed.', e);
    return null;
  }
  const svc = new UpdateService({
    db: updateStateDb,
    config,
    installed,
    maintenance,
    coordination,
    backup,
    fetch: async (url, size) => {
      const r = await fetch(url, {
        redirect: 'error',
        headers: { 'Cache-Control': 'no-store' },
        signal: AbortSignal.timeout(size ? 600_000 : 15_000),
      });
      const read = async () => {
        const limit = size ?? 128 * 1024;
        const reader = r.body?.getReader();
        if (!reader) throw new Error('Empty update response.');
        const data = Buffer.alloc(limit);
        let received = 0;
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) return data.subarray(0, received);
            if (received + part.value.length > limit) throw new Error('Oversize update response.');
            data.set(part.value, received);
            received += part.value.length;
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      };
      if (!r.ok) await r.body?.cancel();
      return {
        ok: r.ok,
        status: r.status,
        json: async () => JSON.parse((await read()).toString('utf8')) as unknown,
        bytes: read,
      };
    },
    checkPublisher: checkAuthenticode,
    now: () => new Date(),
    launchInstaller: (file) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(file, ['--updated'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
          app.quit();
        });
      }),
  });
  svc.confirmAfterRestart(app.getVersion());
  const stop = monitorReleases(svc, (version) => {
    if (Notification.isSupported())
      new Notification({
        title: 'Behtreen POS update available',
        ...(windowIcon() ? { icon: windowIcon()! } : {}),
        body:
          'Version ' +
          version +
          ' is available. Ask an administrator to review Settings → Updates.',
      }).show();
  });
  app.once('before-quit', stop);
  return new UpdatesController(svc, {
    installed,
    warning,
    chooseInstaller: async () => {
      const r = await dialog.showOpenDialog({
        title: 'Choose the Behtreen POS update installer',
        filters: [{ name: 'Behtreen POS installer', extensions: ['exe'] }],
        properties: ['openFile'],
      });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
  });
}

/**
 * A LAN counter (M6B): the same app and screens, connected to the branch's main counter over a
 * pinned TLS link. No local database is opened, no backups or cloud sync run here: the main
 * counter keeps the only ledger. If it cannot be reached, sales stop on this PC with a clear
 * message (fail closed).
 */
async function startCounterMode(userData: string, initial: ClientConfig) {
  const secrets = secretStore();
  licenseService = new LicenseService({
    dir: join(userData, 'license'),
    secrets,
    ...licensingConfig(),
    appVersion: app.getVersion(),
    dbHighWater: () => null,
  });
  const windowsDriver = new ElectronPrinterDriver(() => mainWindow?.webContents ?? null);
  const simulated = !app.isPackaged && process.env['PHARMAPRO_SIMULATED_PRINTER'] === '1';
  const printer: PrinterDriver = simulated ? new SimulatedPrinterDriver() : windowsDriver;
  let config = initial;
  const appInfo = (): AppInfo => ({
    appName: displayName,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
    isPackaged: app.isPackaged,
    milestone: 'M6B',
  });
  let counterUpdates: UpdatesController | null = null;
  let activity = 0;
  const unresolved = new Set<string>();
  const local = createBackend({
    updates: () => counterUpdates,
    db: null,
    licensing: licenseService,
    appInfo,
    databaseStatus: () => ({
      state: 'error',
      path: null,
      message: 'Records are on the main counter.',
    }),
    deviceStatus: getDeviceStatus,
    syncStatus: () => getSyncStatus(null),
  }).handlers;
  let handlers;
  try {
    const identity = await loadOrCreateIdentity(userData, secrets, 'PharmaPro counter');
    const session = new CounterSession(new BranchClient(config, identity), config);
    let mainProtocol: { min: number; max: number } | undefined;
    const remote = async (method: string, input: unknown) =>
      session.safe<{ token: string; until: string; valid: boolean; protocol: number }>(
        method,
        input,
      );
    const installed = (): InstalledState => ({
      version: app.getVersion(),
      schemaVersion: SQLITE_MIGRATIONS.length,
      deviceId: licenseService!.deviceId(),
      channel: app.isPackaged ? CUSTOMER_CHANNEL : 'internal',
      role: 'client',
      mainProtocol,
    });
    counterUpdates = runtimeUpdater(
      userData,
      installed,
      () => ({
        paymentInProgress: activity > 0 || unresolved.size > 0,
        printsInProgress: activity,
        isMainCounter: false,
        connectedCounters: 0,
        maintenanceApproved: false,
      }),
      {
        open: async (minutes) => {
          const r = await remote('updateMaintenanceOpen', { minutes });
          mainProtocol = { min: r.protocol, max: r.protocol };
          return r;
        },
        verify: async (token) => {
          const r = await remote('updateMaintenanceVerify', { token });
          mainProtocol = { min: r.protocol, max: r.protocol };
          return r.valid;
        },
        start: async (token, version) => {
          await remote('updateMaintenanceStart', { token, version });
        },
        recovered: async (version) => {
          await remote('updateMaintenanceRecovered', { version });
        },
        cancel: async () => {
          await remote('updateMaintenanceCancel', {});
        },
        close: async (token) => {
          await remote('updateMaintenanceClose', { token });
        },
      },
      async (token) =>
        session.safe<{ ok: boolean; detail: string }>('updateMaintenanceBackup', { token }),
    );
    if (updateStateDb)
      for (const row of updateStateDb
        .prepare('SELECT request_id FROM update_pending')
        .all() as Array<{ request_id: string }>)
        unresolved.add(row.request_id);
    handlers = createClientHandlers({
      activity: (delta, saleId, unknown) => {
        activity += delta;
        if (saleId) {
          try {
            if (delta > 0) {
              unresolved.add(saleId);
              updateStateDb?.prepare('INSERT OR IGNORE INTO update_pending VALUES(?)').run(saleId);
            } else if (!unknown) {
              unresolved.delete(saleId);
              updateStateDb?.prepare('DELETE FROM update_pending WHERE request_id=?').run(saleId);
            }
          } catch (e) {
            console.error('[updates] Recovery tracking unavailable; updater disabled.', e);
            counterUpdates = null;
          }
        }
      },
      session,
      config: () => config,
      saveConfig: (c) => {
        config = c;
        writeClientConfig(userData, c);
      },
      local,
      printer,
    });
    registerIpcHandlers(ipcMain, handlers, isTrustedUrl, {
      sessions: { current: () => session.current() },
      now: () => new Date(),
    });
    void session.ping();
    counterHeartbeat = setInterval(() => void session.ping(), 15_000);
  } catch (e) {
    console.error('[lan] counter mode could not start:', e);
    const message =
      'This counter cannot use its connection key (Windows data protection). Ask an administrator to pair this PC again.';
    registerIpcHandlers(
      ipcMain,
      {
        ...local,
        getAuthState: () => {
          throw new AppError('UNAVAILABLE', message);
        },
      },
      isTrustedUrl,
      { sessions: { current: () => null }, now: () => new Date() },
    );
  }
  mainWindow = createMainWindow();
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  void lanManager?.stop();
  if (counterHeartbeat) clearInterval(counterHeartbeat);
  syncEngine?.stop();
  backupService?.stop();
  licenseService?.stop();
  updateStateDb?.close();
  database?.close();
  database = null;
});
