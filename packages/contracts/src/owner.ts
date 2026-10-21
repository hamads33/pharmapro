import { z } from 'zod';
import type { CloudSyncFreshness } from './sync';

/**
 * Owner web dashboard (M3B): read-only reports over synchronized records. Every amount is integer
 * paisa; every day is a Pakistan (Asia/Karachi) business date as recorded by the checkout PC.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
/** Longest range accepted by any report (protects the database; ~3 years). */
export const OWNER_MAX_RANGE_DAYS = 1100;
export const OWNER_PAGE_MAX = 100;

export const DateRangeQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine(
    (r) =>
      !Number.isNaN(Date.parse(`${r.from}T00:00:00Z`)) &&
      r.from === new Date(`${r.from}T00:00:00Z`).toISOString().slice(0, 10),
    {
      message: 'Invalid start date',
      path: ['from'],
    },
  )
  .refine(
    (r) =>
      !Number.isNaN(Date.parse(`${r.to}T00:00:00Z`)) &&
      r.to === new Date(`${r.to}T00:00:00Z`).toISOString().slice(0, 10),
    {
      message: 'Invalid end date',
      path: ['to'],
    },
  )
  .refine((r) => r.from <= r.to, {
    message: 'The start date is after the end date',
    path: ['from'],
  })
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= OWNER_MAX_RANGE_DAYS, {
    message: `Choose at most ${OWNER_MAX_RANGE_DAYS} days`,
    path: ['to'],
  });

const page = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(OWNER_PAGE_MAX).default(25),
};
const q = z.string().trim().max(60).default('');

export const SalesListQuery = z.object({ from: isoDate, to: isoDate, q, ...page });
export const SeriesQuery = z.object({
  from: isoDate,
  to: isoDate,
  granularity: z.enum(['day', 'week', 'month']).default('day'),
});
export const TopMedicinesQuery = z.object({
  from: isoDate,
  to: isoDate,
  by: z.enum(['revenue', 'quantity']).default('revenue'),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export const ProductsQuery = z.object({
  q,
  filter: z.enum(['all', 'in_stock', 'low', 'out', 'expired_only', 'disabled']).default('all'),
  ...page,
});
export const BatchesQuery = z.object({
  q,
  filter: z.enum(['expired', 'expiring', 'in_stock']).default('expiring'),
  ...page,
});
export const MovementsQuery = z.object({
  from: isoDate,
  to: isoDate,
  productId: z.string().max(64).optional(),
  kind: z
    .enum(['all', 'opening', 'purchase', 'adjustment', 'sale', 'return_release'])
    .default('all'),
  ...page,
});
export const PurchasesQuery = z.object({ from: isoDate, to: isoDate, q, ...page });
export const ReturnsQuery = z.object({ from: isoDate, to: isoDate, q, ...page });
export const QuarantineQuery = z.object({
  filter: z.enum(['held', 'all']).default('held'),
  ...page,
});

export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(256),
});
export const PasswordTokenInput = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
  password: z.string().max(256),
});
export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().max(256),
  /** Required when two-step verification is on. */
  code: z.string().trim().max(20).optional(),
});

// Two-step verification (M4A). A code is a 6-digit TOTP or a recovery code like K7QX2-M9PLD.
const MfaCode = z.string().trim().min(6, 'Enter the code').max(20);
export const MfaVerifyInput = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: MfaCode,
});
export const MfaSetupInput = z.object({ password: z.string().min(1).max(256) });
export const MfaEnableInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
/** Sensitive operations: password AND a current code. */
export const MfaReauthInput = z.object({ password: z.string().min(1).max(256), code: MfaCode });

export type LoginResponse = OwnerMe | { mfaRequired: true; challenge: string; expiresAt: string };
export interface MfaSetup {
  secret: string;
  otpauthUri: string;
}
export interface RecoveryCodes {
  recoveryCodes: string[];
}

// ---------------------------------------------------------------------------------------------
// Responses (types shared by the API and the dashboard)
// ---------------------------------------------------------------------------------------------

