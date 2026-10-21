import { z } from 'zod';
import { Id, IsoDate, Paisa } from './common';
import { PrintJobStatus } from './sales';

/**
 * Returns and refunds (M2B-2). A return never changes the original sale: it is a separate,
 * immutable record. Returned medicine goes to QUARANTINE (outside sellable stock); only an
 * authorised inspection with a recorded disposition can release it.
 */

export const ReturnReason = z.enum([
  'changed_mind',
  'wrong_item',
  'damaged_or_defective',
  'expired_or_short_dated',
  'adverse_reaction',
  'prescription_changed',
  'other',
]);
export type ReturnReason = z.infer<typeof ReturnReason>;

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  changed_mind: 'Customer changed mind',
  wrong_item: 'Wrong item sold',
  damaged_or_defective: 'Damaged or defective',
  expired_or_short_dated: 'Expired or short-dated',
  adverse_reaction: 'Adverse reaction reported',
  prescription_changed: 'Prescription changed',
  other: 'Other',
};

export const ReturnCondition = z.enum([
  'sealed_intact',
  'opened',
  'damaged',
  'expired',
  'not_inspected',
]);
export type ReturnCondition = z.infer<typeof ReturnCondition>;

export const RETURN_CONDITION_LABELS: Record<ReturnCondition, string> = {
  sealed_intact: 'Sealed, intact',
  opened: 'Opened',
  damaged: 'Damaged',
  expired: 'Expired',
  not_inspected: 'Not inspected',
};

/** What happens to the returned goods now. Neither option adds sellable stock. */
export const ReturnStockAction = z.enum(['quarantine', 'dispose']);
export type ReturnStockAction = z.infer<typeof ReturnStockAction>;

// ---------------------------------------------------------------------------------------------
// Looking up a sale to return against
// ---------------------------------------------------------------------------------------------

export const SaleForReturnInput = z.object({ saleId: Id });

export const ReturnableLine = z.object({
  saleItemId: Id,
  lineNo: z.number().int(),
  productName: z.string(),
  unitLabel: z.string(),
  baseUnitsPerUnit: z.number().int(),
  baseUnitPlural: z.string(),
  /** Original price per selling unit (refunds use this, never the current price). */
  unitPricePaisa: z.number().int(),
  soldQuantity: z.number().int(),
  returnedQuantity: z.number().int(),
  returnableQuantity: z.number().int(),
  batches: z.array(
    z.object({
      batchNo: z.string(),
      expiryDate: IsoDate,
      soldBase: z.number().int(),
      returnedBase: z.number().int(),
    }),
  ),
  /** Serialized packs sold on this line; returned ones are marked. */
  serials: z.array(z.object({ codeId: Id, serial: z.string(), returned: z.boolean() })),
});
export type ReturnableLine = z.infer<typeof ReturnableLine>;

export const SaleForReturn = z.object({
  saleId: Id,
  receiptNo: z.string(),
  completedAt: z.string(),
  businessDate: IsoDate,
  cashierName: z.string(),
  totalPaisa: z.number().int(),
  refundedPaisa: z.number().int(),
  ageDays: z.number().int(),
  lines: z.array(ReturnableLine),
  previousReturns: z.array(
    z.object({
      id: Id,
      returnNo: z.string(),
      createdAt: z.string(),
      kind: z.enum(['refund', 'inventory_only']),
      refundPaisa: z.number().int(),
    }),
  ),
  /** When set, no return can be recorded against this sale (with the reason). */
  blockedReason: z.string().nullable(),
});
export type SaleForReturn = z.infer<typeof SaleForReturn>;

// ---------------------------------------------------------------------------------------------
// Completing a return
// ---------------------------------------------------------------------------------------------

export const ReturnLineInput = z.object({
  saleItemId: Id,
  /** In the line's original selling unit (whole units only; packs are not split). */
  quantity: z
    .number({ message: 'Enter a quantity' })
    .int('Use whole numbers')
    .min(1, 'Quantity must be at least 1')
    .max(1_000_000),
  condition: ReturnCondition,
  stockAction: ReturnStockAction,
  /** Serialized line: exactly the packs being returned (count must equal quantity). */
  serialCodeIds: z.array(Id).max(500).default([]),
});
export type ReturnLineInput = z.infer<typeof ReturnLineInput>;

export const ReturnAuthorization = z.discriminatedUnion('mode', [
  /** The signed-in user is an administrator and confirms personally. */
  z.object({ mode: z.literal('self') }),
  /** An administrator enters their credentials at the counter for a cashier's return. */
  z.object({
    mode: z.literal('administrator'),
    username: z.string().trim().min(1, 'Enter the administrator username').max(64),
    password: z.string().min(1, 'Enter the administrator password').max(256),
  }),
]);

