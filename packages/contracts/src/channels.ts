/**
 * IPC method registry: channel name and required access level. Kept free of runtime
 * dependencies so the sandboxed preload can import it without bundling validators.
 *
 *  - public:    callable before sign-in (status, first-run setup, sign-in itself)
 *  - signed_in: any active user (cashier or admin); read-only in M1
 *  - admin:     administrator only; every catalog/stock/purchase write is here
 */
export type IpcAccess = 'public' | 'signed_in' | 'admin';

export const IPC_METHODS = {
  getAppInfo: { channel: 'app:get-info', access: 'public' },
  getDatabaseStatus: { channel: 'db:get-status', access: 'public' },
  getDeviceStatus: { channel: 'devices:get-status', access: 'public' },
  getSyncStatus: { channel: 'sync:get-status', access: 'public' },

  getAuthState: { channel: 'auth:get-state', access: 'public' },
  setupFirstAdmin: { channel: 'auth:setup-first-admin', access: 'public' },
  signIn: { channel: 'auth:sign-in', access: 'public' },
  signOut: { channel: 'auth:sign-out', access: 'signed_in' },
  changeOwnPassword: { channel: 'auth:change-own-password', access: 'signed_in' },
  listUsers: { channel: 'users:list', access: 'admin' },
  createUser: { channel: 'users:create', access: 'admin' },
  setUserActive: { channel: 'users:set-active', access: 'admin' },
  resetUserPassword: { channel: 'users:reset-password', access: 'admin' },

  checkoutLookup: { channel: 'checkout:lookup', access: 'signed_in' },

  listProducts: { channel: 'products:list', access: 'signed_in' },
  getProduct: { channel: 'products:get', access: 'signed_in' },
  checkBarcode: { channel: 'products:check-barcode', access: 'signed_in' },
  saveProduct: { channel: 'products:save', access: 'admin' },

  listSuppliers: { channel: 'suppliers:list', access: 'signed_in' },
  saveSupplier: { channel: 'suppliers:save', access: 'admin' },

  listPurchases: { channel: 'purchases:list', access: 'signed_in' },
  getPurchase: { channel: 'purchases:get', access: 'signed_in' },
  postPurchase: { channel: 'purchases:post', access: 'admin' },

  listProductStock: { channel: 'stock:list-products', access: 'signed_in' },
  listBatchStock: { channel: 'stock:list-batches', access: 'signed_in' },
  listMovements: { channel: 'stock:list-movements', access: 'signed_in' },
  recordOpeningStock: { channel: 'stock:record-opening', access: 'admin' },
  postAdjustment: { channel: 'stock:post-adjustment', access: 'admin' },
  checkStockIntegrity: { channel: 'stock:check-integrity', access: 'admin' },

  listAuditLog: { channel: 'audit:list', access: 'admin' },
} as const satisfies Record<string, { channel: string; access: IpcAccess }>;

export type IpcMethod = keyof typeof IPC_METHODS;

/** Channel names by method (M0 name kept for callers that only need channels). */
export const IPC_CHANNELS = Object.fromEntries(
  Object.entries(IPC_METHODS).map(([method, def]) => [method, def.channel]),
) as { [M in IpcMethod]: (typeof IPC_METHODS)[M]['channel'] };
