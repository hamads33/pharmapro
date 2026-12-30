import { z } from 'zod';
import { NotificationCenter, ReminderSettings } from './reminders';
import type { IpcMethod } from './channels';
import {
  AuthState,
  ChangeOwnPasswordInput,
  CreateUserInput,
  SessionUser,
  ResetUserPasswordInput,
  RecoveryPhrase,
  RecoveryStatus,
  RecoverWithPhraseInput,
  SetUserActiveInput,
  SetupFirstAdminInput,
  SignInInput,
  UserSummary,
} from './auth';
import {
  BarcodeAvailability,
  CheckBarcodeInput,
  CheckoutLookupInput,
  CheckoutLookupResult,
  ProductDetail,
  ProductInput,
  ProductList,
  ProductListInput,
  Supplier,
  SupplierInput,
  SupplierList,
  SupplierListInput,
} from './catalog';
import type { IpcResponse } from './common';
import {
  AdjustmentInput,
  AuditList,
  AuditListInput,
  BatchStockInput,
  BatchStockList,
  GetByIdInput,
  MovementList,
  MovementListInput,
  OpeningStockInput,
  PostPurchaseInput,
  ProductStockInput,
  ProductStockList,
  PurchaseDetail,
  PurchaseList,
  PurchaseListInput,
  StockChangeResult,
  StockIntegrity,
} from './inventory';
import {
  CheckoutDraftState,
  ClockStatus,
  CompleteSaleInput,
  ConfirmClockInput,
  DiscardDraftInput,
  RefreshProductsInput,
  RefreshProductsResult,
  SaleDetail,
  SaleList,
  SaleListInput,
  SaveDraftInput,
} from './sales';
import {
  ConfirmTestPrintInput,
  PharmacyProfile,
  PharmacyProfileInput,
  PreviewReceiptInput,
  PrinterSettingsInput,
  PrinterSetup,
  PrintJobInput,
  PrintJobList,
  PrintJobListInput,
  PrintJobView,
  PrintOutcomeView,
  ReceiptPreview,
  ReprintInput,
  ResolveUncertainInput,
} from './printing';
import {
  CompleteReturnInput,
  DispositionInput,
  QuarantineList,
  QuarantineListInput,
  ReturnDetail,
  ReturnList,
  ReturnListInput,
  ReturnsPolicy,
  SaleForReturn,
  SaleForReturnInput,
  SaveReturnsPolicyInput,
} from './returns';
import { IntegrationState } from './status';
import { CounterSettings, CounterChange } from './counterSettings';
import { QuickPicks } from './catalog';
import { Appearance, AppearanceState } from './appearance';
import {
  LinkReferencePackInput,
  ReferenceMedicine,
  ReferenceMedicineInput,
  ReferenceSearchInput,
  ReferenceSearchResult,
  ReferenceStatus,
} from './reference';
import {
  InstallUpdateResult,
  MaintenanceWindowInput,
  OfflineUpdateResult,
  UpdatesView,
} from './updates';
import { Id } from './common';
import {
  AdjustCustomerBalanceInput,
  Customer,
  CustomerList,
  CustomerStatement,
  ListCustomersInput,
  ReceiveCustomerPaymentInput,
  SaveCustomerInput,
} from './customers';
import {
  CreateBranchInput,
  CreateCounterInput,
  OrganizationStructure,
  RenameBranchInput,
  RenameCounterInput,
  RenameOrganizationInput,
  RevokeCounterInput,
  SetBranchActiveInput,
  SetUserBranchRoleInput,
} from './organization';
import {
  BranchConnection,
  CloseShiftInput,
  CreatePairingCodeInput,
  CurrentShift,
  JoinBranchInput,
  LanServerStatus,
  OpenShiftInput,
  PairingCode,
  SetLanEnabledInput,
  ShiftSummary,
} from './shifts';
import {
  Branding,
  DrapSearchInput,
  DrapSearchResult,
  SaveDemandInput,
  SavedDemand,
  DemandSummary,
  ExportDocumentInput,
  ExportDocumentResult,
  ReportsOverview,
  ReportsOverviewInput,
  ReorderList,
  SaveBrandingInput,
} from './reports';
import {
  ActivateLicenseInput,
  ActivationRequestResult,
  CreateActivationRequestInput,
  ImportLicenseInput,
  LicenseStatus,
  RequestTransferInput,
  TransferRequestResult,
} from './licensing';
import {
  BackupFileInput,
  BackupStatus,
  ImportBackupInput,
  Readiness,
  SetBackupPassphraseInput,
  ResendToCloudInput,
  SaveBackupSettingsInput,
  StageRestoreInput,
} from './backup';

