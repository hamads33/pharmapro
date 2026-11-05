import { z } from 'zod';
import { Id } from './common';
import { PrintJobStatus } from './sales';
import { IntegrationState } from './status';

// ---------------------------------------------------------------------------------------------
// Pharmacy identity on receipts
// ---------------------------------------------------------------------------------------------

const Line = (max: number) => z.string().trim().max(max, `Use at most ${max} characters`);

export const PharmacyProfileInput = z.object({
  name: Line(60).min(1, 'Pharmacy name is required'),
  address1: Line(60),
  address2: Line(60),
  phone: Line(30),
  licenceNo: Line(40),
  footer: Line(200),
});
export type PharmacyProfileInput = z.infer<typeof PharmacyProfileInput>;

export const PharmacyProfile = z.object({
  configured: z.boolean(),
  name: z.string(),
  address1: z.string(),
  address2: z.string(),
  phone: z.string(),
  licenceNo: z.string(),
  footer: z.string(),
  updatedAt: z.string().nullable(),
});
export type PharmacyProfile = z.infer<typeof PharmacyProfile>;

// ---------------------------------------------------------------------------------------------
// Printer settings (admin)
// ---------------------------------------------------------------------------------------------

const Mm = (min: number, max: number, label: string) =>
  z
    .number({ message: `Enter ${label}` })
    .int('Use whole millimetres')
    .min(min, `${label} must be at least ${min} mm`)
    .max(max, `${label} can be at most ${max} mm`);

const Note = z
  .string()
  .trim()
  .max(120, 'Use at most 120 characters')
  .nullable()
  .transform((v) => (v ? v : null));

export const ReceiptDesignInput = z.object({
  layout: z.enum(['standard', 'classic']).optional(),
  sectionSizes: z
    .object({
      header: z.number().int().min(10).max(24),
      meta: z.number().int().min(10).max(20),
      items: z.number().int().min(10).max(20),
      totals: z.number().int().min(10).max(20),
      total: z.number().int().min(14).max(28),
      footer: z.number().int().min(10).max(20),
    })
    .optional(),
  logoWidthMm: z.number().int().min(10).max(48).optional(),
  receiptLogo: z
    .string()
    .max(250000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
    .nullable()
    .optional(),
  showLogo: z.boolean(),
  headerAlign: z.enum(['center', 'left']),
  shopNameSize: z.enum(['normal', 'large', 'xl']),
  headerNote: Note,
  showCashier: z.boolean(),
  showItemNumbers: z.boolean(),
  showSummary: z.boolean(),
  showQr: z.boolean(),
  policyNote: Note,
  compact: z.boolean(),
});
export type ReceiptDesignInput = z.infer<typeof ReceiptDesignInput>;

export const ReceiptFormatInput = z
  .object({
    paperWidthMm: z.union([z.literal(58), z.literal(80)]),
    printableWidthMm: Mm(40, 80, 'Printable width'),
    marginTopMm: Mm(0, 20, 'Top margin'),
    marginRightMm: Mm(0, 15, 'Right margin'),
    marginBottomMm: Mm(0, 30, 'Bottom margin'),
    marginLeftMm: Mm(0, 15, 'Left margin'),
    fontSize: z.enum(['normal', 'large']),
    design: ReceiptDesignInput.optional(),
  })
  .superRefine((f, ctx) => {
    if (f.printableWidthMm > f.paperWidthMm)
      ctx.addIssue({
        code: 'custom',
        path: ['printableWidthMm'],
        message: 'Printable width cannot be wider than the paper',
      });
    if (f.printableWidthMm - f.marginLeftMm - f.marginRightMm < 44)
      ctx.addIssue({
        code: 'custom',
        path: ['marginLeftMm'],
        message: 'Left + right margins leave less than 44 mm for text',
      });
  });
export type ReceiptFormatInput = z.infer<typeof ReceiptFormatInput>;

export const PrinterSettingsInput = z.object({
  /** Windows printer queue name exactly as installed; null = no printer chosen. */
  printerName: z.string().trim().min(1).max(200).nullable(),
  format: ReceiptFormatInput,
  /** Send the receipt to the printer right after each sale is saved. */
  autoPrint: z.boolean(),
});
export type PrinterSettingsInput = z.infer<typeof PrinterSettingsInput>;

export const InstalledPrinter = z.object({
  name: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  /** What the Windows spooler reports (may be stale; never proof the device is connected). */
  reportedStatus: z.string().nullable(),
  simulated: z.boolean(),
});
export type InstalledPrinter = z.infer<typeof InstalledPrinter>;

export const PrinterHealth = z.object({
  state: IntegrationState,
  label: z.string(),
  detail: z.string(),
});

export const PrinterSetup = z.object({
  settings: PrinterSettingsInput,
  /** 'windows_driver' in real use; 'simulated' only in development/test builds. */
  driverMode: z.enum(['windows_driver', 'simulated']),
  installed: z.array(InstalledPrinter),
  /** Why the printer list could not be read, if it could not. */
  listError: z.string().nullable(),
  /** The saved printer is no longer installed in Windows. */
  selectedMissing: z.boolean(),
  lastTest: z
    .object({
      at: z.string(),
      outcome: z.enum(['completed', 'failed', 'uncertain']),
      message: z.string().nullable(),
      simulated: z.boolean(),
    })
    .nullable(),
  /** A person confirmed a test receipt physically printed correctly on this printer. */
  confirmation: z
    .object({ at: z.string(), byName: z.string(), printerName: z.string() })
    .nullable(),
  health: PrinterHealth,
});
export type PrinterSetup = z.infer<typeof PrinterSetup>;

export const PreviewReceiptInput = z.object({
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('sample') }),
    z.object({ kind: z.literal('sale'), saleId: Id }),
  ]),
  /** Unsaved settings/profile being edited, so the preview updates before saving. */
  format: ReceiptFormatInput.optional(),
  profile: PharmacyProfileInput.optional(),
});

