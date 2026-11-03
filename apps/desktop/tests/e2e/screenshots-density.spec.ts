import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { launchDesktop } from './launch';
import { setupAdmin } from './seed';

// Density review: the Sale screen with the full DRAP test-data catalogue and real bills, at
// 1366x768 and 1920x1080. Run with SCREENSHOTS=1 (OUT_DIR overrides the output folder).
test.skip(process.env['SCREENSHOTS'] !== '1', 'set SCREENSHOTS=1 to capture review screenshots');
test.setTimeout(240_000);

const OUT =
  process.env['OUT_DIR'] ?? resolve(import.meta.dirname, '../../../../docs/screenshots/density');
const CATALOG = resolve(import.meta.dirname, '../../test-data/drap-catalog.json');

/** Products as they look in a real imported pharmacy database: ALL CAPS, leading '*', pack
 *  sizes inside the name, mixed dosage forms, some out of stock. */
async function seedRealWorld(page: Page) {
  await page.evaluate(async () => {
    const api = (
      window as unknown as {
        pharmacy: Record<
          string,
          (i: unknown) => Promise<{ ok: boolean; data?: unknown; error?: unknown }>
        >;
      }
    ).pharmacy;
    const must = async (m: string, i: unknown) => {
      const r = await api[m]!(i);
      if (!r.ok) throw new Error(`${m}: ${JSON.stringify(r.error)}`);
      return r.data as { id: string; units: Array<{ id: string; label: string }> };
    };
    const id = () => crypto.randomUUID();
    const rows: Array<[string, string, string, number, number, number]> = [
      // brand, form, base unit, units per pack, pack price (paisa), packs in stock
      ['*AUGMENTIN 625MG TAB 2X6', 'Tablet', 'Tablet', 12, 46089, 12],
      ['*PANADOL 500MG TAB 20X10', 'Tablet', 'Tablet', 200, 165000, 6],
      ['BRUFEN 400MG TAB 3X10', 'Tablet', 'Tablet', 30, 18990, 9],
      ['RISEK 20MG CAP 14S', 'Capsule', 'Capsule', 14, 43120, 7],
      ['ARINAC FORTE TAB 1X10', 'Tablet', 'Tablet', 10, 9500, 20],
      ['VENTOLIN INHALER 100MCG', 'Inhaler', 'Inhaler', 1, 48500, 4],
      ['*CALPOL 120MG/5ML SYP 60ML', 'Syrup', 'Bottle', 1, 11500, 15],
      ['AMOXIL 250MG/5ML SUSP 90ML', 'Suspension', 'Bottle', 1, 16800, 8],
      ['DEPO-MEDROL 40MG INJ 1ML', 'Injection', 'Vial', 1, 39000, 3],
      ['POLYFAX SKIN OINT 20G', 'Ointment', 'Tube', 1, 27500, 10],
      ['OTOSPORIN EAR DROPS 5ML', 'Drops', 'Bottle', 1, 21000, 6],
      ['FLAGYL DS 400MG TAB 2X10', 'Tablet', 'Tablet', 20, 32040, 5],
      ['INSULIN MIXTARD 30/70 100IU 10ML', 'Injection', 'Vial', 1, 145000, 2],
      ['NEUROBION TAB 3X10', 'Tablet', 'Tablet', 30, 41000, 11],
      ['*SURBEX Z TAB 30S', 'Tablet', 'Tablet', 30, 52000, 0],
      ['XYNOSINE NASAL SPRAY 0.1%', 'Spray', 'Bottle', 1, 19500, 0],
      ['GRAVINATE 50MG TAB 10X10', 'Tablet', 'Tablet', 100, 98000, 0],
      ['CALCIUM SANDOZ 500MG EFF TAB 10S', 'Effervescent tablet', 'Tablet', 10, 36500, 14],
    ];
    const codes: Record<string, string> = {
      '*AUGMENTIN 625MG TAB 2X6': '2910000000017',
      '*PANADOL 500MG TAB 20X10': '2910000000024',
      'BRUFEN 400MG TAB 3X10': '2910000000031',
      'RISEK 20MG CAP 14S': '2910000000048',
      'ARINAC FORTE TAB 1X10': '2910000000055',
      'VENTOLIN INHALER 100MCG': '2910000000062',
      '*CALPOL 120MG/5ML SYP 60ML': '2910000000079',
      'AMOXIL 250MG/5ML SUSP 90ML': '2910000000086',
      'DEPO-MEDROL 40MG INJ 1ML': '2910000000093',
      'POLYFAX SKIN OINT 20G': '2910000000109',
      'OTOSPORIN EAR DROPS 5ML': '2910000000116',
      'FLAGYL DS 400MG TAB 2X10': '2910000000123',
      'INSULIN MIXTARD 30/70 100IU 10ML': '2910000000130',
      'NEUROBION TAB 3X10': '2910000000147',
      '*SURBEX Z TAB 30S': '2910000000154',
      'XYNOSINE NASAL SPRAY 0.1%': '2910000000161',
      'GRAVINATE 50MG TAB 10X10': '2910000000178',
      'CALCIUM SANDOZ 500MG EFF TAB 10S': '2910000000185',
    };
    for (const [brand, form, base, factor, price, stock] of rows) {
      const units =
        factor > 1
          ? [
              {
                id: id(),
                label: base,
                baseUnitsPerUnit: 1,
                pricePaisa: Math.round(price / factor),
                isSellable: true,
              },
              {
                id: id(),
                label: 'Pack',
                baseUnitsPerUnit: factor,
                pricePaisa: price,
                isSellable: true,
              },
            ]
          : [{ id: id(), label: base, baseUnitsPerUnit: 1, pricePaisa: price, isSellable: true }];
      const prod = await must('saveProduct', {
        id: id(),
        brandName: brand,
        strength: '',
        dosageForm: form,
        genericName: '',
        manufacturer: '',
        sku: '',
        baseUnitPlural: base.toLowerCase() + 's',
        units,
        defaultUnitId: units[units.length - 1]!.id,
        barcodes: [{ code: codes[brand]!, unitId: units[units.length - 1]!.id }],
        lowStockThresholdBase: factor * 3,
        isActive: true,
      });
      if (stock > 0)
        await must('recordOpeningStock', {
          requestId: id(),
          productId: prod.id,
          unitId: (prod.units.find((u) => u.label === 'Pack') ?? prod.units[0]!).id,
          quantity: stock,
          batchNo: 'B-' + brand.slice(1, 5),
          expiryDate: '2027-12-31',
          unitCostPaisa: null,
          sourceNote: 'Opening shelf count',
          acknowledgeExpired: false,
        });
    }
  });
}

