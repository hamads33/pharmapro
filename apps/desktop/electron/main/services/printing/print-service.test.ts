import { randomUUID } from 'node:crypto';
import type { InstalledPrinter } from '@pharmapro/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import type { TestBackend } from '../../test/fixtures';
import { SIMULATED_PRINTER_NAME, SimulatedPrinterDriver } from './simulated-driver';

/**
 * Print queue behaviour with SIMULATED printers. These tests prove the lifecycle, persistence and
 * safety rules; they do not (and cannot) prove that an XP-T80Q physically prints.
 */
let t: TestBackend;
let product: ReturnType<typeof productInput>;

const FORMAT = {
  paperWidthMm: 80 as const,
  printableWidthMm: 72,
  marginTopMm: 2,
  marginRightMm: 0,
  marginBottomMm: 4,
  marginLeftMm: 0,
  fontSize: 'normal' as const,
};
const count = (table: string, where = '') =>
  (t.db.prepare(`SELECT count(*) AS n FROM ${table} ${where}`).get() as { n: number }).n;
const stockOnHand = () =>
  (t.db.prepare('SELECT sum(quantity_base) AS q FROM stock_balances').get() as { q: number }).q;
const tick = () => new Promise((r) => setTimeout(r, 5));

async function configurePrinter(
  autoPrint = true,
  printerName: string | null = SIMULATED_PRINTER_NAME,
) {
  await t.ok('savePrinterSettings', { printerName, format: FORMAT, autoPrint });
}
async function sell(quantity = 1) {
  return t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [
      { productId: product.id, unitId: product.unitIds.strip, quantity, unitPricePaisa: 3_200 },
    ],
    payment: { method: 'cash', tenderedPaisa: 3_200 * quantity },
    expectedTotalPaisa: 3_200 * quantity,
  });
}
/** Waits until the background (automatic) print of a job has finished. */
async function settled(jobId: string) {
  for (let i = 0; i < 200; i += 1) {
    const j = await t.ok('listPrintJobs', { filter: 'all' });
    const job = j.items.find((x) => x.id === jobId)!;
    if (job.status !== 'pending' && job.status !== 'processing') return job;
    await tick();
  }
  throw new Error('print did not settle');
}
async function addCashierAndSignIn() {
  await t.ok('createUser', {
    username: 'cash1',
    displayName: 'Cashier One',
    role: 'cashier',
    password: 'cashier-pass',
    confirmPassword: 'cashier-pass',
  });
  await t.ok('signOut');
  await t.ok('signIn', { username: 'cash1', password: 'cashier-pass' });
}

beforeEach(async () => {
  t = makeBackend('2026-10-21T05:00:00Z');
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: product.id,
    unitId: product.unitIds.tab,
    quantity: 500,
    batchNo: 'B1',
    expiryDate: '2027-06-30',
    unitCostPaisa: 100,
    sourceNote: 'count',
  });
  await t.ok('savePharmacyProfile', {
    name: 'Shifa Pharmacy',
    address1: '12 Main Boulevard',
    address2: 'Lahore',
    phone: '0300-1234567',
    licenceNo: '',
    footer: 'Thank you',
  });
});

