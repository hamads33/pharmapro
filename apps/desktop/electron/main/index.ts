import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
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
import { UpdateService } from './services/updates/update-service';
import { ReferenceService } from './services/reference/reference-service';
import { UpdatesController } from './services/updates/updates-controller';
import { loadUpdateConfig } from './services/updates/update-config';
import { checkAuthenticode } from './services/updates/authenticode';
import { PROTOCOL_VERSION } from './lan/protocol';
import { spawn } from 'node:child_process';
import { loadTestCatalog } from './services/test-catalog';
import { readBranding } from './services/branding';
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
const APP_NAME = IS_TEST_DATA_EDITION ? 'PharmaPro POS Test Data' : 'PharmaPro POS';
let syncEngine: SyncEngine | null = null;
let backupService: BackupService | null = null;
let licenseService: LicenseService | null = null;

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
const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
const isTrustedUrl = createTrustedUrlCheck(devServerUrl);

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
    title: APP_NAME,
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
  else void win.loadFile(join(here, '../renderer/index.html'));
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
        title: 'Choose an encrypted PharmaPro backup',
        filters: [{ name: 'PharmaPro encrypted backup', extensions: ['ppbak'] }],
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
        title: 'Choose the PharmaPro licence file',
        filters: [{ name: 'PharmaPro licence', extensions: ['pplic', 'json'] }],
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
  const backend = createBackend({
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
      appName: APP_NAME,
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

  // Secure updates (Phase 3). Customer builds: disabled (no production release key). Development
  // trust only with PHARMAPRO_UPDATE_TRUST=development + a public trust file (update-config.ts).
  {
    const db = database.db;
    const lanRef = lan;
    const lic = licenseService;
    const { config, warning } = loadUpdateConfig(process.env, join(userData, 'updates'));
    if (warning) console.warn(`[updates] ${warning}`);
    const installed = () => {
      const topo = lanRef.topology();
      const counters = db
        ? Number(
            (
              db
                .prepare(
                  "SELECT COUNT(*) AS n FROM counters WHERE status = 'active' AND kind = 'client'",
                )
                .get() as { n: number } | undefined
            )?.n ?? 0,
          )
        : 0;
      return {
        version: app.getVersion(),
        schemaVersion: (() => {
          const st = database?.status();
          return st && 'schemaVersion' in st ? st.schemaVersion : 0;
        })(),
        deviceId: lic.deviceId(),
        channel: (['internal', 'pilot', 'stable'].includes(
          process.env['PHARMAPRO_UPDATE_CHANNEL'] ?? '',
        )
          ? process.env['PHARMAPRO_UPDATE_CHANNEL']
          : 'internal') as 'internal' | 'pilot' | 'stable',
        role: (topo.isMainCounter ? 'main' : 'standalone') as 'main' | 'standalone',
        // Every counter speaks exactly this build's LAN protocol (client.ts enforces equality).
        counterProtocols: Array.from({ length: topo.isMainCounter ? counters : 0 }, () => ({
          min: PROTOCOL_VERSION,
          max: PROTOCOL_VERSION,
        })),
      };
    };
    const svc = new UpdateService({
      db: db!,
      config,
      installed,
      fetch: async (url) => {
        const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(600_000) });
        return {
          ok: r.ok,
          status: r.status,
          json: () => r.json() as Promise<unknown>,
          bytes: async () => new Uint8Array(await r.arrayBuffer()),
        };
      },
      checkPublisher: checkAuthenticode,
      maintenance: () => ({
        // Sale completion is one synchronous SQLite transaction in this process, so it can never
        // interleave with this call; unfinished bills are drafts and survive the restart.
        paymentInProgress: false,
        printsInProgress: db
          ? Number(
              (
                db
                  .prepare("SELECT COUNT(*) AS n FROM print_jobs WHERE status = 'processing'")
                  .get() as { n: number } | undefined
              )?.n ?? 0,
            )
          : 0,
        ...lanRef.topology(),
        maintenanceApproved: false,
      }),
      backup: async () => {
        try {
          const b = await backupService!.backupNow('pre-upgrade', null);
          return { ok: true, detail: `backup ${b.file}` };
        } catch (e) {
          return { ok: false, detail: e instanceof Error ? e.message : String(e) };
        }
      },
      // Same NSIS installer (same appId and upgrade GUID); it closes this app and upgrades in place.
      launchInstaller: (file) => {
        spawn(file, ['--updated'], { detached: true, stdio: 'ignore' }).unref();
        setTimeout(() => app.quit(), 500);
      },
      now: () => new Date(),
    });
    if (db) svc.confirmAfterRestart(app.getVersion());
    updates = new UpdatesController(svc, {
      installed,
      warning,
      chooseInstaller: async () => {
        const r = await dialog.showOpenDialog({
          title: 'Choose the PharmaPro update installer',
          filters: [{ name: 'PharmaPro installer', extensions: ['exe'] }],
          properties: ['openFile'],
        });
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
    });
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
async function savePdf(html: string, suggestedName: string): Promise<string | null> {
  const win = new BrowserWindow({
    show: false,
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
  win.setTitle(b.appName ?? APP_NAME);
  if (b.logo) {
    const icon = nativeImage.createFromDataURL(b.logo);
    if (!icon.isEmpty()) win.setIcon(icon);
  }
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
    appName: APP_NAME,
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
    isPackaged: app.isPackaged,
    milestone: 'M6B',
  });
  const local = createBackend({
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
    handlers = createClientHandlers({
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
  database?.close();
  database = null;
});
