import { IPC_METHODS } from '@pharmapro/contracts';
import type { IpcMethod } from '@pharmapro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { InvokeEventLike, IpcMainLike } from './ipc';
import { registerIpcHandlers } from './ipc';
import { createTrustedUrlCheck } from './security';
import { makeBackend, signInAdmin } from './test/fixtures';

type Listener = (event: InvokeEventLike, ...args: unknown[]) => unknown;

function register() {
  const t = makeBackend();
  const registered = new Map<string, Listener>();
  const ipcMain: IpcMainLike = { handle: (channel, listener) => registered.set(channel, listener) };
  registerIpcHandlers(ipcMain, t.backend.handlers, createTrustedUrlCheck('http://localhost:5173'), {
    sessions: t.backend.sessions,
    now: () => new Date('2026-10-21T05:00:00Z'),
  });
  return { t, registered };
}

const trusted: InvokeEventLike = { senderFrame: { url: 'http://localhost:5173/' } };

describe('IPC registration', () => {
  it('trusts only the bundled renderer file outside development', () => {
    const bundled = 'file:///C:/PharmaPro%20POS/resources/app.asar/out/renderer/index.html';
    const trustedFile = createTrustedUrlCheck(undefined, bundled);
    expect(trustedFile(bundled + '#settings')).toBe(true);
    expect(trustedFile('file:///C:/Temp/renderer/index.html')).toBe(false);
    expect(trustedFile('https://localhost:5173')).toBe(false);
  });

  it('registers exactly the contract channels', () => {
    const { registered } = register();
    expect([...registered.keys()].sort()).toEqual(
      Object.values(IPC_METHODS)
        .map((m) => m.channel)
        .sort(),
    );
  });

  it('rejects calls from untrusted frames before doing anything', async () => {
    const listener = register().registered.get(IPC_METHODS.getAuthState.channel);
    await expect(listener?.({ senderFrame: { url: 'https://evil.example/' } })).rejects.toThrow(
      /Rejected IPC/,
    );
    await expect(listener?.({ senderFrame: null })).rejects.toThrow(/Rejected IPC/);
  });

  it('answers with an envelope and rejects extra or invalid arguments', async () => {
    const { registered } = register();
    expect(await registered.get(IPC_METHODS.getSyncStatus.channel)?.(trusted)).toMatchObject({
      ok: true,
      data: { state: 'not_configured' },
    });
    expect(await registered.get(IPC_METHODS.getAppInfo.channel)?.(trusted, 'x', 'y')).toMatchObject(
      { ok: false, error: { code: 'VALIDATION' } },
    );
    expect(
      await registered.get(IPC_METHODS.getAppInfo.channel)?.(trusted, 'DROP TABLE'),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });
});

/** Minimal valid-looking inputs so the access check (not validation) decides the outcome. */
const id = '00000000-0000-4000-8000-000000000001';
const SAMPLE_INPUT: Partial<Record<IpcMethod, unknown>> = {
  openMaintenanceWindow: { minutes: 60 },
  searchReference: { query: 'para', form: null, offset: 0 },
  getReferenceMedicine: { medicineId: 'med_x' },
  linkReferencePack: {
    productId: '00000000-0000-4000-8000-000000000001',
    medicineId: 'med_x',
    packId: 'pack_x',
  },
  saveAppearance: {
    theme: {
      id: 'sand',
      name: 'Sand',
      mode: 'light',
      canvas: '#f2f1ee',
      surface: '#ffffff',
      text: '#1c1917',
      muted: '#78716c',
      hairline: '#eeece8',
      accent: '#4d7c5f',
      primary: '#1c1917',
      totalsFrom: '#f5ede4',
      totalsTo: '#ede6da',
      totalsStyle: 'gradient',
      radius: 24,
      density: 'comfortable',
      font: 'outfit',
    },
    custom: [],
    allowPersonal: false,
  },
  getReportsOverview: { period: 'month' },
  exportDocument: { kind: 'sales' },
  searchDrapList: { query: 'panadol' },
  saveBranding: { appName: null, accentHex: null, logo: null, tagline: null },
  openShift: { openingFloatPaisa: 500_000 },
  closeShift: { shiftId: '00000000-0000-4000-8000-000000000002', countedCashPaisa: 0 },
  setLanEnabled: { enabled: true },
  createPairingCode: { counterId: 'ctr_0000aaaa' },
  joinBranch: { address: '192.168.1.10', code: 'ABCDE12345' },
  renameOrganization: { name: 'Shifa Group' },
  createBranch: { code: 'LHR2', name: 'Gulberg' },
  renameBranch: { branchId: 'br_0000aaaa', name: 'Gulberg' },
  setBranchActive: { branchId: 'br_0000aaaa', active: false },
  createCounter: { code: '2', name: 'Counter 2' },
  renameCounter: { counterId: 'ctr_0000aaaa', name: 'Counter 2' },
  revokeCounter: { counterId: 'ctr_0000aaaa', reason: 'stolen' },
  setUserBranchRole: {
    userId: '00000000-0000-4000-8000-000000000001',
    branchId: 'br_0000aaaa',
    role: 'cashier',
  },
  setupFirstAdmin: undefined,
  changeOwnPassword: { currentPassword: 'x', newPassword: 'abcdefgh', confirmPassword: 'abcdefgh' },
  createUser: {
    username: 'cash1',
    displayName: 'C',
    role: 'cashier',
    password: 'abcdefgh',
    confirmPassword: 'abcdefgh',
  },
  setUserActive: { userId: id, isActive: false },
  resetUserPassword: { userId: id, password: 'abcdefgh', confirmPassword: 'abcdefgh' },
  recoverWithPhrase: {
    username: 'admin',
    phrase: 'x',
    password: 'abcdefgh',
    confirmPassword: 'abcdefgh',
  },
  listCustomers: { query: '' },
  getCustomerStatement: { customerId: id },
  saveCustomer: { id, name: 'C', phone: null, notes: null, creditLimitPaisa: 0 },
  receiveCustomerPayment: { requestId: id, customerId: id, amountPaisa: 100, note: null },
  adjustCustomerBalance: { requestId: id, customerId: id, amountPaisa: 100, note: 'reason' },
  checkoutLookup: { query: '' },
  refreshCheckoutProducts: { productIds: [id] },
  saveCheckoutDraft: { saleId: id, lines: [] },
  discardCheckoutDraft: { saleId: id },
  completeSale: {
    saleId: id,
    lines: [{ productId: id, unitId: id, quantity: 1, unitPricePaisa: 100 }],
    payment: { method: 'cash', tenderedPaisa: 100 },
    expectedTotalPaisa: 100,
  },
  listSales: {},
  getSale: { id },
  enrollSyncDevice: {
    apiUrl: 'https://cloud.example.com',
    pairingCode: 'ABCD-EFGH-JKLM',
    deviceName: 'PC',
  },
  disconnectSync: { confirm: true },
  getSaleForReturn: { saleId: id },
  completeReturn: {
    returnId: id,
    saleId: id,
    kind: 'refund',
    reason: 'changed_mind',
    reasonNote: 'not needed',
    lines: [{ saleItemId: id, quantity: 1, condition: 'sealed_intact', stockAction: 'quarantine' }],
    expectedRefundPaisa: 100,
    authorization: { mode: 'self' },
    confirmed: true,
  },
  listReturns: {},
  getReturn: { id },
  listQuarantine: {},
  recordDisposition: {
    requestId: id,
    lotId: id,
    decision: 'dispose',
    quantityBase: 1,
    note: 'destroyed',
  },
  saveReturnsPolicy: { releaseEnabled: false, ownerApproved: false },
  confirmClock: { confirmCorrect: true, note: 'checked against phone' },
  savePharmacyProfile: {
    name: 'P',
    address1: '',
    address2: '',
    phone: '',
    licenceNo: '',
    footer: '',
  },
  savePrinterSettings: {
    printerName: 'X',
    format: {
      paperWidthMm: 80,
      printableWidthMm: 72,
      marginTopMm: 2,
      marginRightMm: 0,
      marginBottomMm: 4,
      marginLeftMm: 0,
      fontSize: 'normal',
    },
    autoPrint: true,
  },
  previewReceipt: { source: { kind: 'sample' } },
  confirmTestPrint: { printedCorrectly: true },
  listPrintJobs: {},
  printJob: { jobId: id },
  reprintSale: { saleId: id, requestId: id },
  resolveUncertainPrint: { jobId: id, resolution: 'printed' },
  listRetailTypes: {},
  getCounterSettings: {},
  saveCounterSettings: { kind: 'pins', ids: [] },
  listRacks: {},
  setProductRack: { id, rack: 'A-03' },
  listProducts: {},
  getProduct: { id },
  checkBarcode: { code: '12345678', productId: null },
  saveProduct: {
    id,
    brandName: 'X',
    strength: '',
    dosageForm: '',
    genericName: '',
    manufacturer: '',
    sku: '',
    baseUnitPlural: 'tablets',
    units: [{ id, label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 1, isSellable: true }],
    defaultUnitId: id,
    barcodes: [],
    lowStockThresholdBase: null,
    isActive: true,
  },
  listSuppliers: {},
  saveSupplier: {
    id,
    name: 'S',
    contactPerson: '',
    phone: '',
    address: '',
    notes: '',
    isActive: true,
  },
  getNotifications: {},
  saveReminders: { enabled: true, days: 30, time: '08:00', revision: 0, custom: [] },
  listDemands: {},
  getDemand: { id: '00000000-0000-4000-8000-000000000002' },
  saveDemand: {
    id: '00000000-0000-4000-8000-000000000003',
    supplierId: '00000000-0000-4000-8000-000000000002',
    revision: 0,
    format: 'pdf',
    notes: '',
    lines: [{ name: 'Test', unit: 'pack', quantity: 2 }],
  },
  listPurchases: {},
  getPurchase: { id },
  postPurchase: {
    requestId: id,
    supplierId: id,
    supplierInvoiceNo: 'I',
    invoiceDate: '2026-10-01',
    notes: '',
    lines: [
      {
        productId: id,
        unitId: id,
        quantity: 1,
        batchNo: 'B',
        expiryDate: '2027-01-31',
        unitCostPaisa: 1,
      },
    ],
  },
  listProductStock: {},
  listBatchStock: {},
  listMovements: {},
  recordOpeningStock: {
    requestId: id,
    productId: id,
    unitId: id,
    quantity: 1,
    batchNo: 'B',
    expiryDate: '2027-01-31',
    unitCostPaisa: null,
    sourceNote: 'count',
  },
  postAdjustment: {
    requestId: id,
    batchId: id,
    direction: 'decrease',
    unitId: id,
    quantity: 1,
    reasonCode: 'damaged',
    note: 'broken',
  },
  listAuditLog: {},
  getBackupStatus: undefined,
  runBackupNow: undefined,
  saveBackupSettings: {
    enabled: true,
    intervalHours: 24,
    keepCount: 14,
    maxTotalMb: 5120,
    extraDirectory: '',
  },
  testRestoreBackup: { file: 'pharmapro-backup-20261021-050000-manual.sqlite' },
  stageRestore: {
    file: 'pharmapro-backup-20261021-050000-manual.sqlite',
    username: 'owner',
    password: 'x',
    confirm: 'RESTORE',
  },
  cancelStagedRestore: undefined,
  restartToApplyRestore: undefined,
  setBackupPassphrase: {
    currentPassword: 'x',
    passphrase: 'a long passphrase',
    confirm: 'a long passphrase',
  },
  chooseBackupFile: undefined,
  importEncryptedBackup: { path: '/nowhere/backup.ppbak', passphrase: 'x' },
  resendToCloud: { password: 'x', confirm: true },
  getReadiness: undefined,
};

describe('authorization matrix (every method)', () => {
  const methods = Object.keys(IPC_METHODS) as IpcMethod[];

  it('signed-out callers can reach only public methods', async () => {
    const t = makeBackend();
    for (const m of methods.filter((x) => IPC_METHODS[x].access !== 'public')) {
      const r = await (
        t.call as unknown as (
          m: IpcMethod,
          ...a: unknown[]
        ) => Promise<{ ok: boolean; error?: { code: string } }>
      )(m, ...(SAMPLE_INPUT[m] === undefined ? [] : [SAMPLE_INPUT[m]]));
      expect(r, m).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    }
  });

  it('cashiers are refused every administrator method', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    await t.ok('createUser', {
      username: 'cash1',
      displayName: 'Cashier One',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    await t.ok('signOut');
    await t.ok('signIn', { username: 'cash1', password: 'cashier-pass' });
    const adminOnly = methods.filter((x) => IPC_METHODS[x].access === 'admin');
    expect(adminOnly).toEqual(
      expect.arrayContaining([
        'saveProduct',
        'setProductRack',
        'postPurchase',
        'recordOpeningStock',
        'postAdjustment',
        'saveSupplier',
      ]),
    );
    for (const m of adminOnly) {
      const r = await (
        t.call as unknown as (
          m: IpcMethod,
          ...a: unknown[]
        ) => Promise<{ ok: boolean; error?: { code: string } }>
      )(m, ...(SAMPLE_INPUT[m] === undefined ? [] : [SAMPLE_INPUT[m]]));
      expect(r, m).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    // Nothing was written by the refused calls.
    expect(t.db.prepare('SELECT count(*) AS n FROM products').get()).toEqual({ n: 0 });
    expect(t.db.prepare('SELECT count(*) AS n FROM suppliers').get()).toEqual({ n: 0 });
    // Cashiers can still read the catalog.
    expect((await t.call('listProducts', {})).ok).toBe(true);
  });

  it('a deactivated admin loses access immediately', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const second = await t.ok('createUser', {
      username: 'admin2',
      displayName: 'Admin Two',
      role: 'admin',
      password: 'second-pass',
      confirmPassword: 'second-pass',
    });
    await t.ok('signOut');
    await t.ok('signIn', { username: 'admin2', password: 'second-pass' });
    // Simulate deactivation by the other admin while this session is open.
    t.db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(second.id);
    expect(await t.call('listAuditLog', {})).toMatchObject({
      ok: false,
      error: { code: 'UNAUTHENTICATED' },
    });
  });
});

describe('unexpected failures', () => {
  it('are reported without internals', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    vi.spyOn(console, 'error').mockImplementation(() => {}); // the failure is logged by design
    t.db.exec('DROP TABLE audit_log'); // break the schema on purpose
    const r = await t.call('listAuditLog', {});
    expect(r).toEqual({
      ok: false,
      error: {
        code: 'INTERNAL',
        message: 'Something went wrong and nothing was saved. Please try again.',
      },
    });
  });
});
