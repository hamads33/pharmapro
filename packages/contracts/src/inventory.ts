import { z } from 'zod';
import {
  Id,
  IsoDate,
  OptionalText,
  PageInput,
  Paisa,
  Quantity,
  RequiredText,
  Text,
} from './common';

const BatchNo = RequiredText(40, 'Batch number').regex(/^[^\s].*$/, 'Batch number is required');

// ---------------------------------------------------------------------------------------------
// Purchases (PUR-02, INV-02, INV-03)
// ---------------------------------------------------------------------------------------------

export const PurchaseLineInput = z.object({
  productId: Id,
  unitId: Id,
  quantity: Quantity,
  batchNo: BatchNo,
  expiryDate: IsoDate,
  unitCostPaisa: Paisa,
});
export type PurchaseLineInput = z.input<typeof PurchaseLineInput>;

export const PostPurchaseInput = z
  .object({
    /** Generated once per form; posting the same request twice records it once. */
    requestId: Id,
    supplierId: Id,
    supplierInvoiceNo: RequiredText(40, 'Invoice number'),
    invoiceDate: IsoDate,
    notes: OptionalText(500),
    lines: z.array(PurchaseLineInput).min(1, 'Add at least one line').max(200, 'At most 200 lines'),
  })
  .superRefine((p, ctx) => {
    const seen = new Map<string, string>();
    p.lines.forEach((line, i) => {
      const key = `${line.productId}|${line.batchNo.trim().toLowerCase()}`;
      const expiry = seen.get(key);
      if (expiry !== undefined && expiry !== line.expiryDate) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', i, 'expiryDate'],
          message: 'Same batch is listed with a different expiry',
        });
      }
      seen.set(key, line.expiryDate);
    });
  });
export type PostPurchaseInput = z.input<typeof PostPurchaseInput>;

export const PurchaseLine = z.object({
  lineNo: z.number().int(),
  productId: Id,
  productName: z.string(),
  unitLabel: z.string(),
  quantity: z.number().int(),
  baseQuantity: z.number().int(),
  baseUnitPlural: z.string(),
  unitCostPaisa: z.number().int().nullable(),
  lineCostPaisa: z.number().int().nullable(),
  batchNo: z.string(),
  expiryDate: IsoDate,
});

export const PurchaseDetail = z.object({
  id: Id,
  supplierId: Id,
  supplierName: z.string(),
  supplierInvoiceNo: z.string(),
  invoiceDate: IsoDate,
  notes: z.string().nullable(),
  totalCostPaisa: z.number().int().nullable(),
  postedAt: z.string(),
  postedByName: z.string(),
  lines: z.array(PurchaseLine),
  /** True when this call replayed an already-posted request (idempotency). */
  alreadyPosted: z.boolean(),
});
export type PurchaseDetail = z.infer<typeof PurchaseDetail>;

export const PurchaseListInput = z.object({ query: Text(100).default(''), ...PageInput });
export const PurchaseListItem = z.object({
  id: Id,
  supplierName: z.string(),
  supplierInvoiceNo: z.string(),
  invoiceDate: IsoDate,
  lineCount: z.number().int(),
  totalCostPaisa: z.number().int().nullable(),
  postedAt: z.string(),
  postedByName: z.string(),
});
export type PurchaseListItem = z.infer<typeof PurchaseListItem>;
export const PurchaseList = z.object({ items: z.array(PurchaseListItem), total: z.number().int() });

export const GetByIdInput = z.object({ id: Id });

// ---------------------------------------------------------------------------------------------
// Stock views
// ---------------------------------------------------------------------------------------------

const UnitLadder = z.array(z.object({ label: z.string(), baseUnitsPerUnit: z.number().int() }));

export const ProductStockInput = z.object({
  query: Text(100).default(''),
  filter: z.enum(['all', 'in_stock', 'low_stock', 'out_of_stock']).default('all'),
  ...PageInput,
});
export const ProductStockRow = z.object({
  rack: z.string().optional(),
  productId: Id,
  productName: z.string(),
  genericName: z.string().nullable(),
  isActive: z.boolean(),
  baseUnitPlural: z.string(),
  units: UnitLadder,
  onHandBase: z.number().int(),
  eligibleBase: z.number().int(),
  expiredBase: z.number().int(),
  nearestEligibleExpiry: IsoDate.nullable(),
  lowStockThresholdBase: z.number().int().nullable(),
  status: z.enum(['ok', 'low', 'out', 'expired_only']),
  batchCount: z.number().int(),
});
export type ProductStockRow = z.infer<typeof ProductStockRow>;
export const ProductStockList = z.object({
  items: z.array(ProductStockRow),
  total: z.number().int(),
});

