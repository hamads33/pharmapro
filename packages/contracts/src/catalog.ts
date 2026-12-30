import { OpeningStockInput } from './inventory';
import { z } from 'zod';
import { Id, IsoDate, OptionalText, PageInput, Paisa, RequiredText, Text } from './common';

// ---------------------------------------------------------------------------------------------
// Product master data (CAT-01, CAT-04, Q-02, Q-03)
// ---------------------------------------------------------------------------------------------

export const UnitInput = z.object({
  /** Client-generated for new units; existing ids keep history and barcodes attached. */
  id: Id,
  label: RequiredText(20, 'Unit name'),
  baseUnitsPerUnit: z
    .number({ message: 'Enter how many base units it contains' })
    .int('Use a whole number')
    .min(1, 'Must be at least 1')
    .max(100_000, 'Too large'),
  /** Independent per-unit price (Q-03). Null only when the unit is not sold. */
  pricePaisa: Paisa.nullable(),
  isSellable: z.boolean(),
});
export type UnitInput = z.input<typeof UnitInput>;

export const BarcodeCode = z
  .string()
  .trim()
  .min(4, 'Barcode is too short')
  .max(64, 'Barcode is too long')
  .regex(/^[\x21-\x7e]+$/, 'Barcode cannot contain spaces or special characters');

export const BarcodeInput = z.object({ code: BarcodeCode, unitId: Id });
export type BarcodeInput = z.input<typeof BarcodeInput>;

const RetailType = z.object({
  key: z
    .string()
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  label: RequiredText(80, 'Product type'),
  brand: z.string().trim().max(100).optional(),
});
const Presentation = {
  retailType: RetailType.optional(),
  photo: z.string().optional(),
  retailUnit: z.string().optional(),
};
export const ProductInput = z
  .object({
    id: Id,
    retailType: RetailType.optional(),
    photoPixels: z.string().length(87384).nullable().optional(),
    opening: OpeningStockInput.pick({
      unitId: true,
      quantity: true,
      batchNo: true,
      expiryDate: true,
    })
      .extend({ unitCostPaisa: Paisa })
      .optional(),
    rack: z.string().trim().max(40).optional(),
    brandName: RequiredText(120, 'Medicine name'),
    strength: Text(40),
    dosageForm: Text(40),
    genericName: OptionalText(200),
    manufacturer: OptionalText(120),
    sku: OptionalText(40),
    baseUnitPlural: RequiredText(20, 'Base unit plural'),
    units: z.array(UnitInput).min(1, 'Add at least one unit').max(8, 'At most 8 units'),
    defaultUnitId: Id,
    barcodes: z.array(BarcodeInput).max(20, 'At most 20 barcodes'),
    lowStockThresholdBase: z.number().int().min(0).max(10_000_000).nullable(),
    isActive: z.boolean(),
  })
  .superRefine((p, ctx) => {
    const bases = p.units.filter((u) => u.baseUnitsPerUnit === 1);
    if (bases.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['units'],
        message: 'Exactly one unit must be the base unit (contains 1)',
      });
    }
    const labels = new Map<string, number>();
    p.units.forEach((u, i) => {
      const key = u.label.trim().toLowerCase();
      if (labels.has(key))
        ctx.addIssue({
          code: 'custom',
          path: ['units', i, 'label'],
          message: 'Unit names must be different',
        });
      labels.set(key, i);
      if (u.isSellable && u.pricePaisa === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['units', i, 'pricePaisa'],
          message: 'Enter a price, or mark the unit as not sold',
        });
      }
    });
    const ids = new Set(p.units.map((u) => u.id));
    if (ids.size !== p.units.length)
      ctx.addIssue({ code: 'custom', path: ['units'], message: 'Duplicate unit id' });
    const def = p.units.find((u) => u.id === p.defaultUnitId);
    if (!def)
      ctx.addIssue({
        code: 'custom',
        path: ['defaultUnitId'],
        message: 'Choose the default selling unit',
      });
    else if (!def.isSellable)
      ctx.addIssue({
        code: 'custom',
        path: ['defaultUnitId'],
        message: 'The default unit must be sold',
      });
    const codes = new Set<string>();
    p.barcodes.forEach((b, i) => {
      if (codes.has(b.code.trim()))
        ctx.addIssue({
          code: 'custom',
          path: ['barcodes', i, 'code'],
          message: 'Barcode listed twice',
        });
      codes.add(b.code.trim());
      if (!ids.has(b.unitId))
        ctx.addIssue({
          code: 'custom',
          path: ['barcodes', i, 'unitId'],
          message: 'Choose a unit for this barcode',
        });
    });
  });
