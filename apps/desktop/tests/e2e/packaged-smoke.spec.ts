import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

/**
 * Opt-in smoke test of a PACKAGED build (electron-builder output; asar; app.isPackaged = true):
 *   PACKAGED_APP=apps/desktop/dist-linux-smoke/linux-unpacked/@pharmaprodesktop xvfb-run -a npx playwright test packaged
 * It proves the packaged code path (bundled migrations, data location, development overrides
 * ignored). It does NOT prove anything about Windows; the Windows installer is verified on a PC.
 */
const exe = process.env['PACKAGED_APP'];
test.skip(!exe, 'set PACKAGED_APP to a packaged executable');

test('packaged build: installed-mode data location, development overrides ignored, schema migrated', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pharmapro-packaged-home-'));
  const ignored = mkdtempSync(join(tmpdir(), 'pharmapro-ignored-'));
  const app = await electron.launch({
    executablePath: exe!,
    args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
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
    },
  });
  try {
    const page = await app.firstWindow();
    // M5: the licence activation screen comes first. This build does not enforce licensing,
    // so it can be skipped (with an explanation); development overrides cannot change that.
    await expect(page.getByRole('heading', { name: 'Activate PharmaPro' })).toBeVisible();
    await expect(
      page.getByText('Licensing is not enforced in this version of PharmaPro.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Continue without activating' }).click();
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
    await expect(page.getByTestId('db-status')).toContainText('schema v9');
    // No simulated printer in an installed build.
    await expect(page.getByText('PharmaPro Simulated Receipt Printer')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
