import type { AppInfo, DeviceStatus, LocalDatabaseStatus, SyncStatus } from '@pharmapro/contracts';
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
import { InventoryService } from './services/inventory';
import type { ScryptParams } from './services/password';
import { PurchasingService } from './services/purchasing';
import { SalesService } from './services/sales';
import { SupplierService } from './services/suppliers';

export interface HandlerDeps {
  db: LocalDatabase | null;
  appInfo: () => AppInfo;
  databaseStatus: () => LocalDatabaseStatus;
  deviceStatus: () => DeviceStatus;
  syncStatus: () => SyncStatus;
  now?: () => Date;
  scrypt?: ScryptParams;
}

export interface Backend {
  handlers: IpcHandlers;
  /** Null when the database failed to open: every business method then reports UNAVAILABLE. */
  auth: AuthService | null;
  sessions: { current(): ReturnType<AuthService['current']> };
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
    ? new AuthService(db, { now, ...(deps.scrypt ? { scrypt: deps.scrypt } : {}) })
    : null;
  const catalog = db ? new CatalogService(db, today) : null;
  const suppliers = db ? new SupplierService(db) : null;
  const purchasing = db ? new PurchasingService(db, today) : null;
  const inventory = db ? new InventoryService(db, today) : null;
  const clock = db ? new ClockGuard(db) : null;
  const sales = db && clock ? new SalesService(db, clock) : null;
  const drafts = db && catalog ? new DraftService(db, catalog) : null;
  const need = <T>(service: T | null): T => service ?? unavailable();
  const act = (ctx: HandlerContext): ActionContext => ({ actor: actorOf(ctx), now: ctx.now });

  const handlers: IpcHandlers = {
    getAppInfo: () => deps.appInfo(),
    getDatabaseStatus: () => deps.databaseStatus(),
    getDeviceStatus: () => deps.deviceStatus(),
    getSyncStatus: () => deps.syncStatus(),

    getAuthState: () => need(auth).state(),
    setupFirstAdmin: (input) => need(auth).setupFirstAdmin(input),
    signIn: (input) => need(auth).signIn(input),
    signOut: () => {
      need(auth).signOut();
      return { ok: true as const };
    },
    changeOwnPassword: async (input, ctx) => {
      await need(auth).changeOwnPassword(act(ctx), input);
      return { ok: true as const };
    },
    listUsers: () => ({ items: need(auth).listUsers() }),
    createUser: (input, ctx) => need(auth).createUser(act(ctx), input),
    setUserActive: (input, ctx) => need(auth).setUserActive(act(ctx), input),
    resetUserPassword: (input, ctx) => need(auth).resetUserPassword(act(ctx), input),

    checkoutLookup: (input) => need(catalog).checkoutLookup(input.query),
    refreshCheckoutProducts: (input) => need(catalog).refreshCheckoutProducts(input.productIds),
    getCheckoutDraft: (_input, ctx) => need(drafts).get(act(ctx)),
    saveCheckoutDraft: (input, ctx) => need(drafts).save(act(ctx), input),
    discardCheckoutDraft: (input, ctx) => {
      need(drafts).discard(act(ctx), input.saleId);
      return { ok: true as const };
    },

    completeSale: (input, ctx) => need(sales).complete(act(ctx), input),
    listSales: (input) => need(sales).list(input),
    getSale: (input) => need(sales).get(input.id),

    getClockStatus: (_input, ctx) => need(clock).status(ctx.now),
    confirmClock: (input, ctx) => need(clock).confirm(act(ctx), input.note),
    listProducts: (input) => need(catalog).listProducts(input),
    getProduct: (input) => need(catalog).getProduct(input.id),
    checkBarcode: (input) => need(catalog).checkBarcode(input.code, input.productId),
    saveProduct: (input, ctx) => need(catalog).saveProduct(act(ctx), input),

    listSuppliers: (input) => need(suppliers).list(input),
    saveSupplier: (input, ctx) => need(suppliers).save(act(ctx), input),

    listPurchases: (input) => need(purchasing).list(input),
    getPurchase: (input) => need(purchasing).get(input.id),
    postPurchase: (input, ctx) => need(purchasing).post(act(ctx), input),

    listProductStock: (input) => need(inventory).listProductStock(input),
    listBatchStock: (input) => need(inventory).listBatchStock(input),
    listMovements: (input) => need(inventory).listMovements(input),
    recordOpeningStock: (input, ctx) => need(inventory).recordOpeningStock(act(ctx), input),
    postAdjustment: (input, ctx) => need(inventory).postAdjustment(act(ctx), input),
    checkStockIntegrity: () => need(inventory).checkIntegrity(),

    listAuditLog: (input) => need(inventory).listAuditLog(input),
  };

  return { handlers, auth, sessions: { current: () => auth?.current() ?? null } };
}
