import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
}

/** Starts the built desktop app with an isolated, throwaway user-data directory. */
export async function launchDesktop(
  options: {
    width?: number;
    height?: number;
    userDataDir?: string;
    /** Extra environment, e.g. the simulated printer for printing tests. */
    env?: Record<string, string>;
  } = {},
): Promise<LaunchedApp> {
  const userDataDir = options.userDataDir ?? mkdtempSync(join(tmpdir(), 'pharmapro-e2e-'));
  // Launch the app directory (package.json "main" -> out/main/index.js), as a packaged build does.
  const args = [resolve(import.meta.dirname, '../..')];
  // Containers often run as root, where Chromium's OS sandbox cannot start. Renderer
  // isolation (contextIsolation, sandbox: true in webPreferences) is unaffected.
  if (process.env['PHARMAPRO_E2E_NO_SANDBOX'] === '1' || process.getuid?.() === 0)
    args.unshift('--no-sandbox');
  const app = await electron.launch({
    args,
    env: {
      ...process.env,
      PHARMAPRO_USER_DATA_DIR: userDataDir,
      PHARMAPRO_START_MAXIMIZED: '0',
      ...options.env,
    },
  });
  const page = await app.firstWindow();
  if (options.width && options.height) {
    const { width, height } = options;
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height);
      },
      { width, height },
    );
  }
  await page.waitForSelector('main');
  return { app, page, userDataDir };
}