describe('printing after commit (PRT-03, PRT-04)', () => {
  it('prints the frozen receipt automatically after the sale is saved and records the attempt', async () => {
    await configurePrinter();
    const sale = await sell(2);
    expect(sale.printJob.status).toBe('pending'); // the sale answer never waits for the printer
    const job = await settled(sale.printJob.id);
    expect(job).toMatchObject({ status: 'completed', attempts: 1, copyNumber: 1, simulated: true });
    expect(t.printer.printed).toHaveLength(1);
    const html = t.printer.printed[0]!.html;
    expect(html).toContain(sale.receiptNo);
    expect(html).toContain('Shifa Pharmacy');
    expect(html).toContain('2 × STRIP @');
    expect(t.printer.printed[0]!.printerName).toBe(SIMULATED_PRINTER_NAME);
    expect(
      t.db.prepare('SELECT outcome, simulated, printer_name FROM print_attempts').all(),
    ).toEqual([{ outcome: 'completed', simulated: 1, printer_name: SIMULATED_PRINTER_NAME }]);
  });

  it('with no printer chosen, the sale is saved and the receipt waits as pending', async () => {
    const sale = await sell();
    await tick();
    expect((await t.ok('getSale', { id: sale.id })).printJob.status).toBe('pending');
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: {
        code: 'UNAVAILABLE',
        message: expect.stringContaining('No receipt printer is selected'),
      },
    });
    expect((await t.ok('getDeviceStatus')).printer).toMatchObject({ state: 'not_configured' });
    expect(t.printer.printed).toHaveLength(0);
  });

  it('a failed print never touches the sale or stock; a person retries and it prints once', async () => {
    await configurePrinter();
    t.printer.behaviour = { kind: 'fail', code: 'driver_error' };
    const before = { stock: stockOnHand() };
    const sale = await sell();
    const after = {
      stock: stockOnHand(),
      sales: count('sales'),
      movements: count('stock_movements'),
    };
    const failed = await settled(sale.printJob.id);
    expect(failed).toMatchObject({
      status: 'failed',
      lastErrorCode: 'driver_error',
      lastError: expect.stringContaining('Check that the printer is switched on'),
    });
    expect(stockOnHand()).toBe(after.stock);
    expect(after.stock).toBe(before.stock - 10);
    expect([count('sales'), count('stock_movements')]).toEqual([after.sales, after.movements]);
    expect((await t.ok('getDeviceStatus')).printer.state).not.toBe('ready');

    // No automatic retry: nothing happens until a person presses Print again.
    await tick();
    expect(t.printer.printed).toHaveLength(0);
    t.printer.behaviour = { kind: 'succeed' };
    const retried = await t.ok('printJob', { jobId: sale.printJob.id });
    expect(retried).toMatchObject({ status: 'completed', attempts: 2 });
    expect(t.printer.printed).toHaveLength(1);
    expect(
      t.db.prepare('SELECT attempt_no, outcome FROM print_attempts ORDER BY attempt_no').all(),
    ).toEqual([
      { attempt_no: 1, outcome: 'failed' },
      { attempt_no: 2, outcome: 'completed' },
    ]);
    expect(count('sales')).toBe(1);
  });

  it('repeated print requests for one receipt send it to the printer only once', async () => {
    await configurePrinter(false);
    t.printer.behaviour = { kind: 'delay', ms: 30 };
    const sale = await sell();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => t.call('printJob', { jobId: sale.printJob.id })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.error.code)).toEqual(
      Array(4).fill('CONFLICT'),
    );
    expect(t.printer.printed).toHaveLength(1);
    // Once completed, the original cannot be printed again as an original.
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', message: expect.stringContaining('Use Reprint') },
    });
    expect(t.printer.printed).toHaveLength(1);
  });

  it('prints jobs one at a time in request order', async () => {
    await configurePrinter(false);
    t.printer.behaviour = { kind: 'delay', ms: 10 };
    const sales = [await sell(), await sell(), await sell()];
    await Promise.all(sales.map((s) => t.ok('printJob', { jobId: s.printJob.id })));
    expect(t.printer.printed.map((p) => p.documentName)).toEqual(
      sales.map((s) => `Receipt ${s.receiptNo}`),
    );
  });
});

