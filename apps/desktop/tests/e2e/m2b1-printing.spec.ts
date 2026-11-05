import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { receiptHtml, sampleReceiptData, DEFAULT_RECEIPT_FORMAT } from '@pharmapro/domain';
import { launchDesktop } from './launch';
import { seedCatalog, setupAdmin, signIn } from './seed';

/**
 * M2B-1 walkthrough on the real built app with the SIMULATED printer (development build only).
 * Proves the settings screens, queue states and recovery UI; it does NOT prove that an XP-T80Q
 * prints. The last test renders receipts through Chromium's real print pipeline to PDF to check
 * page size, wrapping and single-page output without hardware.
 */
test.describe.configure({ mode: 'serial' });

const SIM = 'PharmaPro Simulated Receipt Printer';
// Rendered receipts update the committed review baselines only when asked (SCREENSHOTS=1);
// ordinary test runs write them under test-results/ so the working tree stays clean.
const OUT =
  process.env['SCREENSHOTS'] === '1'
    ? resolve(import.meta.dirname, '../../../../docs/screenshots/m2b1-receipts')
    : resolve(import.meta.dirname, '../../test-results/m2b1-receipts');
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  ({ app, page } = await launchDesktop({
    width: 1366,
    height: 768,
    env: {
      PHARMAPRO_SIMULATED_PRINTER: '1',
      PHARMAPRO_E2E_HOOKS: '1',
      PHARMAPRO_PRINT_TIMEOUT_MS: '1500',
    },
  }));
});
test.afterAll(async () => {
  await app?.close();
});

type Behaviour = { kind: 'succeed' } | { kind: 'fail'; code: string } | { kind: 'hang' };
const setPrinter = (b: Behaviour) =>
  app.evaluate((_electron, behaviour) => {
    (
      globalThis as unknown as { __pharmaproPrinter: { behaviour: unknown } }
    ).__pharmaproPrinter.behaviour = behaviour;
  }, b);
const printed = () =>
  app.evaluate(() =>
    (
      globalThis as unknown as { __pharmaproPrinter: { printed: Array<{ html: string }> } }
    ).__pharmaproPrinter.printed.map((p) => p.html),
  );
const ipc = <T>(method: string, input?: unknown) =>
  page.evaluate(
    async ([m, i]) =>
      (window as unknown as { pharmacy: Record<string, (x?: unknown) => Promise<unknown>> })
        .pharmacy[m as string]!(i),
    [method, input] as const,
  ) as Promise<{ ok: boolean; data: T }>;
const nav = (name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
const settings = (name: string) =>
  page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name }).click();
const search = () => page.locator('#medicine-search');
const completed = () => page.getByRole('complementary', { name: 'Sale completed' });
async function sellOne(code = '2900000000076') {
  await page.keyboard.press('F2');
  await search().fill(code);
  await search().press('Enter');
  await page.keyboard.press('F4');
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByLabel('Cash received').press('Enter');
  await expect(completed()).toBeVisible();
}

test('set up: administrator, catalog, cashier', async () => {
  await setupAdmin(page);
  await seedCatalog(page);
  expect(
    (
      await ipc('createUser', {
        username: 'bilal',
        displayName: 'Bilal Cashier',
        role: 'cashier',
        password: 'cashier-pass',
        confirmPassword: 'cashier-pass',
      })
    ).ok,
  ).toBe(true);
});

test('pharmacy profile is saved and shown in the top bar', async () => {
  await nav('Settings');
  await settings('Pharmacy profile');
  await expect(page.getByText('Not set up — receipts print without a header')).toBeVisible();
  await page.getByLabel('Pharmacy name').fill('Shifa Pharmacy & Clinic');
  await page.getByLabel('Address line 1').fill('12 Main Boulevard, Gulberg');
  await page.getByLabel('Address line 2').fill('Lahore');
  await page.getByLabel('Phone').fill('0300-1234567');
  await page
    .getByLabel('Receipt footer')
    .fill('Thank you. Please check your medicines before leaving.');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByRole('banner')).toContainText('Shifa Pharmacy & Clinic');
});