export const ReceiptPreview = z.object({
  /** Self-contained HTML (no scripts) exactly as sent to the printer driver. */
  html: z.string(),
  paperWidthMm: z.number().int(),
});
export type ReceiptPreview = z.infer<typeof ReceiptPreview>;

export const PrintOutcomeView = z.object({
  outcome: z.enum(['completed', 'failed', 'uncertain']),
  /** Plain-language explanation; null on success. */
  message: z.string().nullable(),
  errorCode: z.string().nullable(),
  printerName: z.string().nullable(),
  simulated: z.boolean(),
});
export type PrintOutcomeView = z.infer<typeof PrintOutcomeView>;

export const ConfirmTestPrintInput = z.object({
  printedCorrectly: z.boolean(),
  note: z.string().trim().max(200).default(''),
});

// ---------------------------------------------------------------------------------------------
// Print jobs (any signed-in user: cashiers print, retry and reprint receipts)
// ---------------------------------------------------------------------------------------------

export const PrintJobView = z.object({
  id: Id,
  saleId: Id,
  receiptNo: z.string(),
  kind: z.enum(['sale_receipt', 'sale_reprint', 'return_receipt', 'return_reprint']),
  /** Set for return receipts (receiptNo is then the return number). */
  returnId: Id.nullable(),
  copyNumber: z.number().int(),
  status: PrintJobStatus,
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  lastErrorCode: z.string().nullable(),
  printerName: z.string().nullable(),
  requestedByName: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  /** Whether the latest attempt went to the simulated (test) printer. */
  simulated: z.boolean(),
});
export type PrintJobView = z.infer<typeof PrintJobView>;

export const PrintJobListInput = z.object({
  /** With a sale id only: that sale's own receipts (not its return receipts). */
  saleId: Id.nullable().default(null),
  returnId: Id.nullable().default(null),
  /** 'attention' = pending, failed, uncertain or processing. */
  filter: z.enum(['attention', 'all']).default('attention'),
  limit: z.number().int().min(1).max(200).default(50),
});
export const PrintJobList = z.object({
  items: z.array(PrintJobView),
  counts: z.object({
    pending: z.number().int(),
    processing: z.number().int(),
    failed: z.number().int(),
    uncertain: z.number().int(),
  }),
});
export type PrintJobList = z.infer<typeof PrintJobList>;

export const PrintJobInput = z.object({ jobId: Id });
export const ReprintInput = z.object({
  saleId: Id,
  /** Reprint this return's receipt instead of the sale receipt. */
  returnId: Id.nullable().default(null),
  /** Generated once per click; repeating the request never creates a second copy. */
  requestId: Id,
});
export const ResolveUncertainInput = z.object({
  jobId: Id,
  /** What the person at the printer saw. */
  resolution: z.enum(['printed', 'not_printed']),
});