/**
 * Desktop IPC contract. The renderer can call ONLY these methods (PRD §8 process isolation).
 * Writes require an administrator session (see IPC_METHODS access levels).
 */
export const AppInfo = z.object({
  appName: z.string(),
  appVersion: z.string(),
  electronVersion: z.string(),
  platform: z.string(),
  isPackaged: z.boolean(),
  milestone: z.literal('M6B'),
});
export type AppInfo = z.infer<typeof AppInfo>;

export const LocalDatabaseStatus = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    /** Absolute path under the OS user-data folder. */
    path: z.string(),
    schemaVersion: z.number().int().nonnegative(),
    appliedMigrations: z.array(
      z.object({ version: z.number().int(), name: z.string(), appliedAt: z.string() }),
    ),
    journalMode: z.string(),
    foreignKeys: z.boolean(),
    sqliteVersion: z.string(),
  }),
  z.object({
    state: z.literal('error'),
    path: z.string().nullable(),
    /** Plain-language message, never a stack trace (UX-11). */
    message: z.string(),
  }),
  // M6B: a LAN counter keeps no records; the branch's database is on the main counter.
  z.object({
    state: z.literal('remote'),
    path: z.null(),
    mainAddress: z.string(),
    branchName: z.string(),
    counterName: z.string(),
  }),
]);
export type LocalDatabaseStatus = z.infer<typeof LocalDatabaseStatus>;

export const DeviceStatus = z.object({
  printer: z.object({ state: IntegrationState, label: z.string(), detail: z.string() }),
  scanner: z.object({ state: IntegrationState, label: z.string(), detail: z.string() }),
});
export type DeviceStatus = z.infer<typeof DeviceStatus>;

export const SyncStatus = z.object({
  /** Coarse state for the status bar chip. */
  state: IntegrationState,
  /** What the background sync is doing right now. */
  phase: z.enum(['not_configured', 'idle', 'syncing', 'offline', 'error', 'revoked']),
  /** Changes recorded on this computer and not yet stored by the cloud. Never a made-up zero. */
  pendingEvents: z.number().int().nonnegative().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorCode: z.string().nullable(),
  detail: z.string(),
  /** Highest change sequence the cloud has acknowledged / the latest local change. */
  ackedSeq: z.number().int().nonnegative().nullable(),
  latestSeq: z.number().int().nonnegative().nullable(),
  /** Upload of the records that existed before sync was installed. */
  initialSync: z
    .object({ total: z.number().int(), done: z.number().int(), complete: z.boolean() })
    .nullable(),
  connection: z
    .object({ apiUrl: z.string(), deviceId: z.string(), enrolledAt: z.string().nullable() })
    .nullable(),
  /** How the device credential is protected on this computer. */
  credentialProtection: z.enum(['os', 'insecure_dev', 'unavailable']),
  lastReconciliation: z
    .object({
      matched: z.boolean(),
      throughSeq: z.number().int(),
      checkedAt: z.string(),
      differences: z.array(z.string()),
      cloudProblems: z.array(z.string()),
    })
    .nullable(),
});
export type SyncStatus = z.infer<typeof SyncStatus>;

export const SignInBanner = z
  .object({
    headline: z.string().trim().min(1).max(64),
    message: z.string().max(200),
    artwork: z
      .string()
      .max(270000)
      .regex(/^(?:data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2})?$/),
    placement: z.enum(['signin', 'signup', 'both']),
  })
  .strict();
export type SignInBanner = z.infer<typeof SignInBanner>;
const NoInput = z.undefined();

