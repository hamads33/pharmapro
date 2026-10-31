import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } from 'electron';
import type { AppInfo } from '@pharmapro/contracts';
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
import { loadTestCatalog } from './services/test-catalog';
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

let database: LocalDatabaseHandle | null = null;
let mainWindow: BrowserWindow | null = null;

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: APP_NAME,
    backgroundColor: '#f3f4f6',
    autoHideMenuBar: true,
    webPreferences: secureWebPreferences(join(here, '../preload/index.cjs')),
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

  const backend = createBackend({
    licensing: licenseService,
    // Only the test-data installer ships this file; development may point at one explicitly.
    testCatalog: () => (TEST_CATALOG_FILE ? loadTestCatalog(TEST_CATALOG_FILE) : null),
    db: database.db,
    appInfo: (): AppInfo => ({
      appName: APP_NAME,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      isPackaged: app.isPackaged,
      milestone: 'M6A',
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
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  syncEngine?.stop();
  backupService?.stop();
  licenseService?.stop();
  database?.close();
  database = null;
});
