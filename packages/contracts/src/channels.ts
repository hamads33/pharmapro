/**
 * IPC method registry: channel name and required access level. Kept free of runtime
 * dependencies so the sandboxed preload can import it without bundling validators.
 *
 *  - public:    callable before sign-in (status, first-run setup, sign-in itself)
 *  - signed_in: any active user (cashier or admin): lookups, own bill drafts, completing sales
 *  - admin:     administrator only; every catalog/stock/purchase write and clock confirmation
 */
export type IpcAccess = 'public' | 'signed_in' | 'admin';

export const IPC_METHODS = {
  getAppInfo: { channel: 'app:get-info', access: 'public' },
  getDatabaseStatus: { channel: 'db:get-status', access: 'public' },
  getDeviceStatus: { channel: 'devices:get-status', access: 'public' },
  getSyncStatus: { channel: 'sync:get-status', access: 'public' },
  enrollSyncDevice: { channel: 'sync:enroll', access: 'admin' },
  syncNow: { channel: 'sync:now', access: 'signed_in' },
  rotateSyncCredential: { channel: 'sync:rotate', access: 'admin' },
  disconnectSync: { channel: 'sync:disconnect', access: 'admin' },
  reconcileSync: { channel: 'sync:reconcile', access: 'signed_in' },

  getAuthState: { channel: 'auth:get-state', access: 'public' },
  setupFirstAdmin: { channel: 'auth:setup-first-admin', access: 'public' },
  signIn: { channel: 'auth:sign-in', access: 'public' },
  signOut: { channel: 'auth:sign-out', access: 'signed_in' },
  changeOwnPassword: { channel: 'auth:change-own-password', access: 'signed_in' },
  listUsers: { channel: 'users:list', access: 'admin' },
  createUser: { channel: 'users:create', access: 'admin' },
  setUserActive: { channel: 'users:set-active', access: 'admin' },
  resetUserPassword: { channel: 'users:reset-password', access: 'admin' },
  getRecoveryStatus: { channel: 'auth:recovery-status', access: 'admin' },
  createRecoveryPhrase: { channel: 'auth:recovery-create', access: 'admin' },
  recoverWithPhrase: { channel: 'auth:recovery-use', access: 'public' },

  checkoutLookup: { channel: 'checkout:lookup', access: 'signed_in' },
  refreshCheckoutProducts: { channel: 'checkout:refresh-products', access: 'signed_in' },
  getQuickPicks: { channel: 'checkout:quick-picks', access: 'signed_in' },
  getCheckoutDraft: { channel: 'checkout:get-draft', access: 'signed_in' },
  saveCheckoutDraft: { channel: 'checkout:save-draft', access: 'signed_in' },
  discardCheckoutDraft: { channel: 'checkout:discard-draft', access: 'signed_in' },

  // Cashiers complete sales. There is no price override or discount method (D-10 pending).
  completeSale: { channel: 'sales:complete', access: 'signed_in' },
  listSales: { channel: 'sales:list', access: 'signed_in' },
  getSale: { channel: 'sales:get', access: 'signed_in' },

  getClockStatus: { channel: 'clock:get-status', access: 'signed_in' },

  // Receipt printing (M2B-1). OS printing stays in the main process; the renderer only asks.
  getPharmacyProfile: { channel: 'profile:get', access: 'signed_in' },
  savePharmacyProfile: { channel: 'profile:save', access: 'admin' },
  getPrinterSetup: { channel: 'printer:get-setup', access: 'admin' },
  savePrinterSettings: { channel: 'printer:save-settings', access: 'admin' },
  previewReceipt: { channel: 'printer:preview', access: 'admin' },
  printTestReceipt: { channel: 'printer:test-print', access: 'admin' },
  confirmTestPrint: { channel: 'printer:confirm-test', access: 'admin' },
  listPrintJobs: { channel: 'print-jobs:list', access: 'signed_in' },
  printJob: { channel: 'print-jobs:print', access: 'signed_in' },
  reprintSale: { channel: 'print-jobs:reprint', access: 'signed_in' },
  resolveUncertainPrint: { channel: 'print-jobs:resolve-uncertain', access: 'signed_in' },

  // Returns and refunds (M2B-2). Recording a return needs an administrator's authorisation,
  // checked in the main process (signed-in admin, or admin credentials entered at the counter).
  getSaleForReturn: { channel: 'returns:sale', access: 'signed_in' },
  completeReturn: { channel: 'returns:complete', access: 'signed_in' },
  listReturns: { channel: 'returns:list', access: 'signed_in' },
  getReturn: { channel: 'returns:get', access: 'signed_in' },
  listQuarantine: { channel: 'returns:quarantine', access: 'signed_in' },
  recordDisposition: { channel: 'returns:disposition', access: 'admin' },
  getReturnsPolicy: { channel: 'returns:policy', access: 'signed_in' },
  saveReturnsPolicy: { channel: 'returns:save-policy', access: 'admin' },
  confirmClock: { channel: 'clock:confirm', access: 'admin' },

  listProducts: { channel: 'products:list', access: 'signed_in' },
  getProduct: { channel: 'products:get', access: 'signed_in' },
  checkBarcode: { channel: 'products:check-barcode', access: 'signed_in' },
  setProductRack: { channel: 'products:set-rack', access: 'admin' },
  listRetailTypes: { channel: 'products:retail-types', access: 'admin' },
  getCounterSettings: { channel: 'settings:counter-read', access: 'admin' },
  saveCounterSettings: { channel: 'settings:counter-save', access: 'admin' },
  listRacks: { channel: 'products:racks', access: 'signed_in' },
  saveProduct: { channel: 'products:save', access: 'admin' },

  listSuppliers: { channel: 'suppliers:list', access: 'signed_in' },
  saveSupplier: { channel: 'suppliers:save', access: 'admin' },

  getNotifications: { channel: 'reminders:get', access: 'admin' },
  saveReminders: { channel: 'reminders:save', access: 'admin' },
  saveDemand: { channel: 'demands:save', access: 'admin' },
  listDemands: { channel: 'demands:list', access: 'admin' },
  getDemand: { channel: 'demands:get', access: 'admin' },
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

  // Backup and recovery (M4A). Status is public so a damaged database can still be restored;
  // replacing the database is authorised with an administrator account from the backup itself.
  getBackupStatus: { channel: 'backup:get-status', access: 'public' },
  runBackupNow: { channel: 'backup:run', access: 'admin' },
  saveBackupSettings: { channel: 'backup:save-settings', access: 'admin' },
  testRestoreBackup: { channel: 'backup:test-restore', access: 'admin' },
  stageRestore: { channel: 'backup:stage-restore', access: 'public' },
  cancelStagedRestore: { channel: 'backup:cancel-restore', access: 'public' },
  restartToApplyRestore: { channel: 'backup:restart', access: 'public' },
  setBackupPassphrase: { channel: 'backup:set-passphrase', access: 'admin' },
  // Public so a NEW or damaged installation can import a portable backup; the passphrase
  // decrypts it, and restoring it still needs an administrator account from that backup.
  chooseBackupFile: { channel: 'backup:choose-file', access: 'public' },
  importEncryptedBackup: { channel: 'backup:import', access: 'public' },
  resendToCloud: { channel: 'sync:resend', access: 'admin' },
  getReadiness: { channel: 'readiness:get', access: 'admin' },

  // Commercial licence (M5). Public so a new installation can activate before any user exists;
  // once users exist the main process requires a signed-in administrator for every change.
  getLicenseStatus: { channel: 'license:get-status', access: 'public' },
  activateLicenseOnline: { channel: 'license:activate-online', access: 'public' },
  createActivationRequest: { channel: 'license:create-request', access: 'public' },
  importLicense: { channel: 'license:import', access: 'public' },
  requestLicenseTransfer: { channel: 'license:request-transfer', access: 'public' },
  refreshLicense: { channel: 'license:refresh', access: 'signed_in' },

  // Built-in medicine reference catalogue: browse while signed in; linking needs product rights.
  getReferenceStatus: { channel: 'reference:status', access: 'signed_in' },
  searchReference: { channel: 'reference:search', access: 'signed_in' },
  getReferenceMedicine: { channel: 'reference:medicine', access: 'signed_in' },
  linkReferencePack: { channel: 'reference:link', access: 'admin' },

  // Appearance: read by anyone (sign-in screen uses it); only an administrator saves it.
  getAppearance: { channel: 'appearance:get', access: 'public' },
  saveAppearance: { channel: 'appearance:save', access: 'admin' },

  // Updates (Phase 3). Administrator only; customer builds report 'disabled' and never install.
  getUpdateStatus: { channel: 'updates:status', access: 'admin' },
  checkForUpdates: { channel: 'updates:check', access: 'admin' },
  downloadUpdate: { channel: 'updates:download', access: 'admin' },
  installUpdate: { channel: 'updates:install', access: 'admin' },
  verifyOfflineUpdate: { channel: 'updates:verify-offline', access: 'admin' },
  openMaintenanceWindow: { channel: 'updates:open-window', access: 'admin' },
  closeMaintenanceWindow: { channel: 'updates:close-window', access: 'admin' },

  // Organization, branches and counters (M6A). Signed-in; the main process checks the
  // branch-scoped permission of every change (organization admin / branch manager).
  getOrganization: { channel: 'org:get', access: 'signed_in' },
  renameOrganization: { channel: 'org:rename', access: 'signed_in' },
  createBranch: { channel: 'org:create-branch', access: 'signed_in' },
  renameBranch: { channel: 'org:rename-branch', access: 'signed_in' },
  setBranchActive: { channel: 'org:set-branch-active', access: 'signed_in' },
  createCounter: { channel: 'org:create-counter', access: 'signed_in' },
  renameCounter: { channel: 'org:rename-counter', access: 'signed_in' },
  revokeCounter: { channel: 'org:revoke-counter', access: 'signed_in' },
  setUserBranchRole: { channel: 'org:set-user-branch-role', access: 'signed_in' },

  // Shifts (M6B). On a LAN counter these run on the main counter's branch engine.
  listCustomers: { channel: 'customers:list', access: 'signed_in' },
  getCustomerStatement: { channel: 'customers:statement', access: 'signed_in' },
  saveCustomer: { channel: 'customers:save', access: 'signed_in' },
  receiveCustomerPayment: { channel: 'customers:receive-payment', access: 'signed_in' },
  adjustCustomerBalance: { channel: 'customers:adjust', access: 'admin' },
  getReportsOverview: { channel: 'reports:overview', access: 'signed_in' },
  getReorderList: { channel: 'reports:reorder', access: 'admin' },
  // Branding is public so the sign-in screen can show the pharmacy's name and logo.
  getSignInBanner: { channel: 'branding:signin-banner', access: 'public' },
  getBranding: { channel: 'branding:get', access: 'public' },
  exportDocument: { channel: 'documents:export', access: 'signed_in' },
  searchDrapList: { channel: 'drap:search', access: 'signed_in' },
  saveBranding: { channel: 'branding:save', access: 'admin' },
  getCurrentShift: { channel: 'shift:current', access: 'signed_in' },
  openShift: { channel: 'shift:open', access: 'signed_in' },
  closeShift: { channel: 'shift:close', access: 'signed_in' },

  // LAN (M6B). Main counter: serve the branch to paired counters. Client counter: join a branch.
  getLanStatus: { channel: 'lan:status', access: 'signed_in' },
  setLanEnabled: { channel: 'lan:set-enabled', access: 'signed_in' },
  createPairingCode: { channel: 'lan:pairing-code', access: 'signed_in' },
  getBranchConnection: { channel: 'lan:connection', access: 'public' },
  joinBranch: { channel: 'lan:join', access: 'public' },
} as const satisfies Record<string, { channel: string; access: IpcAccess }>;

export type IpcMethod = keyof typeof IPC_METHODS;

/** Channel names by method (M0 name kept for callers that only need channels). */
export const IPC_CHANNELS = Object.fromEntries(
  Object.entries(IPC_METHODS).map(([method, def]) => [method, def.channel]),
) as { [M in IpcMethod]: (typeof IPC_METHODS)[M]['channel'] };