export const BatchStockInput = z.object({
  query: Text(100).default(''),
  productId: Id.nullable().default(null),
  filter: z.enum(['with_stock', 'expiring', 'expired', 'all']).default('with_stock'),
  ...PageInput,
});
export const BatchStockRow = z.object({
  batchId: Id,
  productId: Id,
  productName: z.string(),
  batchNo: z.string(),
  expiryDate: IsoDate,
  daysToExpiry: z.number().int(),
  quantityBase: z.number().int(),
  baseUnitPlural: z.string(),
  units: z.array(z.object({ id: Id, label: z.string(), baseUnitsPerUnit: z.number().int() })),
  status: z.enum(['ok', 'expiring', 'expired', 'empty']),
});
export type BatchStockRow = z.infer<typeof BatchStockRow>;
export const BatchStockList = z.object({
  items: z.array(BatchStockRow),
  total: z.number().int(),
  today: IsoDate,
});

export const MovementListInput = z.object({
  productId: Id.nullable().default(null),
  batchId: Id.nullable().default(null),
  ...PageInput,
});
export const MovementRow = z.object({
  id: z.number().int(),
  occurredAt: z.string(),
  kind: z.enum(['opening', 'purchase', 'adjustment', 'sale', 'return_release']),
  productId: Id,
  productName: z.string(),
  batchNo: z.string(),
  expiryDate: IsoDate,
  quantityBase: z.number().int(),
  balanceAfterBase: z.number().int(),
  baseUnitPlural: z.string(),
  unitLabel: z.string(),
  unitQuantity: z.number().int(),
  reason: z.string().nullable(),
  userName: z.string(),
  sourceId: Id,
});
export type MovementRow = z.infer<typeof MovementRow>;
export const MovementList = z.object({ items: z.array(MovementRow), total: z.number().int() });

// ---------------------------------------------------------------------------------------------
// Stock writes (INV-01, INV-08)
// ---------------------------------------------------------------------------------------------

export const OpeningStockInput = z.object({
  requestId: Id,
  productId: Id,
  unitId: Id,
  quantity: Quantity,
  batchNo: BatchNo,
  expiryDate: IsoDate,
  unitCostPaisa: Paisa.nullable(),
  sourceNote: RequiredText(200, 'Source').min(3, 'Describe where this count came from'),
  /** Expired stock may be recorded (so counts reconcile) but only when acknowledged. */
  acknowledgeExpired: z.boolean().default(false),
});
export type OpeningStockInput = z.input<typeof OpeningStockInput>;

export const AdjustmentReason = z.enum([
  'count_correction',
  'damaged',
  'expired_disposal',
  'lost',
  'found',
  'other',
]);
export type AdjustmentReason = z.infer<typeof AdjustmentReason>;

export const AdjustmentInput = z
  .object({
    requestId: Id,
    batchId: Id,
    direction: z.enum(['increase', 'decrease']),
    unitId: Id,
    quantity: Quantity,
    reasonCode: AdjustmentReason,
    note: z.string().trim().min(3, 'Explain the adjustment (at least 3 characters)').max(300),
  })
  .superRefine((a, ctx) => {
    const decreasing = ['damaged', 'expired_disposal', 'lost'];
    if (decreasing.includes(a.reasonCode) && a.direction !== 'decrease') {
      ctx.addIssue({
        code: 'custom',
        path: ['direction'],
        message: 'This reason can only remove stock',
      });
    }
    if (a.reasonCode === 'found' && a.direction !== 'increase') {
      ctx.addIssue({ code: 'custom', path: ['direction'], message: '"Found" can only add stock' });
    }
  });
export type AdjustmentInput = z.input<typeof AdjustmentInput>;

export const StockChangeResult = z.object({
  sourceId: Id,
  batchId: Id,
  quantityBase: z.number().int(),
  balanceAfterBase: z.number().int(),
  /** True when this call replayed an already-recorded request (idempotency). */
  alreadyRecorded: z.boolean(),
});
export type StockChangeResult = z.infer<typeof StockChangeResult>;

export const StockIntegrity = z.object({
  checkedBatches: z.number().int(),
  mismatches: z.array(
    z.object({ batchId: Id, ledgerBase: z.number().int(), balanceBase: z.number().int() }),
  ),
  /** Returns reconciliation (M2B-2): plain-language problems; empty when everything agrees. */
  returnsProblems: z.array(z.string()),
});

// ---------------------------------------------------------------------------------------------
// Audit log (AUTH-03, INV-08)
// ---------------------------------------------------------------------------------------------

export const AuditListInput = z.object({
  entityType: z.string().max(40).nullable().default(null),
  ...PageInput,
});
export const AuditRow = z.object({
  id: z.number().int(),
  occurredAt: z.string(),
  userName: z.string().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  summary: z.string(),
});
export type AuditRow = z.infer<typeof AuditRow>;
export const AuditList = z.object({ items: z.array(AuditRow), total: z.number().int() });