test('printer settings: simulated mode is labelled, a saved name is not "connected", test print', async () => {
  await settings('Receipt printer');
  await expect(page.getByText('Simulated printer (test mode)')).toBeVisible();
  await expect(page.getByText('Printer not set up').first()).toBeVisible();
  await page.getByLabel('Printer (installed in Windows)').selectOption(SIM);
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print test receipt' })).toBeDisabled();
  await page.getByRole('button', { name: 'Save printer' }).click();
  await expect(page.getByText('Simulated printer', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Print test receipt' }).click();
  await expect(page.getByText(/simulated printer accepted the test/)).toBeVisible();
  // A simulated success never asks for (or allows) a "printed correctly" confirmation.
  await expect(page.getByText('Did the test receipt come out correctly?')).toBeHidden();
  await expect(page.getByText('Not yet confirmed by anyone')).toBeVisible();
  expect((await printed())[0]).toContain('TEST RECEIPT · NOT A SALE');
  const status = await ipc<{ printer: { state: string } }>('getDeviceStatus');
  expect(status.data.printer.state).not.toBe('ready');
});

test('receipt layout preview shows the exact print document and follows unsaved edits', async () => {
  await settings('Receipt layout');
  const frame = page.frameLocator('iframe[title="Receipt preview"]');
  await expect(frame.locator('body')).toContainText('Shifa Pharmacy & Clinic');
  await expect(frame.locator('body')).toContainText('TEST RECEIPT · NOT A SALE');
  await page.getByLabel('Left', { exact: true }).fill('20');
  await expect(page.getByText('Left margin can be at most 15 mm').first()).toBeVisible();
  await page.getByLabel('Left', { exact: true }).fill('15');
  await page.getByLabel('Right', { exact: true }).fill('15');
  await expect(page.getByText(/less than 44 mm/).first()).toBeVisible();
  await page.getByLabel('Left', { exact: true }).fill('2');
  await page.getByLabel('Right', { exact: true }).fill('2');
  await page.getByLabel('Text size').selectOption('large');
  await page.getByRole('button', { name: 'Save layout' }).click();
  await expect(page.getByText('Receipt layout saved.')).toBeVisible();
  const setup = await ipc<{ settings: { format: { fontSize: string; marginLeftMm: number } } }>(
    'getPrinterSetup',
  );
  expect(setup.data.settings.format).toMatchObject({ fontSize: 'large', marginLeftMm: 2 });
});

test('custom section sizes and receipt logo persist and reach the print engine', async () => {
  await settings('Receipt layout');
  await page
    .getByTestId('receipt-designer')
    .getByLabel('Products', { exact: true })
    .selectOption('16');
  await page.getByLabel('Receipt style').selectOption('classic');
  await page.getByLabel('Grand total', { exact: true }).selectOption('24');
  await page.getByLabel('Logo width', { exact: true }).selectOption('24');
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 64, 32);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await page.getByLabel('Upload receipt logo').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  const frame = page.frameLocator('iframe[title="Receipt preview"]');
  await expect(frame.locator('.logo')).toBeVisible();
  await expect(frame.locator('.items')).toHaveCSS('font-size', '16px');
  await expect(frame.locator('.grand').first()).toHaveCSS('font-size', '24px');
  await page.getByRole('button', { name: 'Save layout' }).click();
  await expect(page.getByText('Receipt layout saved.')).toBeVisible();
  await settings('Receipt printer');
  const before = (await printed()).length;
  await page.getByRole('button', { name: 'Print test receipt' }).click();
  await expect.poll(async () => (await printed()).length).toBe(before + 1);
  const html = (await printed())[before]!;
  expect(html).toContain('.items { font-size: 16px; }');
  expect(html).toContain('class="logo"');
  expect(html).toContain('item-table');
  await settings('Receipt layout');
  await expect(
    page.getByTestId('receipt-designer').getByLabel('Products', { exact: true }),
  ).toHaveValue('16');
  await expect(page.getByLabel('Grand total', { exact: true })).toHaveValue('24');
  await expect(frame.locator('.logo')).toBeVisible();
  // Reproduce a Windows driver exposing 72 mm instead of an 80 mm page.
  await page.locator('iframe[title="Receipt preview"]').evaluate((el) => {
    el.style.width = '72mm';
  });
  expect(await frame.locator('body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
    true,
  );
  const bounds = await frame.locator('main').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll('td, .num, .item-name, dd')).every(
      (child) => child.getBoundingClientRect().right <= box.right + 1,
    );
  });
  expect(bounds).toBe(true);
  await page.screenshot({ path: 'test-results/receipt-designer-classic.png', fullPage: true });
});

