import { notificationCenter, saveReminders } from './services/reminders';
import { getDemand, listDemands, resolveDemand, saveDemand } from './services/demands';
import type {
  AppInfo,
  Branding,
  DeviceStatus,
  IpcResult,
  LocalDatabaseStatus,
  SyncStatus,
} from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import type { LocalDatabase } from './db/sqlite';
import { AppError } from './errors';
import { actorOf } from './ipc';
import type { HandlerContext, IpcHandlers } from './ipc';
import { AuthService } from './services/auth';
import { CatalogService } from './services/catalog';
import { ClockGuard } from './services/clock';
import type { ActionContext } from './services/context';
import { DraftService } from './services/drafts';
import { getDeviceStatus } from './services/devices';
import type { PrinterDriver } from './services/printing/driver';
import { PrintService } from './services/printing/print-service';
import { readProfile, saveProfile } from './services/profile';
import { InventoryService } from './services/inventory';
import type { ScryptParams } from './services/password';
import { PurchasingService } from './services/purchasing';
import { ReturnsService } from './services/returns';
import { SyncEngine } from './services/cloud/engine';
import type { BackupService } from './services/backup/backup-service';
import { readiness } from './services/readiness';
import type { Fetch } from './services/cloud/engine';
import type { SecretStore } from './services/cloud/secret-store';
import { SalesService } from './services/sales';
import { SupplierService } from './services/suppliers';
import { OrganizationService } from './services/organization';
import { attribution, localPlace, ShiftService } from './services/shifts';
import { CustomerService } from './services/customers';
import { one, run, transaction } from './db/query';
import { payloadHash } from './services/ledger';
import { ReportsService } from './services/reports';
import { getCounterSettings, saveCounterSettings } from './services/counterSettings';
import { readBranding, saveBranding } from './services/branding';
import type { ClientBranding } from './services/client-branding';
import { readAppearance, saveAppearance } from './services/appearance';
import { DrapReference } from './services/drap-reference';
import { writeAudit } from './services/audit';
import { demandHtml, invoiceHtml } from './services/documents';
import { statement, reorderReportHtml, supplierReportHtml } from './services/statements';
import type { LanControl } from './lan/control';
import { importTestCatalog } from './services/test-catalog';
import type { TestCatalogFile } from './services/test-catalog';
import type { LicenseService } from './services/licensing/license-service';
import type { UpdatesController } from './services/updates/updates-controller';
import type { ReferenceService } from './services/reference/reference-service';

export interface HandlerDeps {
  db: LocalDatabase | null;
  appInfo: () => AppInfo;
  databaseStatus: () => LocalDatabaseStatus;
  deviceStatus: () => DeviceStatus;
  syncStatus: () => SyncStatus;
  now?: () => Date;
  scrypt?: ScryptParams;
  /** Receipt printer driver (Windows driver in the app; simulated in tests). */
  printerDriver?: PrinterDriver;
  /** Driver answer timeout before a print is recorded as uncertain. */
  printTimeoutMs?: number;
  /** Local backups and restore (M4A); built by the caller because it needs the file locations. */
  backup?: BackupService;
  /** Commercial licensing (M5). Omitted (tests of other features): never gates anything. */
  licensing?: LicenseService;
  /** Main counter's LAN server control (M6B); omitted in tests that do not need it. */
  lan?: LanControl;
  /** Built-in medicine reference catalogue (read-only bundle + pharmacy link table). */
  reference?: ReferenceService;
  /** Secure updates (Phase 3); created after the backend (needs backup and LAN). */
  updates?: () => UpdatesController | null;
  /** Built-in DRAP price list (read-only reference for product entry). */
  drap?: DrapReference;
  /** Renders HTML to an A4 PDF and saves it where the user chooses; null if cancelled. */
  printDemand?: (html: string) => Promise<boolean>;
  practice?: boolean;
  savePdf?: (html: string, suggestedName: string) => Promise<string | null>;
  /** Branding changed: the main process updates the window title and icon. */
  clientBranding?: ClientBranding;
  onBrandingChanged?: (b: Branding) => void;
  /** A new PC joins a branch as an extra counter (M6B); restarts the app in counter mode. */
  join?: (input: { address: string; code: string }) => Promise<IpcResult<'joinBranch'>>;
  /** Test-data builds only: catalogue preloaded on first-time setup (services/test-catalog). */
  testCatalog?: () => TestCatalogFile | null;
  /** Cloud sync (M3A). Omitted: sync stays "not running". */
  sync?: {
    secrets: SecretStore;
    appVersion: string;
    fetch?: Fetch;
    allowInsecureHttp?: boolean;
    idleIntervalMs?: number;
  };
}