export const CompleteReturnInput = z.object({
  /** Generated when the return form opens; re-sending never refunds twice. */
  returnId: Id,
  saleId: Id,
  kind: z.enum(['refund', 'inventory_only']),
  reason: ReturnReason,
  reasonNote: z.string().trim().min(3, 'Describe the reason (at least 3 characters)').max(200),
  lines: z.array(ReturnLineInput).min(1, 'Choose at least one item to return').max(200),
  /** The refund shown to the customer; must equal the recomputed refund. */
  expectedRefundPaisa: Paisa,
  authorization: ReturnAuthorization,
  /** The person confirmed the amount on screen before money is paid out. */
  confirmed: z.literal(true, { message: 'Confirm the return first' }),
});
export type CompleteReturnInput = z.infer<typeof CompleteReturnInput>;

export const ReturnDetail = z.object({
  id: Id,
  returnNo: z.string(),
  saleId: Id,
  originalReceiptNo: z.string(),
  createdAt: z.string(),
  businessDate: IsoDate,
  kind: z.enum(['refund', 'inventory_only']),
  reason: ReturnReason,
  reasonNote: z.string(),
  recordedByName: z.string(),
  authorizedByName: z.string(),
  refundPaisa: z.number().int(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      productName: z.string(),
      unitLabel: z.string(),
      quantity: z.number().int(),
      baseQuantity: z.number().int(),
      baseUnitPlural: z.string(),
      unitPricePaisa: z.number().int(),
      refundPaisa: z.number().int(),
      condition: ReturnCondition,
      stockAction: ReturnStockAction,
      batches: z.array(
        z.object({ batchNo: z.string(), expiryDate: IsoDate, quantityBase: z.number().int() }),
      ),
      serials: z.array(z.string()),
    }),
  ),
  printJob: z.object({ id: Id, status: PrintJobStatus }),
  alreadyCompleted: z.boolean(),
});
export type ReturnDetail = z.infer<typeof ReturnDetail>;

export const ReturnListInput = z.object({
  query: z.string().trim().max(40).default(''),
  limit: z.number().int().min(1).max(500).default(200),
});
export const ReturnListItem = z.object({
  id: Id,
  returnNo: z.string(),
  originalReceiptNo: z.string(),
  createdAt: z.string(),
  kind: z.enum(['refund', 'inventory_only']),
  reason: ReturnReason,
  lineCount: z.number().int(),
  refundPaisa: z.number().int(),
  recordedByName: z.string(),
  authorizedByName: z.string(),
});
export type ReturnListItem = z.infer<typeof ReturnListItem>;
export const ReturnList = z.object({
  items: z.array(ReturnListItem),
  total: z.number().int(),
  refundedPaisa: z.number().int(),
});
export type ReturnList = z.infer<typeof ReturnList>;

// ---------------------------------------------------------------------------------------------
// Quarantine (returned stock) and dispositions
// ---------------------------------------------------------------------------------------------

export const QuarantineListInput = z.object({
  filter: z.enum(['open', 'all']).default('open'),
  limit: z.number().int().min(1).max(500).default(200),
});

export const QuarantineLot = z.object({
  id: Id,
  returnId: Id,
  returnNo: z.string(),
  productName: z.string(),
  baseUnitPlural: z.string(),
  batchNo: z.string(),
  expiryDate: IsoDate,
  quantityBase: z.number().int(),
  remainingBase: z.number().int(),
  condition: ReturnCondition,
  serialized: z.boolean(),
  createdAt: z.string(),
  dispositions: z.array(
    z.object({
      decision: z.enum(['release_to_stock', 'dispose', 'return_to_supplier']),
      quantityBase: z.number().int(),
      note: z.string(),
      decidedByName: z.string(),
      decidedAt: z.string(),
    }),
  ),
  /** Why this lot cannot be released to sellable stock (empty = release is possible). */
  releaseBlockers: z.array(z.string()),
});
export type QuarantineLot = z.infer<typeof QuarantineLot>;

export const QuarantineList = z.object({
  items: z.array(QuarantineLot),
  /** Owner policy: may inspected returns be released to sellable stock at all? */
  releaseEnabled: z.boolean(),
});
export type QuarantineList = z.infer<typeof QuarantineList>;

export const DispositionInput = z.object({
  /** Generated once per decision; repeating it never moves stock twice. */
  requestId: Id,
  lotId: Id,
  decision: z.enum(['release_to_stock', 'dispose', 'return_to_supplier']),
  quantityBase: z.number().int().min(1).max(1_000_000),
  note: z.string().trim().min(3, 'Say what was checked or done (at least 3 characters)').max(200),
  /** Required for a release: every item must be confirmed by the inspecting administrator. */
  inspection: z
    .object({
      packagingSealedUndamaged: z.boolean(),
      batchAndExpiryMatchPack: z.boolean(),
      storageConditionsAcceptable: z.boolean(),
      notRecalledOrQuarantinedBySupplier: z.boolean(),
    })
    .nullable()
    .default(null),
});

export const ReturnsPolicy = z.object({
  releaseEnabled: z.boolean(),
  updatedAt: z.string().nullable(),
});
export type ReturnsPolicy = z.infer<typeof ReturnsPolicy>;
export const SaveReturnsPolicyInput = z.object({
  releaseEnabled: z.boolean(),
  /** The administrator states the pharmacy owner approved this resale policy. */
  ownerApproved: z.boolean(),
});