const CODES: Record<string, string> = {
  '*AUGMENTIN 625MG TAB 2X6': '2910000000017',
  '*PANADOL 500MG TAB 20X10': '2910000000024',
  'BRUFEN 400MG TAB 3X10': '2910000000031',
  'RISEK 20MG CAP 14S': '2910000000048',
  'ARINAC FORTE TAB 1X10': '2910000000055',
  'VENTOLIN INHALER 100MCG': '2910000000062',
  '*CALPOL 120MG/5ML SYP 60ML': '2910000000079',
  'AMOXIL 250MG/5ML SUSP 90ML': '2910000000086',
  'DEPO-MEDROL 40MG INJ 1ML': '2910000000093',
  'POLYFAX SKIN OINT 20G': '2910000000109',
  'OTOSPORIN EAR DROPS 5ML': '2910000000116',
  'FLAGYL DS 400MG TAB 2X10': '2910000000123',
  'INSULIN MIXTARD 30/70 100IU 10ML': '2910000000130',
  'NEUROBION TAB 3X10': '2910000000147',
  '*SURBEX Z TAB 30S': '2910000000154',
  'XYNOSINE NASAL SPRAY 0.1%': '2910000000161',
  'GRAVINATE 50MG TAB 10X10': '2910000000178',
  'CALCIUM SANDOZ 500MG EFF TAB 10S': '2910000000185',
};
async function scan(page: Page, brand: string) {
  const s = page.locator('#medicine-search');
  await s.fill(CODES[brand]!);
  await s.press('Enter');
  await expect(s).toHaveValue('');
}
async function add(page: Page, q: string, enter = true) {
  const s = page.locator('#medicine-search');
  // The first search waits for the test-data catalogue import to finish.
  await expect(async () => {
    await s.fill('');
    await s.fill(q);
    await expect(page.getByRole('option').first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 90_000 });
  if (enter) await s.press('Enter');
}
async function pay(page: Page) {
  await page.keyboard.press('F4');
  const cash = page.getByLabel('Cash received');
  await expect(cash).toBeFocused();
  await cash.fill('100000');
  await cash.press('Enter');
  await page.keyboard.press('Escape');
}

for (const size of [
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
]) {
  test(`density ${size.name}`, async () => {
    const { app, page, userDataDir } = await launchDesktop({
      ...size,
      env: { PHARMAPRO_TEST_CATALOG: CATALOG },
    });
    try {
      await setupAdmin(page);
      await page.evaluate(() =>
        (
          window as unknown as { pharmacy: { savePharmacyProfile(i: unknown): Promise<unknown> } }
        ).pharmacy.savePharmacyProfile({
          name: 'Misbah Pharmacy',
          address1: 'Main Bazaar',
          address2: '',
          phone: '',
          licenceNo: '',
          footer: '',
        }),
      );
      await seedRealWorld(page);
      for (const bill of [
        ['*PANADOL 500MG TAB 20X10', '*AUGMENTIN 625MG TAB 2X6'],
        ['BRUFEN 400MG TAB 3X10'],
        ['RISEK 20MG CAP 14S', 'ARINAC FORTE TAB 1X10', 'VENTOLIN INHALER 100MCG'],
        ['*CALPOL 120MG/5ML SYP 60ML', 'NEUROBION TAB 3X10'],
        ['FLAGYL DS 400MG TAB 2X10'],
      ]) {
        for (const b of bill) await scan(page, b);
        await pay(page);
      }
      await expect(page).toHaveTitle('PharmaPro POS — Misbah Pharmacy');
      await page.keyboard.press('F2');
      await page.waitForTimeout(800);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${OUT}/${size.name}-idle.png` });
      for (const b of [
        '*AUGMENTIN 625MG TAB 2X6',
        '*CALPOL 120MG/5ML SYP 60ML',
        'INSULIN MIXTARD 30/70 100IU 10ML',
      ])
        await scan(page, b);
      // Wait for the DRAP catalogue import, so the screen shows the full real catalogue.
      await add(page, 'Equirab', false);
      await page.locator('#medicine-search').fill('');
      await page.locator('#medicine-search').fill('');
      await page.waitForTimeout(500);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${OUT}/${size.name}-bill.png` });
    } finally {
      await app.close();
      rmSync(userDataDir, { recursive: true, force: true }); // ~100 MB with the full catalogue
    }
  });
}
