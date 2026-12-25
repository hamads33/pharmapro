import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

/**
 * Opt-in smoke test of a PACKAGED build (electron-builder output; asar; app.isPackaged = true):
 *   PACKAGED_APP=apps/desktop/dist-linux-smoke/linux-unpacked/@pharmaprodesktop xvfb-run -a npx playwright test packaged
 * Windows: point PACKAGED_APP at the executable in win-unpacked, never the NSIS installer.
 * This exercises the packaged runtime, not the installer or its shortcuts.
 */
const exe = process.env['PACKAGED_APP'];
test.skip(!exe, 'set PACKAGED_APP to a packaged executable');
test.skip(!['linux', 'win32'].includes(process.platform), 'No isolated profile on this platform');

// Windows resolves roaming AppData via Known Folders, ignoring HOME and XDG_CONFIG_HOME.
// Wrap the unmodified archive in a disposable copy. Redirect AppData before importing any
// application code; the production executable and its environment policy stay unchanged.
function isolatedWindowsBuild(executable: string, home: string) {
  const source = dirname(resolve(executable));
  if (basename(source) !== 'win-unpacked' || basename(executable) !== 'PharmaPro POS.exe')
    throw new Error('Expected win-unpacked/PharmaPro POS.exe');
  const copy = join(home, 'client');
  cpSync(source, copy, { recursive: true });
  const resources = join(copy, 'resources');
  const wrapper = join(resources, 'app');
  mkdirSync(wrapper);
  renameSync(join(resources, 'app.asar'), join(wrapper, 'client.asar'));
  const config = join(home, '.config');
  mkdirSync(config);
  writeFileSync(
    join(wrapper, 'package.json'),
    JSON.stringify({
      name: 'isolated-smoke-test',
      productName: 'PharmaPro POS',
      type: 'module',
      main: 'index.js',
    }),
  );
  writeFileSync(
    join(wrapper, 'index.js'),
    [
      "import { app } from 'electron';",
      "app.setPath('appData', " + JSON.stringify(config) + ');',
      "await import('./client.asar/out/main/index.js');",
    ].join('\n'),
  );
  return join(copy, basename(executable));
}

test('packaged build: installed-mode data location, development overrides ignored, schema migrated', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pharmapro-packaged-home-'));
  const ignored = join(home, 'ignored');
  mkdirSync(ignored);
  const windows = process.platform === 'win32';
  const app = await electron.launch({
    executablePath: windows ? isolatedWindowsBuild(exe!, home) : exe!,
    args: windows
      ? ['--user-data-dir=' + join(home, 'session')]
      : process.getuid?.() === 0
        ? ['--no-sandbox']
        : [],
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      // All of these must be ignored by an installed build:
      PHARMAPRO_USER_DATA_DIR: ignored,
      PHARMAPRO_SIMULATED_PRINTER: '1',
      PHARMAPRO_INSECURE_SECRET_STORE: '1',
      PHARMAPRO_ALLOW_HTTP_SYNC: '1',
      PHARMAPRO_E2E_HOOKS: '1',
      ELECTRON_RENDERER_URL: 'http://127.0.0.1:1',
      PHARMAPRO_LICENSE_ENFORCE: '1',
      PHARMAPRO_LICENSE_DEV_KEYS: '{"evil":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}',
      PHARMAPRO_LICENSE_SERVER_URL: 'http://127.0.0.1:1',
    },
  });
  try {
    const page = await app.firstWindow();
    // M5: the licence activation screen comes first when the OS can protect the device key
    // (Windows DPAPI). Either way this build does not enforce licensing: it can be skipped, and
    // development overrides (PHARMAPRO_LICENSE_*) cannot change that.
    const first = page.getByRole('heading', {
      name: /Activate PharmaPro|Create the administrator account/,
    });
    await first.first().waitFor();
    if (await page.getByRole('heading', { name: 'Activate PharmaPro' }).isVisible()) {
      await expect(
        page.getByText('Licensing is not enforced in this version of PharmaPro.'),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Continue without activating' }).click();
    }
    await expect(
      page.getByRole('heading', { name: 'Create the administrator account' }),
    ).toBeVisible();
    const info = await app.evaluate(({ app: a }) => ({
      packaged: a.isPackaged,
      userData: a.getPath('userData'),
    }));
    expect(info.packaged).toBe(true);
    expect(info.userData).toBe(join(home, '.config', 'PharmaPro POS'));
    expect(existsSync(join(info.userData, 'data', 'pharmapro.sqlite'))).toBe(true);
    expect(readdirSync(ignored)).toEqual([]);
    // Test hooks are absent in an installed build.
    expect(
      await app.evaluate(
        () => typeof (globalThis as Record<string, unknown>)['__pharmaproPrinter'],
      ),
    ).toBe('undefined');
    await page.getByLabel('Full name').fill('Smoke Admin');
    await page.getByLabel('Username').fill('owner');
    await page.getByLabel('Password', { exact: true }).fill('owner-pass-1');
    await page.getByLabel('Confirm password').fill('owner-pass-1');
    await page.getByRole('button', { name: 'Create administrator and sign in' }).click();
    await page.waitForSelector('#medicine-search');
    await expect(page.getByText('No products in the catalog yet')).toBeVisible();
    await expect(page.getByTestId('db-status')).toContainText('schema v20');
    // No simulated printer in an installed build.
    await expect(page.getByText('PharmaPro Simulated Receipt Printer')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
