import { _electron as electron, expect, test } from '@playwright/test';

/**
 * Opt-in smoke test of the INSTALLED test-data edition (run by CI on Windows after a silent
 * install of PharmaPro-POS-TestData-Setup-*.exe):
 *   INSTALLED_TEST_DATA_APP="%LOCALAPPDATA%\Programs\PharmaPro POS Test Data\PharmaPro POS Test Data.exe"
 * Proves: the installed app starts, uses its own data folder, ignores development overrides,
 * and preloads the DRAP catalogue on first-time setup.
 */
const exe = process.env['INSTALLED_TEST_DATA_APP'];
test.skip(!exe, 'set INSTALLED_TEST_DATA_APP to the installed test-data executable');
test.setTimeout(240_000);

test('installed test-data edition: own data folder, catalogue preloaded and sellable at DRAP prices', async () => {
  const app = await electron.launch({
    executablePath: exe!,
    args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    env: {
      ...process.env,
      // Must be ignored by an installed build:
      PHARMAPRO_TEST_CATALOG: 'C:\\nonexistent\\catalog.json',
      PHARMAPRO_LICENSE_ENFORCE: '1',
    },
  });
  try {
    const page = await app.firstWindow();
    const info = await app.evaluate(({ app: a }) => ({
      packaged: a.isPackaged,
      userData: a.getPath('userData'),
      name: a.getName(),
    }));
    expect(info.packaged).toBe(true);
    expect(info.name).toBe('PharmaPro POS Test Data');
    expect(info.userData).toMatch(/[\\/]PharmaPro POS Test Data$/);
    await page
      .getByRole('heading', { name: /Activate Behtreen POS|Create the administrator account/ })
      .first()
      .waitFor();
    if (await page.getByRole('heading', { name: 'Activate Behtreen POS' }).isVisible())
      await page.getByRole('button', { name: 'Continue without activating' }).click();
    await page.getByLabel('Full name').fill('Test Admin');
    await page.getByLabel('Username').fill('owner');
    await page.getByLabel('Password', { exact: true }).fill('owner-pass-1');
    await page.getByLabel('Confirm password').fill('owner-pass-1');
    await page.getByRole('button', { name: 'Create administrator and sign in' }).click();
    await page.waitForSelector('#medicine-search');
    // The catalogue fills in the background: a product from DRAP's first page appears with its price.
    await expect(async () => {
      await page.locator('#medicine-search').fill('');
      await page.locator('#medicine-search').fill('Equirab');
      await expect(page.getByText(/Equirab 1000 IU\/5 ml/).first()).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 180_000 });
    await expect(page.getByText(/2,137\.88/).first()).toBeVisible();
  } catch (error) {
    // Evidence for CI (uploaded on failure): what the window showed.
    const page = app.windows()[0];
    if (page) await page.screenshot({ path: 'test-results/installed-test-data-failure.png' });
    throw error;
  } finally {
    await app.close();
  }
});
