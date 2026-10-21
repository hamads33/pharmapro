import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import type { AppInfo } from '@pharmapro/contracts';
import { initLocalDatabase } from './db/local-database';
import type { LocalDatabaseHandle } from './db/local-database';
import { SQLITE_MIGRATIONS } from './db/migrations';
import { createBackend } from './handlers';
import { registerIpcHandlers } from './ipc';
import { createTrustedUrlCheck, secureWebPreferences } from './security';
import { getDeviceStatus } from './services/devices';
import { getSyncStatus } from './services/sync';
import type { PrinterDriver } from './services/printing/driver';
import { ElectronPrinterDriver } from './services/printing/electron-driver';
import { SimulatedPrinterDriver } from './services/printing/simulated-driver';

const APP_NAME = 'PharmaPro POS';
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

  database = initLocalDatabase(join(app.getPath('userData'), 'data'), SQLITE_MIGRATIONS);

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

  const backend = createBackend({
    db: database.db,
    appInfo: (): AppInfo => ({
      appName: APP_NAME,
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      isPackaged: app.isPackaged,
      milestone: 'M2B-1',
    }),
    databaseStatus: () =>
      database?.status() ?? { state: 'error', path: null, message: 'Local database not started.' },
    deviceStatus: getDeviceStatus,
    syncStatus: () => getSyncStatus(database?.db),
    printerDriver,
    // Development/test only: a short driver timeout to exercise the "uncertain" path quickly.
    ...(!app.isPackaged && process.env['PHARMAPRO_PRINT_TIMEOUT_MS']
      ? { printTimeoutMs: Number(process.env['PHARMAPRO_PRINT_TIMEOUT_MS']) }
      : {}),
  });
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
  database?.close();
  database = null;
});
