import { expect, test } from '@playwright/test';

// No API here (network mocked): the dashboard must say so and never show figures.

test('cloud unreachable: honest message, no invented figures', async ({ page }) => {
  await page.route('**/owner/v1/**', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Cannot reach the PharmaPro cloud' }),
  ).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/Rs\s?\d/);
});

test('signed out: the sign-in page is shown; reports are not reachable', async ({ page }) => {
  await page.route('**/owner/v1/**', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'unauthenticated', message: 'Sign in to continue.' }),
    }),
  );
  await page.goto('/#/sales');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/Rs\s?\d/);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
