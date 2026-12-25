import { expect, test } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

/** Reports and Sales history: a custom single day or date range, chosen in a small popover. */
test('custom single day and date range on Reports and Sales history', async () => {
  const { app, page } = await launchDesktop({ width: 1366, height: 768 });
  try {
    await setupAdmin(page);
    /** With OUT_DIR set, screenshots for review (page scrolled to the top). */
    const shot = async (name: string) => {
      const out = process.env['OUT_DIR'];
      if (!out) return;
      await page
        .locator('main .overflow-y-auto')
        .first()
        .evaluate((e) => e.scrollTo(0, 0));
      await page.screenshot({ path: `${out}/${name}.png` });
    };
    const nav = (n: string) =>
      page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: n, exact: true })
        .click();
    await nav('Reports');
    const periods = page.getByRole('tablist', { name: 'Period' });
    await periods.getByRole('tab', { name: /Custom/ }).click();
    const pop = page.getByRole('dialog', { name: 'Choose dates' });
    await expect(pop).toBeVisible();

    // Choose dates through the themed calendar; dates before From are disabled.
    await pop.getByRole('radio', { name: 'Date range' }).click();
    const choose = async (label: string, date: string) => {
      await pop.getByLabel(label, { exact: true }).click();
      const calendar = pop.getByRole('dialog', { name: 'Calendar' });
      for (
        let i = 0;
        i < 24 && !(await calendar.getByRole('button', { name: date, exact: true }).count());
        i++
      ) {
        await calendar.getByRole('button', { name: 'Previous month' }).click();
      }
      await calendar.getByRole('button', { name: date, exact: true }).click();
    };
    await choose('From', '2026-10-10');
    await pop.getByLabel('To', { exact: true }).click();
    const calendar = pop.getByRole('dialog', { name: 'Calendar' });
    for (
      let i = 0;
      i < 24 && !(await calendar.getByRole('button', { name: '2026-10-01', exact: true }).count());
      i++
    ) {
      await calendar.getByRole('button', { name: 'Previous month' }).click();
    }
    await expect(calendar.getByRole('button', { name: '2026-10-01', exact: true })).toBeDisabled();
    await calendar.getByRole('button', { name: '2026-10-15', exact: true }).click();
    await expect(pop.getByText('1–15 Oct 2026 · 6 days')).toHaveCount(0); // 10–15 Oct
    await expect(pop.getByText('10–15 Oct 2026 · 6 days')).toBeVisible();
    await shot('reports-custom-popover');
    await pop.getByRole('button', { name: 'Show' }).click();
    await expect(pop).toBeHidden();
    await expect(periods.getByRole('tab', { name: /10–15 Oct 2026/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText('10–15 Oct 2026 ·').first()).toBeVisible(); // header says which dates
    await shot('reports-custom-applied');

    // Single day via a quick choice; Escape closes without changing anything.
    await periods.getByRole('tab', { name: /10–15 Oct 2026/ }).click();
    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await periods.getByRole('tab', { name: /10–15 Oct 2026/ }).click();
    await pop.getByRole('button', { name: 'Yesterday' }).click();
    await expect(periods.getByRole('tab', { name: /Custom|\d+ \w{3} \d{4}/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // Presets still work and clear the custom range.
    await periods.getByRole('tab', { name: 'This week' }).click();
    await expect(periods.getByRole('tab', { name: /Custom/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    // Sales history uses the same picker.
    await nav('Sales');
    const sp = page.getByRole('tablist', { name: 'Period' });
    await expect(sp.getByRole('tab', { name: 'Today' })).toHaveAttribute('aria-selected', 'true');
    await sp.getByRole('tab', { name: /Custom/ }).click();
    await page
      .getByRole('dialog', { name: 'Choose dates' })
      .getByRole('button', { name: 'Last month' })
      .click();
    await expect(page.getByText('No sales on these dates')).toBeVisible();
  } finally {
    await app.close();
  }
});
