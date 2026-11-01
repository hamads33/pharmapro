import { z } from 'zod';
import { Paisa } from './common';

/** Cashier shifts and the cash drawer (M6B, Q-87). */
export const ShiftSummary = z.object({
  id: z.string(),
  counterId: z.string(),
  counterCode: z.string(),
  counterName: z.string(),
  cashierId: z.string(),
  cashierName: z.string(),
  status: z.enum(['open', 'closed']),
  openedAt: z.string(),
  openingFloatPaisa: z.number().int(),
  saleCount: z.number().int(),
  cashSalesPaisa: z.number().int(),
  refundCount: z.number().int(),
  refundsPaisa: z.number().int(),
  /** Float + cash sales − cash refunds booked to this shift. */
  expectedCashPaisa: z.number().int(),
  closedAt: z.string().nullable(),
  countedCashPaisa: z.number().int().nullable(),
  variancePaisa: z.number().int().nullable(),
  approvedByName: z.string().nullable(),
  closeNote: z.string().nullable(),
  /** A closing variance larger than this needs a manager's approval. */
  varianceApprovalPaisa: z.number().int(),
});
export type ShiftSummary = z.infer<typeof ShiftSummary>;

export const CurrentShift = z.object({ shift: ShiftSummary.nullable() });
export const OpenShiftInput = z.object({ openingFloatPaisa: Paisa }).strict();
export const CloseShiftInput = z
  .object({
    shiftId: z.uuid(),
    countedCashPaisa: Paisa,
    note: z.string().trim().max(300).default(''),
    approval: z
      .object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(256) })
      .nullable()
      .default(null),
  })
  .strict();

/** LAN link between counters and the branch's main PC (M6B, Option A). */
export const LanServerStatus = z.object({
  /** This PC hosts the branch engine (it is the main counter). */
  role: z.literal('main'),
  enabled: z.boolean(),
  listening: z.boolean(),
  port: z.number().int(),
  addresses: z.array(z.string()),
  /** SHA-256 of this PC's LAN certificate, shown during pairing. */
  fingerprint: z.string().nullable(),
  error: z.string().nullable(),
});
export type LanServerStatus = z.infer<typeof LanServerStatus>;

export const BranchConnection = z.object({
  /** standalone: a normal PC (single counter or main). client: a LAN counter of a branch. */
  mode: z.enum(['standalone', 'client']),
  state: z.enum(['not_applicable', 'connected', 'unreachable', 'revoked']),
  mainAddress: z.string().nullable(),
  counterCode: z.string().nullable(),
  counterName: z.string().nullable(),
  branchName: z.string().nullable(),
  lastContactAt: z.string().nullable(),
  roundTripMs: z.number().nullable(),
  message: z.string().nullable(),
});
export type BranchConnection = z.infer<typeof BranchConnection>;

export const SetLanEnabledInput = z.object({ enabled: z.boolean() }).strict();
export const CreatePairingCodeInput = z
  .object({ counterId: z.string().regex(/^ctr_[0-9a-z]{4,60}$/) })
  .strict();
export const PairingCode = z.object({
  counterId: z.string(),
  code: z.string(),
  expiresAt: z.string(),
  addresses: z.array(z.string()),
  port: z.number().int(),
  fingerprint: z.string(),
});
export const JoinBranchInput = z
  .object({
    address: z
      .string()
      .trim()
      .regex(
        /^[0-9A-Za-z.-]{1,253}(:[0-9]{1,5})?$/,
        'Enter the main counter’s address, e.g. 192.168.1.10',
      ),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .transform((v) => v.replace(/[\s-]/g, ''))
      .pipe(z.string().regex(/^[0-9A-Z]{10}$/, 'The pairing code has 10 letters and digits')),
  })
  .strict();
