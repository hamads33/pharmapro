import { z } from 'zod';
import { IsoDate } from './common';

/** Local reports (desktop), computed from this branch's saved records only. */
export const ReportPeriod = z.enum(['today', 'week', 'month', 'year', 'custom']);
export type ReportPeriod = z.infer<typeof ReportPeriod>;

/** Longest custom range (inclusive days). */
export const MAX_REPORT_RANGE_DAYS = 366;

/** A preset period, or 'custom' with business dates [from, to] (a single day: from = to). */
const RangeFields = {
  period: ReportPeriod.default('month'),
  from: IsoDate.nullable().default(null),
  to: IsoDate.nullable().default(null),
};
const checkRange = (
  v: { period: ReportPeriod; from: string | null; to: string | null },
  ctx: z.RefinementCtx,
) => {
  if (v.period !== 'custom') return;
  if (!v.from || !v.to) {
    ctx.addIssue({ code: 'custom', path: ['from'], message: 'Choose a start and an end date' });
    return;
  }
  if (v.from > v.to)
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end date is before the start date',
    });
  else if ((Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1 > MAX_REPORT_RANGE_DAYS)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Choose at most one year' });
};

export const ReportsOverviewInput = z.object(RangeFields).strict().superRefine(checkRange);
export type ReportsOverviewInput = z.infer<typeof ReportsOverviewInput>;

export const ReportsOverview = z.object({
  period: ReportPeriod,
  from: z.string(),
  to: z.string(),
  salesCount: z.number().int(),
  revenuePaisa: z.number().int(),
  /** The same length of time just before `from`. */
  previousRevenuePaisa: z.number().int(),
  previousSalesCount: z.number().int(),
  returnsCount: z.number().int(),
  refundsPaisa: z.number().int(),
  averageBillPaisa: z.number().int(),
  series: z.array(
    z.object({
      label: z.string(),
      date: z.string(),
      revenuePaisa: z.number().int(),
      refundsPaisa: z.number().int(),
      salesCount: z.number().int(),
    }),
  ),
  topProducts: z.array(
    z.object({
      productId: z.string(),
      name: z.string(),
      genericName: z.string().nullable(),
      quantityBase: z.number().int(),
      basePlural: z.string(),
      revenuePaisa: z.number().int(),
      onHandBase: z.number().int(),
    }),
  ),
  recent: z.array(
    z.object({
      saleId: z.string(),
      receiptNo: z.string(),
      cashierName: z.string(),
      totalPaisa: z.number().int(),
      completedAt: z.string(),
      lineCount: z.number().int(),
      returned: z.boolean(),
    }),
  ),
  stock: z.object({
    activeProducts: z.number().int(),
    lowStock: z.number().int(),
    nearExpiryBatches: z.number().int(),
    expiredBatches: z.number().int(),
  }),
  byCashier: z.array(
    z.object({ name: z.string(), salesCount: z.number().int(), revenuePaisa: z.number().int() }),
  ),
});
export type ReportsOverview = z.infer<typeof ReportsOverview>;

/** The pharmacy's own look (Settings › Branding). Nulls mean PharmaPro defaults. */
export const Branding = z.object({
  appName: z.string().nullable(),
  accentHex: z.string().nullable(),
  logo: z.string().nullable(),
  tagline: z.string().nullable(),
});
export type Branding = z.infer<typeof Branding>;
export const SaveBrandingInput = z
  .object({
    appName: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .transform((v) => (v ? v : null)),
    accentHex: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^#[0-9a-f]{6}$/, 'Choose a colour like #4d7c5f')
      .nullable(),
    logo: z
      .string()
      .max(560_000, 'The logo is too large: use an image under 400 KB')
      .regex(
        /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
        'Use a PNG, JPEG or WebP image',
      )
      .nullable(),
    tagline: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .strict();

/** Branded A4 PDF documents. */
const DemandBody = z
  .object({
    supplierId: z.uuid(),
    notes: z.string().trim().max(400),
    format: z.enum(['pdf', '58', '80']),
    lines: z
      .array(
        z.union([
          z
            .object({
              name: z.string().trim().min(1).max(480),
              unit: z.string().trim().max(96),
              quantity: z.number().int().min(1).max(999999),
            })
            .strict(),
          z
            .object({
              productId: z.uuid(),
              unitId: z.uuid(),
              quantity: z.number().int().min(1).max(999999),
            })
            .strict(),
        ]),
      )
      .min(1)
      .max(200),
  })
  .strict();
export const SaveDemandInput = DemandBody.extend({
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});
export const DemandSummary = z.object({
  id: z.uuid(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.number().int(),
  lineCount: z.number().int(),
  firstItem: z.string(),
});
export const SavedDemand = DemandSummary.extend({
  notes: z.string(),
  lines: z
    .array(
      z.object({
        item: z.string().min(1).max(480),
        unit: z.string().max(96),
        quantity: z.number().int().positive().max(999999),
      }),
    )
    .min(1)
    .max(200),
});
export type SavedDemand = z.infer<typeof SavedDemand>;
export const ExportDocumentInput = z
  .object({
    kind: z.enum([
      'sales',
      'stock',
      'suppliers',
      'invoice',
      'reorder',
      'demand',
      'profit',
      'valuation',
      'summary',
      'performance',
      'customers',
      'returns',
      'shifts',
    ]),
    aggregation: z.enum(['daily', 'weekly', 'monthly']).optional(),
    demand: DemandBody.optional(),
    savedDemand: z
      .object({
        id: z.uuid(),
        revision: z.number().int().positive(),
        format: z.enum(['pdf', '58', '80']),
      })
      .strict()
      .optional(),
    ...RangeFields,
    saleId: z.uuid().nullable().default(null),
  })
  .strict()
  .superRefine(checkRange);
export const ExportDocumentResult = z.object({
  printed: z.boolean().optional(),
  path: z.string().nullable(),
});

/** Built-in DRAP price list (read-only reference for data entry). */
export const DrapSearchInput = z.object({ query: z.string().trim().min(2).max(80) }).strict();
export const DrapMedicine = z.object({
  name: z.string(),
  genericName: z.string(),
  registrationNo: z.string(),
  manufacturer: z.string(),
  category: z.string(),
  packSize: z.string(),
  pricePaisa: z.number().int(),
  effectiveFrom: z.string(),
});
export type DrapMedicine = z.infer<typeof DrapMedicine>;
export const DrapSearchResult = z.object({
  available: z.boolean(),
  retrievedAt: z.string().nullable(),
  items: z.array(DrapMedicine),
});

/** Reorder list: what to buy next, from stock levels and the last 30 days of sales. */
export const ReorderSuggestion = z.object({
  productId: z.string(),
  name: z.string(),
  genericName: z.string().nullable(),
  basePlural: z.string(),
  onHandBase: z.number().int(),
  thresholdBase: z.number().int().nullable(),
  soldLast30Base: z.number().int(),
  /** Days the current stock lasts at the last-30-day rate; null when nothing sold. */
  daysOfCover: z.number().nullable(),
  suggestedBase: z.number().int(),
  reason: z.enum(['out_of_stock', 'below_threshold', 'running_low']),
  lastSupplier: z.string().nullable(),
  /** Last purchase cost per base unit (paisa); null when never purchased. */
  lastCostPerBasePaisa: z.number().nullable(),
  estimatedCostPaisa: z.number().int().nullable(),
});
export type ReorderSuggestion = z.infer<typeof ReorderSuggestion>;
export const ReorderList = z.object({
  items: z.array(ReorderSuggestion),
  estimatedTotalPaisa: z.number().int(),
});
export type ReorderList = z.infer<typeof ReorderList>;
