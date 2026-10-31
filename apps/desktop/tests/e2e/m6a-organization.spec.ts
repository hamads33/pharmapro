import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/** M6A: the installation's organization, branch and main counter are visible in Settings. */
test('Settings shows the organization, this computer’s branch, its main counter and your role', async () => {
  const { app, page } = await launchDesktop();
  try {
    await setupAdmin(page);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: 'Organization & branch' })
      .click();
    const panel = page.getByTestId('organization');
    await expect(panel).toContainText('My pharmacy');
    await expect(panel).toContainText(/code [0-9A-F]{4}/);
    await expect(panel).toContainText('Organization administrator (all branches)');
    await expect(panel).toContainText('Counter 1 (no. 1)');
    await expect(panel).toContainText('Main PC — keeps the branch records');
    await expect(panel).toContainText('This computer');
  } finally {
    await app.close();
  }
});
