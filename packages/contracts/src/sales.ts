import { z } from 'zod';
import { CheckoutProduct, PinnedBatch, ScannedPack } from './catalog';
import { Id, IsoDate, Paisa, Quantity } from './common';

// ---------------------------------------------------------------------------------------------
// Completing a sale
// ---------------------------------------------------------------------------------------------

export const SaleLineInput = z.object({
  productId: Id,
  unitId: Id,
  quantity: Quantity,
  /** The price the cashier saw. A different catalog price is refused (CONFLICT), never applied. */
  unitPricePaisa: Paisa,
  pinnedBatchId: Id.nullable().default(null),
  /** Serialized packs; when present the quantity must equal their count. */
  packs: z.array(ScannedPack).max(500).default([]),
});
export type SaleLineInput = z.infer<typeof SaleLineInput>;

export const CompleteSaleInput = z.object({
  /** Generated when the bill starts; re-sending the same id never creates a second sale. */
  saleId: Id,
  lines: z.array(SaleLineInput).min(1, 'The bill is empty').max(200, 'Too many lines in one bill'),
  payment: z.object({
    method: z.literal('cash'),
    /** Cash handed over now (covers the total minus the part put on account). */
    tenderedPaisa: Paisa,
    /** Customer this bill is for (optional; required when part of it goes on account). */
    customerId: Id.nullable().default(null),
    /** Part of the total the customer will pay later (khata). 0 = all paid now. */
    onAccountPaisa: Paisa.default(0),
  }),
  /** The total the cashier showed the customer; must equal the recomputed total. */
  expectedTotalPaisa: Paisa,
});
export type CompleteSaleInput = z.infer<typeof CompleteSaleInput>;

/**
 * Receipt print lifecycle (M2B-1). `completed` = the Windows driver accepted the job, not proof of
 * paper; `uncertain` = the app stopped mid-print, so paper may or may not have come out.
 */
export const PrintJobStatus = z.enum([
  'pending',
  'processing',
  'completed',
  'failed',
  'uncertain',
  'cancelled',
]);
export type PrintJobStatus = z.infer<typeof PrintJobStatus>;

export const SaleLine = z.object({
  lineNo: z.number().int(),
  productId: Id,
  productName: z.string(),
  genericName: z.string().nullable(),
  unitLabel: z.string(),
  quantity: z.number().int(),
  baseQuantity: z.number().int(),
  baseUnitPlural: z.string(),
  unitPricePaisa: z.number().int(),
  lineTotalPaisa: z.number().int(),
  pinned: z.boolean(),
  /** Already returned on later return documents (same unit as quantity). */
  returnedQuantity: z.number().int(),
  allocations: z.array(
    z.object({ batchNo: z.string(), expiryDate: IsoDate, quantityBase: z.number().int() }),
  ),
  serials: z.array(z.string()),
});
export type SaleLine = z.infer<typeof SaleLine>;

export const SaleDetail = z.object({
  id: Id,
  receiptNo: z.string(),
  businessDate: IsoDate,
  completedAt: z.string(),
  cashierName: z.string(),
  lines: z.array(SaleLine),
  subtotalPaisa: z.number().int(),
  discountPaisa: z.number().int(),
  taxPaisa: z.number().int(),
  totalPaisa: z.number().int(),
  paymentMethod: z.literal('cash'),
  tenderedPaisa: z.number().int(),
  changePaisa: z.number().int(),
  /** Cash actually taken for this bill (total minus the part on account). */
  cashPaisa: z.number().int(),
  /** Part of the total put on the customer's account (khata). */
  onAccountPaisa: z.number().int(),
  customer: z.object({ id: Id, name: z.string() }).nullable(),
  /** The original receipt's print job. */
  printJob: z.object({
    id: Id,
    status: PrintJobStatus,
    attempts: z.number().int(),
    lastError: z.string().nullable(),
  }),
  /** Reprint jobs requested for this sale (each is a separate, visibly marked copy). */
  reprintCount: z.number().int(),
  /** Returns recorded against this sale (separate documents; the sale itself never changes). */
  returns: z.array(
    z.object({
      id: Id,
      returnNo: z.string(),
      createdAt: z.string(),
      kind: z.enum(['refund', 'inventory_only']),
      refundPaisa: z.number().int(),
    }),
  ),
  /** True when this request repeated an already completed sale (nothing new was written). */
  alreadyCompleted: z.boolean(),
});
export type SaleDetail = z.infer<typeof SaleDetail>;