export const EnrollSyncInput = z.object({
  apiUrl: z
    .string()
    .trim()
    .min(1, 'Enter the cloud address')
    .max(200)
    .refine((v) => URL.canParse(v), 'Enter a full address, e.g. https://cloud.example.com'),
  pairingCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/, 'The code looks like ABCD-EFGH-JKLM'),
  deviceName: z.string().trim().min(1, 'Name this computer').max(80),
});
export const DisconnectSyncInput = z.object({ confirm: z.literal(true) });
const Ok = z.object({ ok: z.literal(true) });

/** Input and output schema for every method in IPC_METHODS. Main validates both. */
export const IPC_SCHEMAS = {
  getAppInfo: { input: NoInput, output: AppInfo },
  getDatabaseStatus: { input: NoInput, output: LocalDatabaseStatus },
  getDeviceStatus: { input: NoInput, output: DeviceStatus },
  getSyncStatus: { input: NoInput, output: SyncStatus },
  enrollSyncDevice: { input: EnrollSyncInput, output: SyncStatus },
  syncNow: { input: NoInput, output: SyncStatus },
  rotateSyncCredential: { input: NoInput, output: SyncStatus },
  disconnectSync: { input: DisconnectSyncInput, output: SyncStatus },
  reconcileSync: { input: NoInput, output: SyncStatus },

  getAuthState: { input: NoInput, output: AuthState },
  setupFirstAdmin: { input: SetupFirstAdminInput, output: SessionUser },
  signIn: { input: SignInInput, output: SessionUser },
  signOut: { input: NoInput, output: Ok },
  changeOwnPassword: { input: ChangeOwnPasswordInput, output: Ok },
  listUsers: { input: NoInput, output: z.object({ items: z.array(UserSummary) }) },
  createUser: { input: CreateUserInput, output: UserSummary },
  setUserActive: { input: SetUserActiveInput, output: UserSummary },
  resetUserPassword: { input: ResetUserPasswordInput, output: UserSummary },
  getRecoveryStatus: { input: NoInput, output: RecoveryStatus },
  createRecoveryPhrase: { input: NoInput, output: RecoveryPhrase },
  recoverWithPhrase: { input: RecoverWithPhraseInput, output: Ok },

  checkoutLookup: { input: CheckoutLookupInput, output: CheckoutLookupResult },
  refreshCheckoutProducts: { input: RefreshProductsInput, output: RefreshProductsResult },
  getQuickPicks: { input: NoInput, output: QuickPicks },
  getCheckoutDraft: { input: NoInput, output: CheckoutDraftState },
  saveCheckoutDraft: { input: SaveDraftInput, output: z.object({ savedAt: z.string() }) },
  discardCheckoutDraft: { input: DiscardDraftInput, output: Ok },

  completeSale: { input: CompleteSaleInput, output: SaleDetail },
  listSales: { input: SaleListInput, output: SaleList },
  getSale: { input: GetByIdInput, output: SaleDetail },

  getClockStatus: { input: NoInput, output: ClockStatus },
  confirmClock: { input: ConfirmClockInput, output: ClockStatus },

  getPharmacyProfile: { input: NoInput, output: PharmacyProfile },
  savePharmacyProfile: { input: PharmacyProfileInput, output: PharmacyProfile },
  getPrinterSetup: { input: NoInput, output: PrinterSetup },
  savePrinterSettings: { input: PrinterSettingsInput, output: PrinterSetup },
  previewReceipt: { input: PreviewReceiptInput, output: ReceiptPreview },
  printTestReceipt: { input: NoInput, output: PrintOutcomeView },
  confirmTestPrint: { input: ConfirmTestPrintInput, output: PrinterSetup },
  listPrintJobs: { input: PrintJobListInput, output: PrintJobList },
  printJob: { input: PrintJobInput, output: PrintJobView },
  reprintSale: { input: ReprintInput, output: PrintJobView },
  resolveUncertainPrint: { input: ResolveUncertainInput, output: PrintJobView },

  getSaleForReturn: { input: SaleForReturnInput, output: SaleForReturn },
  completeReturn: { input: CompleteReturnInput, output: ReturnDetail },
  listReturns: { input: ReturnListInput, output: ReturnList },
  getReturn: { input: GetByIdInput, output: ReturnDetail },
  listQuarantine: { input: QuarantineListInput, output: QuarantineList },
  recordDisposition: { input: DispositionInput, output: QuarantineList },
  getReturnsPolicy: { input: NoInput, output: ReturnsPolicy },
  saveReturnsPolicy: { input: SaveReturnsPolicyInput, output: ReturnsPolicy },

  listProducts: { input: ProductListInput, output: ProductList },
  getProduct: { input: GetByIdInput, output: ProductDetail },
  checkBarcode: { input: CheckBarcodeInput, output: BarcodeAvailability },
  setProductRack: {
    input: GetByIdInput.extend({ rack: z.string().trim().max(40) }),
    output: z.boolean(),
  },
  listRetailTypes: { input: z.object({}), output: z.array(z.string()) },
  getCounterSettings: { input: z.object({}), output: CounterSettings },
  saveCounterSettings: { input: CounterChange, output: CounterSettings },
  listRacks: { input: z.object({}), output: z.array(z.string()) },
  saveProduct: { input: ProductInput, output: ProductDetail },

  listSuppliers: { input: SupplierListInput, output: SupplierList },
  saveSupplier: { input: SupplierInput, output: Supplier },

  getNotifications: { input: z.object({}).strict(), output: NotificationCenter },
  saveReminders: { input: ReminderSettings, output: ReminderSettings },
  saveDemand: { input: SaveDemandInput, output: SavedDemand },
  getDemand: { input: GetByIdInput, output: SavedDemand },
  listDemands: {
    input: z
      .object({
        supplierId: z.uuid().optional(),
        query: z.string().trim().max(100).default(''),
        offset: z.number().int().nonnegative().default(0),
      })
      .strict(),
    output: z.object({ items: z.array(DemandSummary), total: z.number().int() }),
  },
  listPurchases: { input: PurchaseListInput, output: PurchaseList },
  getPurchase: { input: GetByIdInput, output: PurchaseDetail },
  postPurchase: { input: PostPurchaseInput, output: PurchaseDetail },

  listProductStock: { input: ProductStockInput, output: ProductStockList },
  listBatchStock: { input: BatchStockInput, output: BatchStockList },
  listMovements: { input: MovementListInput, output: MovementList },
  recordOpeningStock: { input: OpeningStockInput, output: StockChangeResult },
  postAdjustment: { input: AdjustmentInput, output: StockChangeResult },
  checkStockIntegrity: { input: NoInput, output: StockIntegrity },

  listAuditLog: { input: AuditListInput, output: AuditList },

  getBackupStatus: { input: NoInput, output: BackupStatus },
  runBackupNow: { input: NoInput, output: BackupStatus },
  saveBackupSettings: { input: SaveBackupSettingsInput, output: BackupStatus },
  testRestoreBackup: { input: BackupFileInput, output: BackupStatus },
  stageRestore: { input: StageRestoreInput, output: BackupStatus },
  cancelStagedRestore: { input: NoInput, output: BackupStatus },
  restartToApplyRestore: { input: NoInput, output: Ok },
  setBackupPassphrase: { input: SetBackupPassphraseInput, output: BackupStatus },
  chooseBackupFile: { input: NoInput, output: z.object({ path: z.string().nullable() }) },
  importEncryptedBackup: { input: ImportBackupInput, output: BackupStatus },
  resendToCloud: { input: ResendToCloudInput, output: SyncStatus },
  getReadiness: { input: NoInput, output: Readiness },

  getLicenseStatus: { input: NoInput, output: LicenseStatus },
  activateLicenseOnline: { input: ActivateLicenseInput, output: LicenseStatus },
  createActivationRequest: { input: CreateActivationRequestInput, output: ActivationRequestResult },
  importLicense: { input: ImportLicenseInput, output: LicenseStatus },
  requestLicenseTransfer: { input: RequestTransferInput, output: TransferRequestResult },
  refreshLicense: { input: NoInput, output: LicenseStatus },

  getReferenceStatus: { input: NoInput, output: ReferenceStatus },
  searchReference: { input: ReferenceSearchInput, output: ReferenceSearchResult },
  getReferenceMedicine: { input: ReferenceMedicineInput, output: ReferenceMedicine },
  linkReferencePack: { input: LinkReferencePackInput, output: Ok },
  getAppearance: { input: NoInput, output: AppearanceState },
  saveAppearance: { input: Appearance, output: AppearanceState },

  getUpdateStatus: { input: NoInput, output: UpdatesView },
  checkForUpdates: { input: NoInput, output: UpdatesView },
  downloadUpdate: { input: NoInput, output: UpdatesView },
  installUpdate: { input: NoInput, output: InstallUpdateResult },
  verifyOfflineUpdate: { input: NoInput, output: OfflineUpdateResult },
  openMaintenanceWindow: { input: MaintenanceWindowInput, output: UpdatesView },
  closeMaintenanceWindow: { input: NoInput, output: UpdatesView },

  getOrganization: { input: NoInput, output: OrganizationStructure },
  renameOrganization: { input: RenameOrganizationInput, output: OrganizationStructure },
  createBranch: { input: CreateBranchInput, output: OrganizationStructure },
  renameBranch: { input: RenameBranchInput, output: OrganizationStructure },
  setBranchActive: { input: SetBranchActiveInput, output: OrganizationStructure },
  createCounter: { input: CreateCounterInput, output: OrganizationStructure },
  renameCounter: { input: RenameCounterInput, output: OrganizationStructure },
  revokeCounter: { input: RevokeCounterInput, output: OrganizationStructure },
  setUserBranchRole: { input: SetUserBranchRoleInput, output: OrganizationStructure },

  listCustomers: { input: ListCustomersInput, output: CustomerList },
  getCustomerStatement: { input: z.object({ customerId: Id }), output: CustomerStatement },
  saveCustomer: { input: SaveCustomerInput, output: Customer },
  receiveCustomerPayment: { input: ReceiveCustomerPaymentInput, output: CustomerStatement },
  adjustCustomerBalance: { input: AdjustCustomerBalanceInput, output: CustomerStatement },
  getReportsOverview: { input: ReportsOverviewInput, output: ReportsOverview },
  getReorderList: { input: NoInput, output: ReorderList },
  getSignInBanner: { input: NoInput, output: SignInBanner.nullable() },
  getBranding: { input: NoInput, output: Branding },
  exportDocument: { input: ExportDocumentInput, output: ExportDocumentResult },
  searchDrapList: { input: DrapSearchInput, output: DrapSearchResult },
  saveBranding: { input: SaveBrandingInput, output: Branding },
  getCurrentShift: { input: NoInput, output: CurrentShift },
  openShift: { input: OpenShiftInput, output: ShiftSummary },
  closeShift: { input: CloseShiftInput, output: ShiftSummary },

  getLanStatus: { input: NoInput, output: LanServerStatus },
  setLanEnabled: { input: SetLanEnabledInput, output: LanServerStatus },
  createPairingCode: { input: CreatePairingCodeInput, output: PairingCode },
  getBranchConnection: { input: NoInput, output: BranchConnection },
  joinBranch: { input: JoinBranchInput, output: BranchConnection },
} as const satisfies Record<IpcMethod, { input: z.ZodType; output: z.ZodType }>;

export type IpcInput<M extends IpcMethod> = z.input<(typeof IPC_SCHEMAS)[M]['input']>;
export type IpcParsedInput<M extends IpcMethod> = z.output<(typeof IPC_SCHEMAS)[M]['input']>;
export type IpcResult<M extends IpcMethod> = z.output<(typeof IPC_SCHEMAS)[M]['output']>;

/** The exact surface exposed on `window.pharmacy`. Every call resolves to an envelope. */
export type PharmacyBridge = {
  [M in IpcMethod]: IpcInput<M> extends undefined
    ? () => Promise<IpcResponse<IpcResult<M>>>
    : (input: IpcInput<M>) => Promise<IpcResponse<IpcResult<M>>>;
};