test('a sale prints automatically after it is saved', async () => {
  const before = (await printed()).length;
  await sellOne();
  await expect(completed()).toContainText('Receipt: sent to printer');
  await expect(completed()).toContainText('Simulated printer — no paper');
  const html = (await printed())[before]!;
  const receiptNo = (await completed().locator('p').nth(1).textContent())!.trim();
  expect(html).toContain(receiptNo);
  expect(html).toContain('Shifa Pharmacy &amp; Clinic');
  expect(html).not.toContain('REPRINT');
  await page.keyboard.press('Escape');
});

test('a failed print keeps the sale; "Print again" prints it once', async () => {
  await setPrinter({ kind: 'fail', code: 'driver_error' });
  await sellOne();
  await expect(completed()).toContainText('Receipt: print failed');
  await expect(completed()).toContainText('Windows could not print the receipt.');
  const before = (await printed()).length;
  await setPrinter({ kind: 'succeed' });
  await completed().getByRole('button', { name: 'Print again' }).click();
  await expect(completed()).toContainText('Receipt: sent to printer');
  expect((await printed()).length).toBe(before + 1);
  expect((await ipc<{ total: number }>('listSales', {})).data.total).toBe(2);
  await page.keyboard.press('Escape');
});

test('an unanswered print becomes "check the paper" and is never retried by itself', async () => {
  await setPrinter({ kind: 'hang' });
  await sellOne();
  await expect(completed()).toContainText('Receipt: check the paper', { timeout: 10_000 });
  await expect(completed()).toContainText('The printer did not answer in time.');
  await setPrinter({ kind: 'succeed' });
  const before = (await printed()).length;
  await page.waitForTimeout(1500);
  expect((await printed()).length).toBe(before); // no silent retry
  await completed().getByRole('button', { name: 'It did not print' }).click();
  await completed().getByRole('button', { name: 'Print again' }).click();
  await expect(completed()).toContainText('Receipt: sent to printer');
  expect((await printed()).length).toBe(before + 1);
  await page.keyboard.press('Escape');
});

test('reprint from Sales history is a marked copy; a double click makes one copy', async () => {
  await nav('Sales');
  await expect(page.getByText('Receipts waiting')).toBeHidden();
  await page.getByRole('row', { name: /Receipt .*-000001/ }).click();
  const sheet = page.getByRole('dialog', { name: /Receipt .*-000001/ });
  await expect(sheet.getByRole('region', { name: 'Receipt printing' })).toContainText(
    'Sent to printer',
  );
  const before = (await printed()).length;
  await sheet.getByRole('button', { name: 'Reprint receipt' }).dblclick();
  await expect(sheet).toContainText('Reprint · copy 2');
  await page.waitForTimeout(300);
  await expect(sheet.getByText(/Reprint · copy 3/)).toBeHidden();
  const all = await printed();
  expect(all.length).toBe(before + 1);
  expect(all.at(-1)).toContain('REPRINT · COPY 2');
  expect((await ipc<{ total: number }>('listSales', {})).data.total).toBe(3);
  await sheet.getByRole('button', { name: 'Close' }).last().click();
});