export interface OwnerMe {
  account: { id: string; email: string; displayName: string };
  csrfToken: string;
  features: { cashierReports: boolean; mfaRequired: boolean };
  mfa: { enabled: boolean; recoveryCodesLeft: number };
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Attached to every report: how current and trustworthy the cloud data is. */
export interface DataStatus {
  freshness: CloudSyncFreshness;
  /** Cloud accounting identities that currently fail (empty = all hold). */
  problems: string[];
  today: string;
}

export interface Overview extends DataStatus {
  range: { from: string; to: string };
  sales: { count: number; grossPaisa: number };
  returns: {
    count: number;
    refundCount: number;
    inventoryOnlyCount: number;
    refundedPaisa: number;
  };
  netSalesPaisa: number;
  cash: { receivedPaisa: number; refundedPaisa: number; netPaisa: number };
  stock: {
    productsWithSellableStock: number;
    sellableBatches: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    expiringBatches: number;
    expiredBatchesWithStock: number;
    quarantineHeldLots: number;
  };
  valuation: StockValuation;
  daily: SeriesPoint[];
}

export interface StockValuation {
  /** Batch cost × quantity on hand, for batches whose every receipt has a recorded cost. */
  sellablePaisa: number;
  expiredPaisa: number;
  disabledPaisa: number;
  /** Batches with stock but at least one receipt without a cost (opening stock without cost). */
  unvaluedBatches: number;
  method: string;
}

export interface SeriesPoint {
  bucket: string;
  salesCount: number;
  grossPaisa: number;
  refundedPaisa: number;
  netPaisa: number;
}

export interface SaleRow {
  id: string;
  receiptNo: string;
  businessDate: string;
  completedAt: string;
  lineCount: number;
  totalPaisa: number;
  refundedPaisa: number;
  returnCount: number;
  cashierName: string | null;
}

export interface SaleDetail extends SaleRow {
  subtotalPaisa: number;
  tenderedPaisa: number;
  changePaisa: number;
  lines: Array<{
    lineNo: number;
    productId: string;
    productName: string;
    unitLabel: string;
    quantity: number;
    baseQuantity: number;
    baseUnitPlural: string;
    unitPricePaisa: number;
    lineTotalPaisa: number;
    returnedQuantity: number;
    batches: Array<{ batchNo: string; expiryDate: string; quantityBase: number }>;
    serials: string[];
  }>;
  payments: Array<{
    method: string;
    amountPaisa: number;
    tenderedPaisa: number;
    changePaisa: number;
    receivedAt: string;
  }>;
  returns: Array<{
    id: string;
    returnNo: string;
    businessDate: string;
    kind: string;
    refundPaisa: number;
  }>;
}

export interface TopMedicine {
  productId: string;
  productName: string;
  baseUnitPlural: string;
  soldBase: number;
  revenuePaisa: number;
  returnedBase: number;
  saleCount: number;
}

export interface CashierRow {
  cashierId: string;
  cashierName: string;
  salesCount: number;
  grossPaisa: number;
}

export interface ProductStock {
  productId: string;
  productName: string;
  genericName: string | null;
  isActive: boolean;
  baseUnitPlural: string;
  onHandBase: number;
  sellableBase: number;
  expiredBase: number;
  quarantineBase: number;
  lowStockThresholdBase: number | null;
  nearestSellableExpiry: string | null;
  status: 'ok' | 'low' | 'out' | 'expired_only' | 'disabled';
  sellableValuePaisa: number | null;
}

export interface BatchRow {
  batchId: string;
  productId: string;
  productName: string;
  baseUnitPlural: string;
  batchNo: string;
  expiryDate: string;
  daysToExpiry: number;
  onHandBase: number;
  status: 'expired' | 'expiring' | 'ok' | 'empty';
  costPerBasePaisa: number | null;
  valuePaisa: number | null;
}

export interface ProductDetail {
  product: ProductStock & { sku: string | null; manufacturer: string | null };
  units: Array<{
    label: string;
    baseUnitsPerUnit: number;
    pricePaisa: number | null;
    isSellable: boolean;
    isActive: boolean;
  }>;
  barcodes: string[];
  batches: BatchRow[];
  quarantine: QuarantineRow[];
}

export interface MovementRow {
  id: number;
  occurredAt: string;
  productId: string;
  productName: string;
  batchNo: string;
  kind: string;
  quantityBase: number;
  balanceAfterBase: number;
  baseUnitPlural: string;
  reason: string | null;
  userName: string | null;
}

export interface PurchaseRow {
  id: string;
  supplierName: string;
  supplierInvoiceNo: string;
  invoiceDate: string;
  postedAt: string;
  totalCostPaisa: number;
  lineCount: number;
}
export interface PurchaseDetail extends PurchaseRow {
  notes: string | null;
  lines: Array<{
    lineNo: number;
    productName: string;
    unitLabel: string | null;
    quantity: number;
    baseQuantity: number;
    baseUnitPlural: string;
    unitCostPaisa: number;
    lineCostPaisa: number;
    batchNo: string;
    expiryDate: string;
  }>;
}
export interface SupplierRow {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  purchaseCount: number;
  totalCostPaisa: number;
  lastPurchaseAt: string | null;
}

export interface ReturnRow {
  id: string;
  returnNo: string;
  businessDate: string;
  createdAt: string;
  originalReceiptNo: string;
  saleId: string;
  kind: 'refund' | 'inventory_only';
  reasonCode: string;
  reasonNote: string;
  refundPaisa: number;
  lineCount: number;
}
export interface ReturnDetail extends ReturnRow {
  lines: Array<{
    lineNo: number;
    productName: string;
    unitLabel: string;
    quantity: number;
    baseQuantity: number;
    baseUnitPlural: string;
    unitPricePaisa: number;
    refundPaisa: number;
    condition: string;
    stockAction: string;
    batches: Array<{ batchNo: string; expiryDate: string; quantityBase: number }>;
  }>;
  quarantine: QuarantineRow[];
}

export interface QuarantineRow {
  lotId: string;
  returnId: string;
  returnNo: string;
  productName: string;
  baseUnitPlural: string;
  batchNo: string;
  expiryDate: string;
  quantityBase: number;
  heldBase: number;
  condition: string;
  serialized: boolean;
  createdAt: string;
  dispositions: Array<{ decision: string; quantityBase: number; note: string; decidedAt: string }>;
}

export interface SyncOverview extends DataStatus {
  device: { name: string; status: string; enrolledAt: string; lastSeenAt: string | null } | null;
  acceptedThroughSeq: number;
  snapshotThroughSeq: number;
  lastBatchAt: string | null;
  lastReconciliation: {
    checkedAt: string;
    matched: boolean;
    throughSeq: number;
    differences: Array<{
      metric: string;
      local: number | string | null;
      cloud: number | string | null;
    }>;
    cloudProblems: string[];
  } | null;
  integrityIssues: number;
  rejectedEvents: number;
}