describe('uncertain prints are never retried silently', () => {
  it('a driver that does not answer leaves the job uncertain until a person checks the paper', async () => {
    await configurePrinter(false);
    t.printer.behaviour = { kind: 'hang' };
    const sale = await sell();
    const job = await t.ok('printJob', { jobId: sale.printJob.id });
    expect(job).toMatchObject({
      status: 'uncertain',
      lastErrorCode: 'timeout',
      lastError: expect.stringContaining('may or may not have printed'),
    });
    t.printer.behaviour = { kind: 'succeed' };
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', message: expect.stringContaining('Check the paper') },
    });
    expect(await t.call('reprintSale', { saleId: sale.id, requestId: randomUUID() })).toMatchObject(
      {
        ok: false,
        error: { code: 'CONFLICT' },
      },
    );
    expect((await t.ok('getDeviceStatus')).printer.state).not.toBe('ready');
    expect(t.printer.printed).toHaveLength(0);

    // "It did not print" → failed → the person prints it again, once.
    const checked = await t.ok('resolveUncertainPrint', {
      jobId: sale.printJob.id,
      resolution: 'not_printed',
    });
    expect(checked).toMatchObject({ status: 'failed', lastErrorCode: 'confirmed_not_printed' });
    expect(await t.ok('printJob', { jobId: sale.printJob.id })).toMatchObject({
      status: 'completed',
      attempts: 2,
    });
    expect(t.printer.printed).toHaveLength(1);
    expect(
      t.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'receipt.%'").all(),
    ).toEqual([{ action: 'receipt.print_not_printed' }]);
  });

  it('"It printed" completes the job without printing anything', async () => {
    await configurePrinter(false);
    t.printer.behaviour = { kind: 'hang' };
    const sale = await sell();
    await t.ok('printJob', { jobId: sale.printJob.id });
    expect(
      await t.ok('resolveUncertainPrint', { jobId: sale.printJob.id, resolution: 'printed' }),
    ).toMatchObject({ status: 'completed', lastErrorCode: 'confirmed_printed' });
    expect(t.printer.printed).toHaveLength(0);
    expect(
      await t.call('resolveUncertainPrint', { jobId: sale.printJob.id, resolution: 'printed' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('after an app restart, a receipt that was mid-print becomes uncertain and is not printed again', async () => {
    t = makeBackend('2026-10-21T05:00:00Z', undefined, { printTimeoutMs: 60_000 });
    await signInAdmin(t);
    product = productInput();
    await t.ok('saveProduct', product);
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: product.id,
      unitId: product.unitIds.tab,
      quantity: 100,
      batchNo: 'B1',
      expiryDate: '2027-06-30',
      unitCostPaisa: 100,
      sourceNote: 'count',
    });
    await configurePrinter();
    t.printer.behaviour = { kind: 'hang' }; // the "crash" happens while the driver has the job
    const sale = await sell();
    for (
      let i = 0;
      i < 100 && (await t.ok('getSale', { id: sale.id })).printJob.status !== 'processing';
      i += 1
    )
      await tick();
    expect((await t.ok('getSale', { id: sale.id })).printJob.status).toBe('processing');

    // Restart: a new backend (as at app start) on the same database.
    const restarted = makeBackend('2026-10-21T05:10:00Z', undefined, { db: t.db });
    await restarted.ok('signIn', { username: 'owner', password: 'correct horse' });
    const job = (await restarted.ok('listPrintJobs', {})).items.find(
      (j) => j.id === sale.printJob.id,
    )!;
    expect(job).toMatchObject({ status: 'uncertain', lastErrorCode: 'interrupted' });
    expect(restarted.db.prepare('SELECT outcome, error_code FROM print_attempts').all()).toEqual([
      { outcome: 'uncertain', error_code: 'interrupted' },
    ]);
    // Startup never prints anything by itself.
    await tick();
    expect(restarted.printer.printed).toHaveLength(0);
    expect((await restarted.ok('listPrintJobs', {})).counts).toMatchObject({
      uncertain: 1,
      processing: 0,
    });
  });

  it('pending receipts persist across restarts and are not printed automatically at startup', async () => {
    const sale = await sell(); // no printer yet → pending
    await configurePrinter();
    const restarted = makeBackend('2026-10-21T06:00:00Z', undefined, { db: t.db });
    await restarted.ok('signIn', { username: 'owner', password: 'correct horse' });
    await tick();
    expect(restarted.printer.printed).toHaveLength(0);
    expect((await restarted.ok('listPrintJobs', {})).items.map((j) => [j.id, j.status])).toEqual([
      [sale.printJob.id, 'pending'],
    ]);
    expect(await restarted.ok('printJob', { jobId: sale.printJob.id })).toMatchObject({
      status: 'completed',
    });
  });
});

describe('reprints (PRT-05)', () => {
  it('prints a marked copy of the ORIGINAL receipt, idempotently, without changing financial records', async () => {
    await configurePrinter();
    const sale = await sell(3);
    await settled(sale.printJob.id);
    // The profile changes later: the reprint must still show the identity printed on the original.
    await t.ok('savePharmacyProfile', {
      name: 'Renamed Pharmacy',
      address1: '',
      address2: '',
      phone: '',
      licenceNo: '',
      footer: '',
    });
    const snapshot = Object.fromEntries(
      ['sales', 'sale_items', 'payments', 'stock_movements', 'outbox_events'].map((x) => [
        x,
        count(x),
      ]),
    );
    const requestId = randomUUID();
    const copy = await t.ok('reprintSale', { saleId: sale.id, requestId });
    expect(copy).toMatchObject({
      kind: 'sale_reprint',
      copyNumber: 2,
      status: 'completed',
      requestedByName: 'Owner',
    });
    const again = await t.ok('reprintSale', { saleId: sale.id, requestId }); // double click
    expect(again.id).toBe(copy.id);
    expect(t.printer.printed).toHaveLength(2);

    const original = t.printer.printed[0]!.html;
    const reprint = t.printer.printed[1]!.html;
    expect(reprint).toContain('REPRINT · COPY 2');
    expect(reprint).toContain('Shifa Pharmacy');
    expect(reprint).not.toContain('Renamed Pharmacy');
    const amounts = (h: string) => h.match(/\d{1,3}(,\d{3})*\.\d{2}/g);
    expect(amounts(reprint)).toEqual(amounts(original));
    expect(Object.fromEntries(Object.keys(snapshot).map((x) => [x, count(x)]))).toEqual(snapshot);

    const third = await t.ok('reprintSale', { saleId: sale.id, requestId: randomUUID() });
    expect(third.copyNumber).toBe(3);
    expect((await t.ok('getSale', { id: sale.id })).reprintCount).toBe(2);
    expect(
      t.db
        .prepare("SELECT summary FROM audit_log WHERE action = 'receipt.reprint' ORDER BY id")
        .all(),
    ).toEqual([
      { summary: `Reprint requested for receipt ${sale.receiptNo} (copy 2)` },
      { summary: `Reprint requested for receipt ${sale.receiptNo} (copy 3)` },
    ]);
  });

  it('refuses a reprint when the original was never printed, and refuses reusing a request id', async () => {
    await configurePrinter(false);
    const sale = await sell();
    expect(await t.call('reprintSale', { saleId: sale.id, requestId: randomUUID() })).toMatchObject(
      {
        ok: false,
        error: { code: 'CONFLICT', message: expect.stringContaining('Print receipt') },
      },
    );
    await t.ok('printJob', { jobId: sale.printJob.id });
    const other = await sell();
    await t.ok('printJob', { jobId: other.printJob.id });
    const requestId = randomUUID();
    await t.ok('reprintSale', { saleId: sale.id, requestId });
    expect(await t.call('reprintSale', { saleId: other.id, requestId })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(
      await t.call('reprintSale', { saleId: randomUUID(), requestId: randomUUID() }),
    ).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('a failed reprint stays a failed copy that can be printed again (no extra copy number)', async () => {
    await configurePrinter();
    const sale = await sell();
    await settled(sale.printJob.id);
    t.printer.behaviour = { kind: 'fail', code: 'cancelled' };
    const copy = await t.ok('reprintSale', { saleId: sale.id, requestId: randomUUID() });
    expect(copy).toMatchObject({ status: 'failed', copyNumber: 2, lastErrorCode: 'cancelled' });
    t.printer.behaviour = { kind: 'succeed' };
    expect(await t.ok('printJob', { jobId: copy.id })).toMatchObject({
      status: 'completed',
      copyNumber: 2,
    });
    expect(count('print_jobs')).toBe(2);
  });
});

describe('database failures', () => {
  it('a database error while claiming a job prints nothing and leaves the job pending', async () => {
    await configurePrinter(false);
    const sale = await sell();
    t.db.exec(`CREATE TEMP TRIGGER fail_claim BEFORE UPDATE OF status ON print_jobs
               BEGIN SELECT RAISE(ABORT, 'disk I/O error (simulated)'); END`);
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL' },
    });
    t.db.exec('DROP TRIGGER fail_claim');
    expect(t.printer.printed).toHaveLength(0);
    expect((await t.ok('getSale', { id: sale.id })).printJob).toMatchObject({
      status: 'pending',
      attempts: 0,
    });
    expect(count('print_attempts')).toBe(0);
  });

  it('a database error while recording the result never leads to a silent second print', async () => {
    await configurePrinter(false);
    const sale = await sell();
    t.db.exec(`CREATE TEMP TRIGGER fail_record BEFORE UPDATE OF outcome ON print_attempts
               BEGIN SELECT RAISE(ABORT, 'disk I/O error (simulated)'); END`);
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL', message: expect.stringContaining('Check the paper') },
    });
    t.db.exec('DROP TRIGGER fail_record');
    expect(t.printer.printed).toHaveLength(1); // paper probably came out
    // The next look at the queue turns the stuck job into "uncertain" — never "pending".
    const job = (await t.ok('listPrintJobs', {})).items[0]!;
    expect(job).toMatchObject({ status: 'uncertain', lastErrorCode: 'interrupted' });
    expect(await t.call('printJob', { jobId: sale.printJob.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(t.printer.printed).toHaveLength(1);
  });
});

describe('authorization and audit', () => {
  it('cashiers print, retry, reprint and resolve receipts; only admins change printer setup', async () => {
    await configurePrinter();
    await addCashierAndSignIn();
    const sale = await sell();
    await settled(sale.printJob.id);
    const copy = await t.ok('reprintSale', { saleId: sale.id, requestId: randomUUID() });
    expect(copy.requestedByName).toBe('Cashier One');
    for (const [method, input] of [
      ['getPrinterSetup', undefined],
      ['savePrinterSettings', { printerName: null, format: FORMAT, autoPrint: false }],
      ['printTestReceipt', undefined],
      ['confirmTestPrint', { printedCorrectly: true }],
      ['previewReceipt', { source: { kind: 'sample' } }],
      [
        'savePharmacyProfile',
        { name: 'X', address1: '', address2: '', phone: '', licenceNo: '', footer: '' },
      ],
    ] as const) {
      const r = await (
        t.call as unknown as (
          m: string,
          ...i: unknown[]
        ) => Promise<{ ok: boolean; error?: { code: string } }>
      )(method, ...(input === undefined ? [] : [input]));
      expect(r, method).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    expect((await t.ok('getPharmacyProfile')).name).toBe('Shifa Pharmacy');
    const cashierId = (
      t.db.prepare("SELECT id FROM users WHERE username = 'cash1'").get() as { id: string }
    ).id;
    expect(t.db.prepare('SELECT started_by FROM print_attempts ORDER BY id').all()).toEqual([
      { started_by: cashierId },
      { started_by: cashierId },
    ]);
  });

  it('settings, profile and test prints are audited; invalid settings are refused', async () => {
    await configurePrinter();
    const bad = await t.call('savePrinterSettings', {
      printerName: SIMULATED_PRINTER_NAME,
      format: { ...FORMAT, printableWidthMm: 79, paperWidthMm: 58 },
      autoPrint: true,
    });
    expect(bad).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION', fieldErrors: { 'format.printableWidthMm': expect.any(String) } },
    });
    const narrow = await t.call('savePrinterSettings', {
      printerName: SIMULATED_PRINTER_NAME,
      format: { ...FORMAT, marginLeftMm: 15, marginRightMm: 15 },
      autoPrint: true,
    });
    expect(narrow).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const test = await t.ok('printTestReceipt');
    expect(test).toMatchObject({
      outcome: 'completed',
      simulated: true,
      printerName: SIMULATED_PRINTER_NAME,
    });
    expect(t.printer.printed[0]!.html).toContain('TEST RECEIPT · NOT A SALE');
    expect(count('sales')).toBe(0);
    expect(count('print_jobs')).toBe(0);
    expect(
      (
        t.db
          .prepare(
            "SELECT action FROM audit_log WHERE action IN ('printer.settings','printer.test','profile.save')",
          )
          .all() as { action: string }[]
      ).map((r) => r.action),
    ).toEqual(['profile.save', 'printer.settings', 'printer.test']);
  });
});

describe('printer health is honest (never "connected" because a name is saved)', () => {
  /** A stand-in for the Windows driver: same queue code path, mode reported as windows_driver. */
  function windowsLike(): SimulatedPrinterDriver {
    const d = new SimulatedPrinterDriver();
    Object.defineProperty(d, 'mode', { value: 'windows_driver' });
    d.installed = ['XP-T80Q'];
    return d;
  }

  it('recognizes the first real receipt only for its selected printer', async () => {
    const driver = windowsLike();
    Object.assign(t.backend.print as object, { driver });
    await configurePrinter(true, 'XP-T80Q');
    const sale = await sell();
    expect(await settled(sale.printJob.id)).toMatchObject({ status: 'completed', simulated: false });
    expect((await t.ok('getDeviceStatus')).printer).toMatchObject({
      state: 'ready',
      label: 'Receipt accepted',
    });
    driver.installed = ['Second printer'];
    await configurePrinter(true, 'Second printer');
    expect((await t.ok('getDeviceStatus')).printer.state).toBe('unverified');
  });

  it('reports not set up → not verified → test confirmed → error states truthfully', async () => {
    const driver = windowsLike();
    const b = makeBackend('2026-10-21T05:00:00Z', undefined, { db: t.db });
    // Swap in the windows-like driver for this backend.
    Object.assign(b.backend.print as object, { driver });
    await b.ok('signIn', { username: 'owner', password: 'correct horse' });
    const health = async () => (await b.ok('getDeviceStatus')).printer;
    expect(await health()).toMatchObject({ state: 'not_configured' });

    await b.ok('savePrinterSettings', { printerName: 'XP-T80Q', format: FORMAT, autoPrint: true });
    expect(await health()).toMatchObject({ state: 'unverified', label: 'Printer not verified' });

    // A test print accepted by the driver is NOT enough: a person must confirm the paper.
    expect(await b.ok('printTestReceipt')).toMatchObject({
      outcome: 'completed',
      simulated: false,
    });
    expect(await health()).toMatchObject({ state: 'unverified' });
    await b.ok('confirmTestPrint', { printedCorrectly: true, note: 'Clear and complete' });
    expect(await health()).toMatchObject({ state: 'ready', label: 'Printer test confirmed' });

    driver.installed = []; // unplugged / driver removed
    expect(await health()).toMatchObject({ state: 'error', label: 'Printer not found' });
    const setup = await b.ok('getPrinterSetup');
    expect(setup).toMatchObject({ selectedMissing: true, driverMode: 'windows_driver' });

    driver.installed = ['XP-T80Q'];
    driver.behaviour = { kind: 'fail', code: 'driver_error' };
    await b.ok('printTestReceipt');
    const sale = await b.ok('completeSale', {
      saleId: randomUUID(),
      lines: [
        {
          productId: product.id,
          unitId: product.unitIds.strip,
          quantity: 1,
          unitPricePaisa: 3_200,
        },
      ],
      payment: { method: 'cash', tenderedPaisa: 3_200 },
      expectedTotalPaisa: 3_200,
    });
    for (
      let i = 0;
      i < 100 && (await b.ok('getSale', { id: sale.id })).printJob.status !== 'failed';
      i += 1
    )
      await tick();
    expect(await health()).toMatchObject({ state: 'error', label: 'Last print failed' });

    driver.listError = new Error('spooler stopped');
    expect(await health()).toMatchObject({ state: 'error', label: 'Printer list unavailable' });
  });

  it('a simulated printer is always labelled as simulated and can never be confirmed as working', async () => {
    await configurePrinter();
    const sale = await sell();
    expect((await settled(sale.printJob.id)).status).toBe('completed');
    expect((await t.ok('getDeviceStatus')).printer).toMatchObject({
      state: 'unverified',
      label: 'Simulated printer',
    });
    await t.ok('printTestReceipt');
    expect(await t.call('confirmTestPrint', { printedCorrectly: true })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', message: expect.stringContaining('simulated') },
    });
    const installed: InstalledPrinter[] = (await t.ok('getPrinterSetup')).installed;
    expect(installed.every((p) => p.simulated)).toBe(true);
  });
});

describe('preview', () => {
  it('shows the exact print HTML for a sale or a sample, including unsaved edits', async () => {
    await configurePrinter(false);
    const sale = await sell();
    const fromSale = await t.ok('previewReceipt', { source: { kind: 'sale', saleId: sale.id } });
    expect(fromSale.html).toContain(sale.receiptNo);
    const edited = await t.ok('previewReceipt', {
      source: { kind: 'sample' },
      format: { ...FORMAT, fontSize: 'large', marginLeftMm: 3 },
      profile: {
        name: 'Draft Name',
        address1: '',
        address2: '',
        phone: '',
        licenceNo: '',
        footer: '',
      },
    });
    expect(edited.html).toContain('Draft Name');
    expect(edited.html).toContain('font-size: 13.5px');
    expect(edited.html).toContain('TEST RECEIPT · NOT A SALE');
    expect(edited.html).not.toMatch(/<script/i);
  });
});

describe('receipt designer', () => {
  it('saves the design and renders header note, policy note and a QR code', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const design = {
      showLogo: true,
      headerAlign: 'left' as const,
      shopNameSize: 'xl' as const,
      headerNote: 'Open 24 hours',
      showCashier: false,
      showItemNumbers: false,
      showSummary: true,
      showQr: true,
      policyNote: 'Returns within 7 days with this receipt',
      compact: true,
    };
    await t.ok('savePrinterSettings', {
      printerName: null,
      format: { ...FORMAT, design },
      autoPrint: false,
    });
    const setup = await t.ok('getPrinterSetup');
    expect(setup.settings.format.design).toEqual(design);
    const preview = await t.ok('previewReceipt', { source: { kind: 'sample' } });
    expect(preview.html).toContain('Open 24 hours');
    expect(preview.html).toContain('Returns within 7 days with this receipt');
    expect(preview.html).toContain('Receipt QR code');
    expect(preview.html).not.toContain('<dt>Cashier</dt>');
    // No logo set in Branding: nothing printed instead of a broken image.
    expect(preview.html).not.toContain('class="logo"');
    expect(preview.html).not.toMatch(/<script/i);
  });
});