export type ProductInput = z.input<typeof ProductInput>;

export const UnitDetail = z.object({
  id: Id,
  label: z.string(),
  baseUnitsPerUnit: z.number().int(),
  pricePaisa: z.number().int().nullable(),
  isSellable: z.boolean(),
  /** Pack size is locked once stock was recorded in this unit. */
  inUse: z.boolean(),
});
export type UnitDetail = z.infer<typeof UnitDetail>;

export const ProductDetail = z.object({
  ...Presentation,
  onHandBase: z.number().optional(),
  rack: z.string().optional(),
  id: Id,
  brandName: z.string(),
  strength: z.string(),
  dosageForm: z.string(),
  genericName: z.string().nullable(),
  manufacturer: z.string().nullable(),
  sku: z.string().nullable(),
  baseUnitPlural: z.string(),
  units: z.array(UnitDetail),
  defaultUnitId: Id,
  barcodes: z.array(z.object({ code: z.string(), unitId: Id })),
  lowStockThresholdBase: z.number().int().nullable(),
  isActive: z.boolean(),
  hasStockHistory: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProductDetail = z.infer<typeof ProductDetail>;

export const ProductListInput = z.object({
  query: Text(100).default(''),
  status: z.enum(['active', 'inactive', 'missing_barcode', 'all']).default('active'),
  ...PageInput,
});
export type ProductListInput = z.input<typeof ProductListInput>;

export const ProductListItem = z.object({
  rack: z.string().optional(),
  id: Id,
  brandName: z.string(),
  strength: z.string(),
  dosageForm: z.string(),
  genericName: z.string().nullable(),
  manufacturer: z.string().nullable(),
  isActive: z.boolean(),
  baseUnitPlural: z.string(),
  units: z.array(
    z.object({
      label: z.string(),
      baseUnitsPerUnit: z.number().int(),
      pricePaisa: z.number().int().nullable(),
      isSellable: z.boolean(),
    }),
  ),
  defaultUnitLabel: z.string(),
  barcodeCount: z.number().int(),
  onHandBase: z.number().int(),
  eligibleBase: z.number().int(),
});
export type ProductListItem = z.infer<typeof ProductListItem>;

export const ProductList = z.object({ items: z.array(ProductListItem), total: z.number().int() });
export type ProductList = z.infer<typeof ProductList>;

export const CheckBarcodeInput = z.object({ code: BarcodeCode, productId: Id.nullable() });
export const BarcodeAvailability = z.object({
  available: z.boolean(),
  /** Product that already uses the barcode, when not available. */
  usedBy: z.string().nullable(),
});
export type BarcodeAvailability = z.infer<typeof BarcodeAvailability>;

// ---------------------------------------------------------------------------------------------
// Checkout lookup (read-only in M1)
// ---------------------------------------------------------------------------------------------

export const Availability = z.enum([
  'in_stock',
  'low_stock',
  'near_expiry',
  'out_of_stock',
  'expired_only',
]);
export type Availability = z.infer<typeof Availability>;

export const CheckoutUnit = z.object({
  id: Id,
  label: z.string(),
  baseUnitsPerUnit: z.number().int(),
  pricePaisa: z.number().int(),
});
export type CheckoutUnit = z.infer<typeof CheckoutUnit>;

export const CheckoutProduct = z.object({
  ...Presentation,
  rack: z.string().optional(),
  id: Id,
  brandName: z.string(),
  strength: z.string(),
  dosageForm: z.string(),
  genericName: z.string().nullable(),
  baseUnitPlural: z.string(),
  /** Only units that are sold and priced. */
  units: z.array(CheckoutUnit).min(1),
  defaultUnitId: Id,
  eligibleBaseQuantity: z.number().int(),
  expiredBaseQuantity: z.number().int(),
  nearestEligibleExpiry: IsoDate.nullable(),
  availability: Availability,
});
export type CheckoutProduct = z.infer<typeof CheckoutProduct>;

/** Checkout workspace when the search is empty (read-only). */
export const QuickPicks = z.object({
  /** 'sales': best sellers of the last 30 days; 'alphabetical': no sales history yet (or mixed). */
  source: z.enum(['sales', 'alphabetical', 'pinned']),
  /** Live count of active products (the empty state shows only when this is 0). */
  activeProducts: z.number().int(),
  picks: z.array(CheckoutProduct),
  recentSales: z.array(
    z.object({
      saleId: z.string(),
      receiptNo: z.string(),
      completedAt: z.string(),
      totalPaisa: z.number().int(),
      lineCount: z.number().int(),
    }),
  ),
  lowStock: z.array(
    z.object({
      productId: z.string(),
      name: z.string(),
      onHandBase: z.number().int(),
      basePlural: z.string(),
    }),
  ),
});
export type QuickPicks = z.infer<typeof QuickPicks>;

// ---------------------------------------------------------------------------------------------
// Scanned packs (2D GS1 DataMatrix)
// ---------------------------------------------------------------------------------------------

/** One physical serialized pack, as read from its 2D code. */
export const ScannedPack = z.object({
  gtin: z.string().regex(/^\d{14}$/, 'Invalid GTIN'),
  serial: z.string().min(1).max(20),
  batchNo: z.string().max(20).nullable(),
  expiryDate: IsoDate.nullable(),
  /** Exactly what the scanner sent (kept for audit). */
  raw: z.string().max(200),
});
export type ScannedPack = z.infer<typeof ScannedPack>;

/** A batch named by a 2D scan; the line is sold from this batch only (no FEFO choice). */
export const PinnedBatch = z.object({
  id: Id,
  batchNo: z.string(),
  expiryDate: IsoDate,
  availableBase: z.number().int(),
});
export type PinnedBatch = z.infer<typeof PinnedBatch>;

export const CheckoutLookupInput = z.object({ query: z.string().max(128) });

export const CheckoutLookupResult = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idle'), catalogSize: z.number().int() }),
  z.object({ kind: z.literal('results'), items: z.array(CheckoutProduct), truncated: z.boolean() }),
  z.object({ kind: z.literal('no_results'), query: z.string() }),
  z.object({
    kind: z.literal('barcode_match'),
    product: CheckoutProduct,
    unitId: Id,
    code: z.string(),
  }),
  z.object({ kind: z.literal('barcode_unknown'), code: z.string() }),
  z.object({
    kind: z.literal('barcode_unavailable'),
    code: z.string(),
    productName: z.string(),
    reason: z.enum(['product_inactive', 'unit_not_sold']),
  }),
  /** A 2D GS1 code matched a product; with a batch it is pinned (sold from that batch only). */
  z.object({
    kind: z.literal('gs1_match'),
    product: CheckoutProduct,
    unitId: Id,
    code: z.string(),
    batch: PinnedBatch.nullable(),
    /** Present when the pack carries a serial number (AI 21). */
    pack: ScannedPack.nullable(),
    expiryDate: IsoDate.nullable(),
  }),
  /** A 2D/GS1 scan that cannot be sold as read. Never guessed or partially applied. */
  z.object({
    kind: z.literal('scan_problem'),
    code: z.string(),
    productName: z.string().nullable(),
    reason: z.enum([
      'unreadable',
      'gtin_unknown',
      'product_inactive',
      'unit_not_sold',
      'batch_unknown',
      'expiry_mismatch',
      'expired',
      'serial_sold',
    ]),
    message: z.string(),
  }),
]);
export type CheckoutLookupResult = z.infer<typeof CheckoutLookupResult>;

// ---------------------------------------------------------------------------------------------
// Suppliers (PUR-01)
// ---------------------------------------------------------------------------------------------

export const SupplierInput = z.object({
  id: Id,
  name: RequiredText(120, 'Supplier name'),
  contactPerson: OptionalText(80),
  phone: OptionalText(40).refine(
    (v) => v === null || /^[0-9+()\-\s]{5,40}$/.test(v),
    'Use digits, spaces, + or -',
  ),
  address: OptionalText(200),
  notes: OptionalText(500),
  isActive: z.boolean(),
});
export type SupplierInput = z.input<typeof SupplierInput>;

export const Supplier = z.object({
  id: Id,
  name: z.string(),
  contactPerson: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  purchaseCount: z.number().int(),
  lastInvoiceDate: z.string().nullable(),
});
export type Supplier = z.infer<typeof Supplier>;

export const SupplierListInput = z.object({
  query: Text(100).default(''),
  includeInactive: z.boolean().default(false),
});
export const SupplierList = z.object({ items: z.array(Supplier) });
