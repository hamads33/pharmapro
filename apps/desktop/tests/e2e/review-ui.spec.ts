import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M1 release review: the approved M0 cashier-first checkout must be preserved. These are
 * measurable layout/keyboard invariants, checked on the real app at the four target sizes.
 */
const SIZES = [
  { width: 1024, height: 640 },
  { width: 1366, height: 768 },
  { width: 1600, height: 900 },
  { width: 1920, height: 1080 },
];

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return b;
}

for (const size of SIZES) {
  test(`checkout layout and keys preserved at ${size.width}x${size.height}`, async () => {
    const { app, page } = await launchDesktop(size);
    await setupAdmin(page);
    await seedCatalog(page);
    const search = page.locator('#medicine-search');
    await page.keyboard.press('F2');
    await expect(search).toBeFocused();
    // Measure the settled layout, not a frame of the page-in animation.
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== 'running'),
    );

    // Shell proportions (density pass, Nov 2026): 72px title header, 72px rail column (60px
    // floating rail inset 12px), 28px footer. Fixed sizes: wide screens get more rows, not
    // bigger components.
    expect((await box(page, 'header')).height).toBe(72);
    expect((await box(page, 'nav[aria-label="Main"]')).width).toBe(72);
    expect((await box(page, 'footer >> nth=-1')).height).toBe(28);
    for (const label of [
      'Checkout',
      'Sales',
      'Products',
      'Inventory',
      'Purchases',
      'Suppliers',
      'Returns',
      'Reports',
      'Sync',
      'Settings',
    ]) {
      await expect(
        page
          .getByRole('navigation', { name: 'Main' })
          .getByRole('button', { name: label, exact: true }),
      ).toBeVisible();
    }

    // Scan field 52px; the bill panel is clamp(21rem, 32%, 420px): never wider than 420px.
    const field = await box(page, 'div:has(> #medicine-search)');
    expect(field.height).toBe(52);
    const cart = await box(page, 'aside[aria-label="Current bill"]');
    const main = await box(page, 'main');
    expect(cart.width).toBeGreaterThanOrEqual(336);
    expect(cart.width).toBeLessThanOrEqual(420);
    // 32% of the checkout area (max 1840px) inside its 20px left and 24px right gutters.
    expect(
      Math.abs(cart.width - Math.min(420, Math.max(336, (Math.min(main.width, 1840) - 44) * 0.32))),
    ).toBeLessThan(2);

    // A long bill: total and the dominant action stay inside the window (list scrolls instead).
    // 6 scans + 6 searches choosing the smallest unit; 2 of those merge into scanned lines → 10 lines.
    const codes = [
      '2900000000014',
      '2900000000021',
      '2900000000038',
      '2900000000076',
      '2900000000113',
      '2900000000144',
    ];
    for (const code of codes) {
      await search.fill(code);
      await search.press('Enter');
    }
    for (const q of [
      'paramol 500',
      'paramol extra',
      'omepra',
      'paramol kids',
      'enoxa',
      'calcivit',
    ]) {
      await search.fill(q);
      await expect(page.getByText(`for “${q}”`)).toBeVisible(); // results for THIS query
      await page.getByRole('option').first().getByRole('group').getByRole('button').last().click();
      await search.press('Enter');
    }
    await expect(page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem')).toHaveCount(
      10,
    );
    const pay = await box(page, 'button:has-text("Review payment")');
    expect(pay.y + pay.height).toBeLessThanOrEqual(size.height - 28);
    await expect(page.getByText('Total', { exact: true })).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // Approved key map (Q-01): F1 help, F4 payment, Esc back to scanning, F6 sales, F2 back to search.
    await page.keyboard.press('F1');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('F4');
    await expect(page.getByLabel('Cash received')).toBeFocused();
    await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();
    await page.keyboard.press('F6');
    await expect(page.getByRole('heading', { name: 'Sales history' })).toBeVisible();
    await page.keyboard.press('F2');
    await expect(search).toBeFocused();
    await expect(page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem')).toHaveCount(
      10,
    );
    await app.close();
  });
}

/**
 * Optional: real-app latency on a large catalog prepared by the perf benchmark:
 *   PERF=1 PERF_DB_DIR=/tmp/big pnpm --filter @pharmapro/desktop exec vitest run electron/main/review/catalog-perf
 *   REVIEW_LARGE_DB=/tmp/big xvfb-run -a pnpm --filter @pharmapro/desktop exec playwright test review-ui
 */
test('large catalog: scan and search latency in the real app', async () => {
  const dir = process.env['REVIEW_LARGE_DB'];
  test.skip(!dir, 'set REVIEW_LARGE_DB to a userData dir created by the perf benchmark');
  const { app, page } = await launchDesktop({ width: 1366, height: 768, userDataDir: dir! });
  await signIn(page, 'owner', 'password-1');
  const search = page.locator('#medicine-search');
  const lines = page.getByRole('list', { name: 'Bill lines' }).getByRole('listitem');
  const scans: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const code = `896${String(1_000_000_000 + i * 211).padStart(10, '0')}`;
    const before = await lines.count();
    const t0 = Date.now();
    await search.fill(code);
    await search.press('Enter');
    await expect(lines).toHaveCount(before + 1);
    scans.push(Date.now() - t0);
  }
  const searches: number[] = [];
  for (const q of ['amox', 'para', 'ome', 'metfo', 'cet']) {
    await search.fill('');
    const t0 = Date.now();
    await search.fill(q);
    await expect(page.getByText(new RegExp(`for “${q}”`))).toBeVisible();
    searches.push(Date.now() - t0);
  }
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Products', exact: true })
    .click();
  const t0 = Date.now();
  await expect(page.getByText(/Showing 500 of 6,000/)).toBeVisible();
  const productsMs = Date.now() - t0;
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Inventory', exact: true })
    .click();
  const t1 = Date.now();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  const inventoryMs = Date.now() - t1;
  const sorted = [...scans].sort((a, b) => a - b);

  // In-renderer timing (excludes Playwright overhead): Enter keydown → new bill line in the DOM.
  await page.keyboard.press('F2');
  await page.evaluate(() => {
    const w = window as unknown as { __scan: number[]; __t: number };
    w.__scan = [];
    const input = document.getElementById('medicine-search')!;
    input.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') w.__t = performance.now();
    });
    const list = document.querySelector('[aria-label="Bill lines"]')!;
    new MutationObserver(() => w.__scan.push(performance.now() - w.__t)).observe(list, {
      childList: true,
    });
  });
  for (let i = 20; i < 40; i += 1) {
    const before = await lines.count();
    await search.pressSequentially(
      `896${String(1_000_000_000 + ((i * 211) % 6000)).padStart(10, '0')}`,
      { delay: 5 },
    );
    await search.press('Enter');
    await expect(lines).toHaveCount(before + 1);
  }
  const inApp = (
    await page.evaluate(() => (window as unknown as { __scan: number[] }).__scan)
  ).sort((a, b) => a - b);
  console.info(
    JSON.stringify({
      e2eScanMs: { p50: sorted[10], max: sorted[19] },
      inAppScanMs: {
        p50: Math.round(inApp[10]!),
        p95: Math.round(inApp[18]!),
        max: Math.round(inApp[inApp.length - 1]!),
      },
      e2eSearchMs: searches,
      productsPageMs: productsMs,
      inventoryPageMs: inventoryMs,
    }),
  );
  expect(inApp[18]!).toBeLessThan(100);
  expect(sorted[19]).toBeLessThan(500);
  await app.close();
});