export interface Backend {
  handlers: IpcHandlers;
  /** Null when the database failed to open: every business method then reports UNAVAILABLE. */
  auth: AuthService | null;
  sessions: { current(): ReturnType<AuthService['current']> };
  print: PrintService | null;
  cloud: SyncEngine | null;
  backup: BackupService | null;
  licensing: LicenseService | null;
  /** The services the LAN branch engine (M6B) serves to other counters; null without a database. */
  services: {
    db: LocalDatabase | null;
    catalog: CatalogService | null;
    drafts: DraftService | null;
    sales: SalesService | null;
    shifts: ShiftService | null;
    clock: ClockGuard | null;
    org: OrganizationService | null;
    print: PrintService | null;
    returns: ReturnsService | null;
  };
  /** Test-data builds: the background catalogue import started by first-time setup, if any. */
  testCatalogImport: () => Promise<{ imported: number; skipped: number }> | null;
}

const unavailable = (): never => {
  throw new AppError(
    'UNAVAILABLE',
    'The local database is not available. See Settings › Diagnostics.',
  );
};

/** Wires IPC methods to services. All business logic lives in the services. */
export function createBackend(deps: HandlerDeps): Backend {
  const now = deps.now ?? (() => new Date());
  const today = () => karachiToday(now());
  const db = deps.db;
  const auth = db
    ? new AuthService(db, {
        now,
        ...(deps.clientBranding ? { clientBranding: deps.clientBranding } : {}),
        ...(deps.scrypt ? { scrypt: deps.scrypt } : {}),
      })
    : null;
  const catalog = db ? new CatalogService(db, today, now) : null;
  const org = db ? new OrganizationService(db) : null;
  const shifts = db && auth ? new ShiftService(db, auth) : null;
  const reports = db ? new ReportsService(db, today) : null;
  const mainCounter = () => {
    const here = localPlace(db ?? unavailable());
    if (!here) throw new AppError('UNAVAILABLE', 'This database has no counter identity yet.');
    return here.counterId;
  };
  const suppliers = db ? new SupplierService(db) : null;
  const purchasing = db ? new PurchasingService(db, today) : null;
  const inventory = db ? new InventoryService(db, today) : null;
  const clock = db ? new ClockGuard(db) : null;
  const customers = db ? new CustomerService(db) : null;
  const sales = db && clock ? new SalesService(db, clock, customers!) : null;
  const drafts = db && catalog ? new DraftService(db, catalog) : null;
  const returns = db && clock && auth ? new ReturnsService(db, clock, auth) : null;
  const cloud = db && deps.sync ? new SyncEngine(db, { ...deps.sync, now }) : null;
  const print =
    db && deps.printerDriver
      ? new PrintService(db, deps.printerDriver, {
          now,
          ...(deps.printTimeoutMs ? { timeoutMs: deps.printTimeoutMs } : {}),
        })
      : null;
  // Startup recovery: a receipt that was mid-print when the app stopped becomes "uncertain".
  print?.recoverInterrupted();
  const backup = deps.backup ?? null;
  const need = <T>(service: T | null): T => service ?? unavailable();
  const act = (ctx: HandlerContext): ActionContext => ({ actor: actorOf(ctx), now: ctx.now });
  const licensing = deps.licensing ?? null;
  // Before any user exists anyone at the PC may activate (first installation); afterwards only
  // a signed-in administrator manages the licence.
  const licenseManager = (ctx: HandlerContext) => {
    if (auth && !auth.state().needsSetup && ctx.session?.role !== 'admin')
      throw new AppError(
        'FORBIDDEN',
        'Only an administrator can manage the licence. Sign in as an administrator.',
      );
    return need(licensing);
  };
  let testCatalogImport: Promise<{ imported: number; skipped: number }> | null = null;
  const saleExists = (id: string) => !!db?.prepare('SELECT 1 FROM sales WHERE id = ?').get(id);

  const handlers: IpcHandlers = {
    getAppInfo: () => deps.appInfo(),
    getDatabaseStatus: () => deps.databaseStatus(),
    getDeviceStatus: async () =>
      print ? getDeviceStatus(await print.health()) : deps.deviceStatus(),
    getSyncStatus: () => (cloud ? cloud.status() : deps.syncStatus()),
    enrollSyncDevice: (input, ctx) => need(cloud).enroll(act(ctx), input),
    syncNow: async () => {
      await need(cloud).syncNow();
      return need(cloud).status();
    },
    rotateSyncCredential: (_input, ctx) => need(cloud).rotate(act(ctx)),
    disconnectSync: (_input, ctx) => need(cloud).disconnect(act(ctx)),
    reconcileSync: () => need(cloud).reconcile(),

    getAuthState: () => need(auth).state(),
    setupFirstAdmin: async (input) => {
      licensing?.assertCommercialUse('first-time setup');
      const r = await need(auth).setupFirstAdmin(input);
      if (deps.clientBranding) deps.onBrandingChanged?.(readBranding(db));
      licensing?.sessionStarted(now());
      const file = deps.testCatalog?.();
      if (file && catalog && !db?.prepare('SELECT 1 FROM products LIMIT 1').get())
        testCatalogImport = importTestCatalog(db!, catalog, { actor: r, now: now() }, file).catch(
          () => ({ imported: 0, skipped: file.rows.length }),
        );
      return r;
    },
    signIn: (input) => {
      // Signing in is never blocked by licensing (backups, reports, returns, recovery).
      const r = need(auth).signIn(input);
      licensing?.sessionStarted(now());
      return r;
    },
    signOut: () => {
      need(auth).signOut();
      licensing?.sessionStarted(null);
      return { ok: true as const };
    },
    changeOwnPassword: async (input, ctx) => {
      await need(auth).changeOwnPassword(act(ctx), input);
      return { ok: true as const };
    },
    listUsers: () => ({ items: need(auth).listUsers() }),
    createUser: (input, ctx) => need(auth).createUser(act(ctx), input),
    setUserActive: (input, ctx) => need(auth).setUserActive(act(ctx), input),
    getRecoveryStatus: (_i, ctx) => need(auth).recoveryStatus(act(ctx)),
    createRecoveryPhrase: (_i, ctx) => need(auth).createRecoveryPhrase(act(ctx)),
    recoverWithPhrase: async (input) => {
      await need(auth).recoverWithPhrase(input);
      return { ok: true as const };
    },
    resetUserPassword: (input, ctx) => need(auth).resetUserPassword(act(ctx), input),

    checkoutLookup: (input) => need(catalog).checkoutLookup(input.query),
    refreshCheckoutProducts: (input) => need(catalog).refreshCheckoutProducts(input.productIds),
    getQuickPicks: () => need(catalog).quickPicks(),
    getCheckoutDraft: (_input, ctx) => need(drafts).get(act(ctx)),
    saveCheckoutDraft: (input, ctx) => need(drafts).save(act(ctx), input),
    discardCheckoutDraft: (input, ctx) => {
      need(drafts).discard(act(ctx), input.saleId);
      return { ok: true as const };
    },

    completeSale: (input, ctx) => {
      // A retry of a sale that is already recorded always returns it (never blocked).
      if (!saleExists(input.saleId)) licensing?.assertCommercialUse('a new sale');
      const here = db ? localPlace(db) : null;
      const sale = need(sales).complete(
        act(ctx),
        input,
        here && db ? attribution(db, here, actorOf(ctx), 'sale_attribution') : undefined,
      );
      // Print only after the sale is committed (PRT-03); a print problem never affects the sale.
      if (!sale.alreadyCompleted) print?.autoPrint(actorOf(ctx).id, sale.printJob.id);
      return sale;
    },
    listSales: (input) => need(sales).list(input),
    listCustomers: (input) => need(customers).list(input),
    getCustomerStatement: (input) => need(customers).statement(input.customerId),
    saveCustomer: (input, ctx) => need(customers).save(act(ctx), input),
    receiveCustomerPayment: (input, ctx) => {
      const here = db ? localPlace(db) : null;
      const shift = here && shifts ? shifts.current(here.counterId) : null;
      return need(customers).receivePayment(act(ctx), input, {
        shiftId: shift?.id ?? null,
        counterId: here?.counterId ?? null,
      });
    },
    adjustCustomerBalance: (input, ctx) => need(customers).adjust(act(ctx), input),
    getSale: (input) => need(sales).get(input.id),

    getSaleForReturn: (input, ctx) => need(returns).saleForReturn(input.saleId, ctx.now),
    completeReturn: async (input, ctx) => {
      const here = db ? localPlace(db) : null;
      const detail = await need(returns).complete(
        act(ctx),
        input,
        here && db ? attribution(db, here, actorOf(ctx), 'return_attribution') : undefined,
      );
      // The return receipt prints only after the return is committed; a print problem never
      // affects the return or the refund.
      if (!detail.alreadyCompleted) print?.autoPrint(actorOf(ctx).id, detail.printJob.id);
      return detail;
    },
    listReturns: (input) => need(returns).list(input),
    getReturn: (input) => need(returns).get(input.id),
    listQuarantine: (input, ctx) => need(returns).quarantine(input, ctx.now),
    recordDisposition: (input, ctx) => need(returns).disposition(act(ctx), input),
    getReturnsPolicy: () => need(returns).policy(),
    saveReturnsPolicy: (input, ctx) => need(returns).savePolicy(act(ctx), input),

    getClockStatus: (_input, ctx) => need(clock).status(ctx.now),
    confirmClock: (input, ctx) => need(clock).confirm(act(ctx), input.note),

    getPharmacyProfile: () => readProfile(db ?? unavailable()),
    savePharmacyProfile: (input, ctx) => saveProfile(db ?? unavailable(), act(ctx), input),
    getPrinterSetup: () => need(print).setup(),
    savePrinterSettings: (input, ctx) => {
      need(print).saveSettings(act(ctx), input);
      return need(print).setup();
    },
    previewReceipt: (input, ctx) => need(print).preview(input, actorOf(ctx).displayName),
    printTestReceipt: (_input, ctx) => need(print).testPrint(act(ctx)),
    confirmTestPrint: (input, ctx) => {
      need(print).confirmTest(act(ctx), input.printedCorrectly, input.note);
      return need(print).setup();
    },
    listPrintJobs: (input) => need(print).listJobs(input),
    printJob: (input, ctx) => need(print).printJob(actorOf(ctx).id, input.jobId),
    reprintSale: (input, ctx) =>
      need(print).reprint(act(ctx), input.saleId, input.requestId, input.returnId),
    resolveUncertainPrint: (input, ctx) =>
      need(print).resolveUncertain(act(ctx), input.jobId, input.resolution),
    listProducts: (input) => need(catalog).listProducts(input),
    getProduct: (input) => need(catalog).getProduct(input.id),
    checkBarcode: (input) => need(catalog).checkBarcode(input.code, input.productId),
    setProductRack: (input, ctx) => need(catalog).setRack(act(ctx), input),
    listRetailTypes: () => need(catalog).listRetailTypes(),
    getCounterSettings: (_, ctx) => getCounterSettings(db ?? unavailable(), act(ctx).now),
    saveCounterSettings: (input, ctx) => saveCounterSettings(db ?? unavailable(), act(ctx), input),
    listRacks: () => need(catalog).listRacks(),
    saveProduct: (input, ctx) => {
      const service = need(catalog),
        actor = act(ctx);
      const { opening, ...product } = input;
      if (!opening) return service.saveProduct(actor, product);
      const local = db ?? unavailable();
      return transaction(local, () => {
        // Product UUID is stable through retries and can identify one initial count only.
        const key = 'product-opening:' + input.id;
        const hash = payloadHash(input);
        const prior = one<{ value: string }>(local, 'SELECT value FROM app_meta WHERE key=?', key);
        if (prior?.value === hash) return service.getProduct(input.id);
        if (prior || one(local, 'SELECT id FROM products WHERE id=?', input.id))
          throw new AppError(
            'CONFLICT',
            'This product already exists. Check stock before recording another batch.',
          );
        service.saveProduct(actor, product);
        const result = need(inventory).recordOpeningStock(actor, {
          ...opening,
          productId: input.id,
          requestId: input.id,
          sourceNote: 'Initial count at product creation',
          acknowledgeExpired: false,
        });
        if (result.alreadyRecorded) throw new AppError('CONFLICT', 'Initial count already exists.');
        run(
          local,
          'INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?)',
          key,
          hash,
          ctx.now.toISOString(),
        );
        return service.getProduct(input.id);
      });
    },

    listSuppliers: (input) => need(suppliers).list(input),
    saveSupplier: (input, ctx) => need(suppliers).save(act(ctx), input),

    getNotifications: (_input, ctx) => notificationCenter(need(db), ctx.now),
    saveReminders: (input, ctx) => saveReminders(need(db), act(ctx), input),
    listDemands: (input) => listDemands(need(db), input),
    getDemand: (input) => getDemand(need(db), input.id),
    saveDemand: (input, ctx) =>
      saveDemand(need(db), act(ctx), input, need(suppliers), need(catalog)),
    listPurchases: (input, ctx) => {
      const list = need(purchasing).list(input);
      return actorOf(ctx).role === 'admin'
        ? list
        : { ...list, items: list.items.map((p) => ({ ...p, totalCostPaisa: null })) };
    },
    getPurchase: (input, ctx) => {
      const p = need(purchasing).get(input.id);
      return actorOf(ctx).role === 'admin'
        ? p
        : {
            ...p,
            notes: null,
            totalCostPaisa: null,
            lines: p.lines.map((l) => ({ ...l, lineCostPaisa: null, unitCostPaisa: null })),
          };
    },
    postPurchase: (input, ctx) => {
      licensing?.assertCommercialUse('posting a new purchase');
      return need(purchasing).post(act(ctx), input);
    },

    listProductStock: (input) => need(inventory).listProductStock(input),
    listBatchStock: (input) => need(inventory).listBatchStock(input),
    listMovements: (input) => need(inventory).listMovements(input),
    recordOpeningStock: (input, ctx) => need(inventory).recordOpeningStock(act(ctx), input),
    postAdjustment: (input, ctx) => need(inventory).postAdjustment(act(ctx), input),
    checkStockIntegrity: () => ({
      ...need(inventory).checkIntegrity(),
      returnsProblems: need(returns).reconcile(),
    }),

    listAuditLog: (input) => need(inventory).listAuditLog(input),

    getBackupStatus: () => need(backup).status(),
    runBackupNow: async (_input, ctx) => {
      await need(backup).backupNow('manual', actorOf(ctx));
      return need(backup).status();
    },
    saveBackupSettings: (input, ctx) => need(backup).saveSettings(actorOf(ctx), input),
    testRestoreBackup: async (input) => {
      await need(backup).testRestore(input.file);
      return need(backup).status();
    },
    stageRestore: (input) => need(backup).stageRestore(input),
    cancelStagedRestore: () => need(backup).cancelStagedRestore(),
    restartToApplyRestore: () => {
      need(backup).restartToApply();
      return { ok: true as const };
    },
    setBackupPassphrase: async (input, ctx) => {
      // Re-authentication: the administrator types their own password again.
      await need(auth).verifyAdministrator(actorOf(ctx).username, input.currentPassword);
      return need(backup).setPassphrase(actorOf(ctx), input.passphrase);
    },
    chooseBackupFile: async () => ({ path: await need(backup).chooseFile() }),
    importEncryptedBackup: (input) => need(backup).importEncrypted(input.path, input.passphrase),
    resendToCloud: async (input, ctx) => {
      // Re-authentication: the signed-in administrator types their password again.
      await need(auth).verifyAdministrator(actorOf(ctx).username, input.password);
      return need(cloud).resendLost(act(ctx));
    },
    getReadiness: async () =>
      readiness({
        appInfo: deps.appInfo(),
        database: deps.databaseStatus(),
        devices: print ? getDeviceStatus(await print.health()) : deps.deviceStatus(),
        sync: cloud ? cloud.status() : deps.syncStatus(),
        backup: backup?.status() ?? null,
        integrity:
          inventory && returns
            ? {
                stock: inventory.checkIntegrity().mismatches.length,
                returns: returns.reconcile().length,
              }
            : null,
        // Diagnostics and recovery never fail because of licensing (e.g. no Windows key store).
        ...(() => {
          if (!licensing) return { license: null };
          try {
            return { license: licensing.status() };
          } catch (e) {
            return { license: null, licenseError: e instanceof Error ? e.message : String(e) };
          }
        })(),
        now: now(),
      }),

    getOrganization: (_input, ctx) => need(org).structure(act(ctx)),
    renameOrganization: (input, ctx) => need(org).renameOrganization(act(ctx), input.name),
    createBranch: (input, ctx) => need(org).createBranch(act(ctx), input),
    renameBranch: (input, ctx) => need(org).renameBranch(act(ctx), input),
    setBranchActive: (input, ctx) => need(org).setBranchActive(act(ctx), input),
    createCounter: (input, ctx) => need(org).createCounter(act(ctx), input),
    renameCounter: (input, ctx) => need(org).renameCounter(act(ctx), input),
    revokeCounter: (input, ctx) => need(org).revokeCounter(act(ctx), input),
    setUserBranchRole: (input, ctx) => need(org).setUserBranchRole(act(ctx), input),

    getReportsOverview: (input) => need(reports).overview(input),
    getReorderList: () => need(reports).reorder(),
    getSignInBanner: () => licensing?.signInBanner() ?? null,
    getBranding: () => readBranding(db),
    getReferenceStatus: () => need(deps.reference ?? null).status(),
    searchReference: (input) => need(deps.reference ?? null).search(input),
    getReferenceMedicine: (input) => need(deps.reference ?? null).medicine(input.medicineId),
    linkReferencePack: (input, ctx) => need(deps.reference ?? null).link(act(ctx), input),
    getAppearance: () => readAppearance(db),
    saveAppearance: (input, ctx) => saveAppearance(db ?? unavailable(), act(ctx), input),
    searchDrapList: (input) => (deps.drap ?? new DrapReference(null)).search(input.query),
    exportDocument: async (input, ctx) => {
      const d = db ?? unavailable();
      const actor = actorOf(ctx);
      const head = {
        branding: readBranding(d),
        profile: readProfile(d),
        generatedAt: ctx.now,
        generatedBy: actor.displayName,
        practice: deps.practice ?? false,
      };
      if (!['sales', 'invoice', 'demand'].includes(input.kind) && actor.role !== 'admin')
        throw new AppError('FORBIDDEN', 'Only an administrator can export this report.');
      let html: string;
      let name: string;
      if (input.kind === 'demand') {
        if (actor.role !== 'admin')
          throw new AppError('FORBIDDEN', 'Only administrators can prepare demands.');
        const request = input.savedDemand ?? input.demand;
        if (!request) throw new AppError('VALIDATION', 'Add a supplier and items.');
        const { supplierName, lines, notes } =
          'id' in request
            ? getDemand(d, request.id, request.revision)
            : resolveDemand(request, need(suppliers), need(catalog));
        html = demandHtml(head, supplierName, lines, notes, request.format);
        name = 'Supplier demand ' + today() + ' ' + ctx.now.getTime() + '.pdf';
        if (request.format !== 'pdf') {
          const printed = await need(deps.printDemand ?? null)(html);
          if (printed)
            writeAudit(d, {
              userId: actor.id,
              action: 'document.exported',
              summary: 'Sent supplier demand to printer for ' + supplierName,
              at: ctx.now,
            });
          return { path: null, printed };
        }
      } else if (input.kind === 'invoice') {
        if (!input.saleId) throw new AppError('VALIDATION', 'Choose a sale.');
        const sale = need(sales).get(input.saleId);
        html = invoiceHtml(head, sale);
        name = `Invoice ${sale.receiptNo}.pdf`;
      } else if (input.kind === 'reorder') {
        html = reorderReportHtml(head, need(reports).reorder(), today());
        name = `Reorder list ${today()}.pdf`;
      } else {
        const o = need(reports).overview(input);
        const titles = {
          sales: 'Sales report',
          stock: 'Stock and expiry',
          suppliers: 'Supplier report',
          profit: 'Profit and loss',
          valuation: 'Stock valuation',
          summary: 'Business summary',
          performance: 'Product performance',
          customers: 'Customer balances',
          returns: 'Returns and refunds',
          shifts: 'Shift reconciliation',
        };
        html =
          input.kind === 'suppliers'
            ? supplierReportHtml(head, d, o.from, o.to)
            : statement(
                head,
                d,
                o,
                today(),
                input.kind,
                input.aggregation ?? 'daily',
                need(shifts),
              );
        name =
          titles[input.kind] +
          ' ' +
          (['stock', 'valuation'].includes(input.kind) ? today() : o.from + ' to ' + o.to) +
          '.pdf';
      }
      const path = await need(deps.savePdf ?? null)(html, name);
      if (path)
        writeAudit(d, {
          userId: actor.id,
          action: 'document.exported',
          summary: `Exported "${name}"`,
          at: ctx.now,
        });
      return { path };
    },
    saveBranding: (input, ctx) => {
      const b = saveBranding(db ?? unavailable(), act(ctx), input);
      deps.onBrandingChanged?.(b);
      return b;
    },
    getCurrentShift: () => {
      const here = localPlace(db ?? unavailable());
      return { shift: here ? need(shifts).current(here.counterId) : null };
    },
    openShift: (input, ctx) => need(shifts).open(act(ctx), mainCounter(), input.openingFloatPaisa),
    closeShift: (input, ctx) => need(shifts).close(act(ctx), mainCounter(), input),

    getLanStatus: (_input, ctx) => need(deps.lan ?? null).status(act(ctx)),
    setLanEnabled: (input, ctx) => need(deps.lan ?? null).setEnabled(act(ctx), input.enabled),
    createPairingCode: (input, ctx) =>
      need(deps.lan ?? null).pairingCode(act(ctx), input.counterId),
    getBranchConnection: () => ({
      mode: 'standalone' as const,
      state: 'not_applicable' as const,
      mainAddress: null,
      counterCode: null,
      counterName: null,
      branchName: null,
      lastContactAt: null,
      roundTripMs: null,
      message: null,
    }),
    joinBranch: (input) => need(deps.join ?? null)(input),

    getLicenseStatus: () => need(licensing).status(),
    activateLicenseOnline: (input, ctx) =>
      licenseManager(ctx).activateOnline(input.licenseKey, input.label),
    createActivationRequest: (input, ctx) =>
      licenseManager(ctx).createRequest(input.licenseKey, input.label, input.save),
    importLicense: (input, ctx) => licenseManager(ctx).importFromDialogOrText(input.content),
    requestLicenseTransfer: (input, ctx) =>
      licenseManager(ctx).requestTransfer(input.licenseKey, input.reason, input.label),
    refreshLicense: (_input, ctx) => licenseManager(ctx).refresh(),

    getUpdateStatus: () => need(deps.updates?.() ?? null).view(),
    checkForUpdates: () => need(deps.updates?.() ?? null).check(),
    downloadUpdate: () => need(deps.updates?.() ?? null).download(),
    installUpdate: () => need(deps.updates?.() ?? null).install(),
    verifyOfflineUpdate: () => need(deps.updates?.() ?? null).verifyOffline(),
    openMaintenanceWindow: (input, ctx) =>
      need(deps.updates?.() ?? null).openWindow(input.minutes, actorOf(ctx).username),
    closeMaintenanceWindow: (_input, ctx) =>
      need(deps.updates?.() ?? null).closeWindow(actorOf(ctx).username),
  };

  return {
    handlers,
    testCatalogImport: () => testCatalogImport,
    auth,
    services: { db, catalog, drafts, sales, shifts, clock, org, print, returns },
    sessions: { current: () => auth?.current() ?? null },
    print,
    cloud,
    backup,
    licensing,
  };
}