test('cashiers reprint and resolve receipts but cannot change printer settings', async () => {
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await signIn(page, 'bilal', 'cashier-pass');
  await nav('Settings');
  await settings('Receipt printer');
  await expect(
    page.getByText('Only an administrator can change receipt and printer settings.'),
  ).toBeVisible();
  await nav('Sales');
  await page.getByRole('row', { name: /Receipt .*-000002/ }).click();
  const sheet = page.getByRole('dialog', { name: /Receipt .*-000002/ });
  await sheet.getByRole('button', { name: 'Reprint receipt' }).click();
  await expect(sheet).toContainText('by Bilal Cashier');
  await sheet.getByRole('button', { name: 'Close' }).last().click();
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await signIn(page, 'owner', 'owner-pass-1');
});

test('Chromium print pipeline: 80 mm page, one page, long names wrapped (rendered to PDF, no printer)', async () => {
  mkdirSync(OUT, { recursive: true });
  const render = async (name: string, html: string) => {
    const b64 = await app.evaluate(
      (_e, h) =>
        (
          globalThis as unknown as {
            __pharmaproRenderPdf: (h: string, w: number) => Promise<string>;
          }
        ).__pharmaproRenderPdf(h, 80),
      html,
    );
    const pdf = Buffer.from(b64, 'base64');
    writeFileSync(`${OUT}/${name}.pdf`, pdf);
    const text = pdf.toString('latin1');
    const pages = text.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0;
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
    try {
      execFileSync('pdftoppm', [
        '-png',
        '-r',
        '203',
        '-singlefile',
        `${OUT}/${name}.pdf`,
        `${OUT}/${name}`,
      ]);
    } catch {
      // pdftoppm is optional; the PDF itself is kept for review.
    }
    return {
      pages,
      widthMm: (Number(box?.[1]) * 25.4) / 72,
      heightMm: (Number(box?.[2]) * 25.4) / 72,
    };
  };

  // A real sale from this run, through the same receipt builder the queue uses.
  const sales = await ipc<{ items: Array<{ id: string }> }>('listSales', { limit: 1 });
  const preview = await ipc<{ html: string }>('previewReceipt', {
    source: { kind: 'sale', saleId: sales.data.items[0]!.id },
  });
  const real = await render('receipt-real-sale', preview.data.html);
  expect(real.pages).toBe(1);
  expect(Math.round(real.widthMm)).toBe(80);

  // A long bill: 40 lines, very long names, large amounts.
  const base = sampleReceiptData(
    {
      name: 'Shifa Pharmacy & Clinic',
      addressLines: ['12 Main Boulevard, Gulberg', 'Lahore'],
      phone: '0300-1234567',
      licenceNo: null,
      footer: 'Thank you. Please check your medicines before leaving.',
    },
    '2026-10-21T05:05:00Z',
    'Ayesha Owner',
  );
  const items = Array.from({ length: 40 }, (_, i) => ({
    description:
      i % 5 === 0
        ? 'Calcivit-D Forte Effervescent Chewable 600 mg + 400 IU Effervescent tablet with extra long description'
        : `Medicine number ${i + 1} 500 mg Tablet`,
    unitLabel: i % 2 ? 'Strip' : 'Box',
    quantity: (i % 3) + 1,
    unitPricePaisa: 123_456 + i,
    lineTotalPaisa: (123_456 + i) * ((i % 3) + 1),
  }));
  const total = items.reduce((s, i) => s + i.lineTotalPaisa, 0);
  const long = await render(
    'receipt-long-40-lines',
    receiptHtml(
      {
        ...base,
        receiptNumber: '7C54-000123',
        items,
        subtotalPaisa: total,
        totalPaisa: total,
        tenderedPaisa: total + 4_400,
        changePaisa: 4_400,
        copy: {
          kind: 'reprint',
          copyNumber: 2,
          reprintedAtUtc: '2026-10-22T09:00:00Z',
          reprintedBy: 'Bilal',
        },
      },
      DEFAULT_RECEIPT_FORMAT,
    ),
  );
  expect(long.pages).toBe(1); // one continuous strip, no page breaks
  expect(Math.round(long.widthMm)).toBe(80);
  expect(long.heightMm).toBeGreaterThan(real.heightMm);
});
