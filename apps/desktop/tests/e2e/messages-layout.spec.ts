import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin } from './seed';

/**
 * Feedback messages never overlap other content: under the search bar the keyboard hints and
 * the message share one fixed 28px row (one or the other, never both), and nothing moves when
 * a message appears. Each message type is checked at 1366x768 and 1920x1080; with OUT_DIR set,
 * every state is also screenshotted.
 */
test.setTimeout(180_000);

const LONG =
  'BRUFEN DS SUSPENSION 120ML ORANGE FLAVOUR PAEDIATRIC SUGAR FREE WITH DOSING CUP AND SYRINGE';

type Box = { x: number; y: number; width: number; height: number };
const box = async (page: Page, sel: string): Promise<Box> => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  // Whole pixels: sub-pixel noise is not a layout shift.
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
  };
};

async function seedOutOfStock(page: Page) {
  await page.evaluate(async (brand) => {
    const api = (
      window as unknown as {
        pharmacy: Record<string, (i: unknown) => Promise<{ ok: boolean; error?: unknown }>>;
      }
    ).pharmacy;
    const id = () => crypto.randomUUID();
    const unit = id();
    const r = await api['saveProduct']!({
      id: id(),
      brandName: brand,
      strength: '',
      dosageForm: 'Suspension',
      genericName: 'Ibuprofen',
      manufacturer: '',
      sku: '',
      baseUnitPlural: 'bottles',
      units: [
        { id: unit, label: 'Bottle', baseUnitsPerUnit: 1, pricePaisa: 25000, isSellable: true },
      ],
      defaultUnitId: unit,
      barcodes: [{ code: '2920000000016', unitId: unit }],
      lowStockThresholdBase: null,
      isActive: true,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
  }, LONG);
}

for (const size of [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
]) {
  test(`messages stay in their slot at ${size.width}x${size.height}`, async () => {
    const { app, page } = await launchDesktop(size);
    const out = process.env['OUT_DIR'];
    try {
      await setupAdmin(page);
      await seedCatalog(page);
      await seedOutOfStock(page);
      await page.keyboard.press('F2');
      const search = page.locator('#medicine-search');
      await expect(search).toBeFocused();
      const slotSel = 'div:has(> #medicine-search-hint)';
      const msg = page.getByTestId('search-message');
      const hints = page.locator('#medicine-search-hint');
      await search.fill('p'); // typing reloads the workspace after seeding
      await search.fill('');
      await expect(page.getByRole('region', { name: 'Quick picks' })).toBeVisible();
      const settled = () =>
        page.waitForFunction(() =>
          document.getAnimations().every((x) => x.playState !== 'running'),
        );
      await settled();
      const baseSearch = await box(page, 'div:has(> #medicine-search)');
      const baseSlot = await box(page, slotSel);
      const baseBill = await box(page, 'aside[aria-label="Current bill"]');
      expect(baseSlot.height).toBe(28);

      const check = async (state: string, tone: 'ok' | 'warn' | 'error', text: RegExp) => {
        await expect(msg).toHaveAttribute('data-tone', tone);
        await expect(msg).toContainText(text);
        await page.waitForTimeout(200); // crossfade done
        await settled();
        // One or the other: the hints are hidden while a message is shown.
        await expect(hints).toBeHidden();
        const slot = await box(page, slotSel);
        const m = await box(page, '[data-testid="search-message"]');
        expect(slot).toEqual(baseSlot); // fixed height, no layout jump
        expect(await box(page, 'div:has(> #medicine-search)')).toEqual(baseSearch);
        expect((await box(page, 'aside[aria-label="Current bill"]')).y).toBe(baseBill.y);
        // The message stays inside its slot and on one line (ellipsis, full text in tooltip).
        expect(m.y).toBeGreaterThanOrEqual(slot.y);
        expect(m.y + m.height).toBeLessThanOrEqual(slot.y + slot.height + 0.5);
        expect(m.x + m.width).toBeLessThanOrEqual(slot.x + slot.width + 0.5);
        expect(m.height).toBeLessThanOrEqual(28);
        if (out) await page.screenshot({ path: `${out}/${size.width}-${state}.png` });
      };

      // Success: a scan adds the item.
      await search.fill('2900000000014');
      await search.press('Enter');
      await check('success', 'ok', /Added Paramol 500 mg/);

      // Warning: unknown barcode.
      await search.fill('2900000099998');
      await search.press('Enter');
      await check('warning', 'warn', /Barcode not found/);

      // Error: out of stock, with a very long name (ellipsis, full text in the tooltip).
      await search.fill('2920000000016');
      await search.press('Enter');
      await check('error-long', 'error', /is out of stock$/);
      await expect(msg).toHaveAttribute(
        'title',
        /^Brufen DS Suspension 120 ml Orange .* is out of stock$/,
      );

      // Rapid repeated scans: one line, quantity grows, the slot never grows.
      for (let i = 0; i < 6; i++) {
        await search.fill('2900000000076');
        await search.press('Enter');
      }
      await check('rapid-scans', 'ok', /Updated Omepra 20 mg · Strip × 6/);
      // Toasts never stack duplicate copies and never exceed three.
      expect(await page.getByTestId('toasts').locator('> *').count()).toBeLessThanOrEqual(3);

      // When the confirmation fades, the hints come back in the same row.
      await expect(hints).toBeVisible({ timeout: 5000 });
      expect(await box(page, slotSel)).toEqual(baseSlot);
      if (out) await page.screenshot({ path: `${out}/${size.width}-hints-back.png` });
    } finally {
      await app.close();
    }
  });
}