export const SaleListInput = z.object({
  /** Receipt number (or part of it). */
  query: z.string().trim().max(40).default(''),
  businessDate: IsoDate.nullable().default(null),
  /** Inclusive business-date range (either end optional); used with or instead of businessDate. */
  dateFrom: IsoDate.nullable().default(null),
  dateTo: IsoDate.nullable().default(null),
  limit: z.number().int().min(1).max(500).default(200),
  offset: z.number().int().min(0).default(0),
});

export const SaleListItem = z.object({
  id: Id,
  receiptNo: z.string(),
  completedAt: z.string(),
  businessDate: IsoDate,
  cashierName: z.string(),
  lineCount: z.number().int(),
  totalPaisa: z.number().int(),
  printStatus: PrintJobStatus,
});
export type SaleListItem = z.infer<typeof SaleListItem>;

export const SaleList = z.object({
  items: z.array(SaleListItem),
  total: z.number().int(),
  /** Sum over all matching sales (not just this page). */
  totalPaisa: z.number().int(),
});
export type SaleList = z.infer<typeof SaleList>;

// ---------------------------------------------------------------------------------------------
// Unfinished bills (drafts): one per cashier, kept across lock, sign-out and restarts
// ---------------------------------------------------------------------------------------------

export const DraftLine = z.object({
  product: CheckoutProduct,
  unitId: Id,
  quantity: Quantity,
  pinnedBatch: PinnedBatch.nullable().default(null),
  packs: z.array(ScannedPack).max(500).default([]),
});
export type DraftLine = z.infer<typeof DraftLine>;
/** Used by main to re-validate stored drafts before trusting them. */
export const DraftLines = z.array(DraftLine);

export const SaveDraftInput = z.object({
  saleId: Id,
  /** An empty list removes the draft (bill finished or cleared). */
  lines: z.array(DraftLine).max(200),
});

export const DiscardDraftInput = z.object({ saleId: Id });

export const CheckoutDraft = z.object({
  saleId: Id,
  lines: z.array(DraftLine),
  updatedAt: z.string(),
});
export type CheckoutDraft = z.infer<typeof CheckoutDraft>;

export const CheckoutDraftState = z.object({
  /** The signed-in user's own unfinished bill, with product prices/stock refreshed. */
  draft: CheckoutDraft.nullable(),
  /** Lines whose product can no longer be sold (removed from the restored bill). */
  droppedLines: z.array(z.object({ productName: z.string(), reason: z.string() })),
  /** Other users' unfinished bills: shown as a notice only, never opened or completed here. */
  otherParked: z.array(
    z.object({ cashierName: z.string(), lineCount: z.number().int(), updatedAt: z.string() }),
  ),
});
export type CheckoutDraftState = z.infer<typeof CheckoutDraftState>;

export const RefreshProductsInput = z.object({ productIds: z.array(Id).min(1).max(200) });
export const RefreshProductsResult = z.object({
  items: z.array(CheckoutProduct),
  /** Products that are no longer sellable (inactive, or no priced unit). */
  unavailable: z.array(Id),
});

// ---------------------------------------------------------------------------------------------
// Clock integrity
// ---------------------------------------------------------------------------------------------

export const ClockStatus = z.object({
  state: z.enum(['ok', 'rolled_back']),
  nowUtc: z.string(),
  /** Latest time this database has recorded. */
  highWaterUtc: z.string(),
  /** How far the PC clock is behind the latest recorded time (0 when ok). */
  behindMinutes: z.number().int().nonnegative(),
  /** Today in Pakistan time according to the PC clock. */
  businessDate: IsoDate,
  toleranceMinutes: z.number().int(),
});
export type ClockStatus = z.infer<typeof ClockStatus>;

export const ConfirmClockInput = z.object({
  /** The administrator states the PC clock now shows the correct date and time. */
  confirmCorrect: z.literal(true),
  note: z.string().trim().min(3, 'Say what was checked (at least 3 characters)').max(200),
});
