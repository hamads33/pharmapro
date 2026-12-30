import type { DrapMedicine, ProductDetail, ProductInput } from '@pharmapro/contracts';
import {
  formatPaisa,
  packUnits,
  paisa,
  parseMedicineName,
  parsePackSize,
  parseRupees,
  suggestProportionalPrice,
} from '@pharmapro/domain';
import type { TemplateUnit } from '@pharmapro/domain';
import { newId } from '../../lib/ids';

/** Editable form state. Numbers stay as text until save so partial input never jumps. */
export interface UnitRow {
  id: string;
  label: string;
  factor: string;
  price: string;
  sellable: boolean;
  inUse: boolean;
}

export interface BarcodeRow {
  key: string;
  code: string;
  unitId: string;
}

export interface ProductForm {
  id: string;
  isNew: boolean;
  brandName: string;
  strength: string;
  dosageForm: string;
  genericName: string;
  manufacturer: string;
  sku: string;
  baseUnitPlural: string;
  pluralEdited: boolean;
  units: UnitRow[];
  defaultUnitId: string;
  barcodes: BarcodeRow[];
  lowStockQty: string;
  lowStockUnitId: string;
  isActive: boolean;
}

export const DOSAGE_FORMS = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Suspension',
  'Drops',
  'Injection',
  'Infusion',
  'Cream',
  'Ointment',
  'Gel',
  'Lotion',
  'Inhaler',
  'Sachet',
  'Powder',
  'Suppository',
  'Spray',
] as const;

const priceText = (p: number | null) =>
  p === null ? '' : formatPaisa(paisa(p), { symbol: null }).replace(/,/g, '');

export function emptyForm(): ProductForm {
  return {
    id: newId(),
    isNew: true,
    brandName: '',
    strength: '',
    dosageForm: '',
    genericName: '',
    manufacturer: '',
    sku: '',
    baseUnitPlural: '',
    pluralEdited: false,
    units: [],
    defaultUnitId: '',
    barcodes: [],
    lowStockQty: '',
    lowStockUnitId: '',
    isActive: true,
  };
}

export function formFromDetail(p: ProductDetail): ProductForm {
  // Base unit first, then packs from small to large: the natural reading order for entry.
  const units = [...p.units].sort((a, b) => a.baseUnitsPerUnit - b.baseUnitsPerUnit);
  const base = units.find((u) => u.baseUnitsPerUnit === 1) ?? units[0]!;
  return {
    id: p.id,
    isNew: false,
    brandName: p.brandName,
    strength: p.strength,
    dosageForm: p.dosageForm,
    genericName: p.genericName ?? '',
    manufacturer: p.manufacturer ?? '',
    sku: p.sku ?? '',
    baseUnitPlural: p.baseUnitPlural,
    pluralEdited: true,
    units: units.map((u) => ({
      id: u.id,
      label: u.label,
      factor: String(u.baseUnitsPerUnit),
      price: priceText(u.pricePaisa),
      sellable: u.isSellable,
      inUse: u.inUse,
    })),
    defaultUnitId: p.defaultUnitId,
    barcodes: p.barcodes.map((b) => ({ key: b.code, code: b.code, unitId: b.unitId })),
    lowStockQty: p.lowStockThresholdBase === null ? '' : String(p.lowStockThresholdBase),
    lowStockUnitId: base.id,
    isActive: p.isActive,
  };
}

export function autoPlural(label: string): string {
  const l = label.trim().toLowerCase();
  if (!l) return '';
  if (/(s|x|ch|sh)$/.test(l)) return `${l}es`;
  if (/[^aeiou]y$/.test(l)) return `${l.slice(0, -1)}ies`;
  if (l === 'ml' || l === 'g' || l === 'mg') return l;
  return `${l}s`;
}

/** Converts form state to the IPC input, collecting client-side errors on the same paths. */
export function toInput(f: ProductForm): { input: ProductInput; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const units = f.units.map((u, i) => {
    const factor = u.factor.trim() === '' ? NaN : Number(u.factor);
    if (!Number.isInteger(factor) || factor < 1)
      errors[`units.${i}.baseUnitsPerUnit`] = 'Enter a whole number';
    const parsed = u.price.trim() === '' ? null : parseRupees(u.price);
    if (u.price.trim() !== '' && (parsed === null || parsed < 0))
      errors[`units.${i}.pricePaisa`] = 'Enter a price like 45 or 45.50';
    return {
      id: u.id,
      label: u.label,
      baseUnitsPerUnit: Number.isInteger(factor) ? factor : 0,
      pricePaisa: parsed,
      isSellable: u.sellable,
    };
  });
  let lowStockThresholdBase: number | null = null;
  if (f.lowStockQty.trim() !== '') {
    const unit = units.find((u) => u.id === f.lowStockUnitId);
    lowStockThresholdBase = Number(f.lowStockQty) * (unit?.baseUnitsPerUnit || 1);
  }
  return {
    errors,
    input: {
      id: f.id,
      brandName: f.brandName,
      strength: f.strength,
      dosageForm: f.dosageForm,
      genericName: f.genericName,
      manufacturer: f.manufacturer,
      sku: f.sku,
      baseUnitPlural: f.baseUnitPlural,
      units,
      defaultUnitId: f.defaultUnitId,
      barcodes: f.barcodes.map((b) => ({ code: b.code, unitId: b.unitId })),
      lowStockThresholdBase,
      isActive: f.isActive,
    },
  };
}

/**
 * Editable price suggestion (Q-03): proportional to the nearest unit that already has a valid
 * price. Never applied unless the user clicks it.
 */
export function suggestPrice(f: ProductForm, unitId: string): number | null {
  const target = f.units.find((u) => u.id === unitId);
  const targetFactor = Number(target?.factor);
  if (!target || !Number.isInteger(targetFactor) || targetFactor < 1) return null;
  const sources = f.units
    .filter((u) => u.id !== unitId)
    .map((u) => ({ factor: Number(u.factor), price: parseRupees(u.price) }))
    .filter(
      (u): u is { factor: number; price: NonNullable<typeof u.price> } =>
        Number.isInteger(u.factor) && u.factor >= 1 && u.price !== null && u.price > 0,
    )
    .sort((a, b) => Math.abs(a.factor - targetFactor) - Math.abs(b.factor - targetFactor));
  const source = sources[0];
  if (!source) return null;
  return suggestProportionalPrice(
    source.price,
    { baseUnitsPerUnit: source.factor },
    { baseUnitsPerUnit: targetFactor },
  );
}

/** Replaces the units of a NEW product with a template (tablet / strip / box, or one pack). */
export function withUnits(f: ProductForm, units: TemplateUnit[], basePlural: string): ProductForm {
  const rows: UnitRow[] = units.map((u) => ({
    id: newId(),
    label: u.label,
    factor: String(u.baseUnitsPerUnit),
    price: priceText(u.pricePaisa),
    sellable: true,
    inUse: false,
  }));
  // The everyday selling unit: the strip if there is one, else the largest pack, else the base.
  const def = rows.find((r) => r.label === 'Strip') ?? rows[rows.length - 1]!;
  return {
    ...f,
    units: rows,
    defaultUnitId: def.id,
    lowStockUnitId: rows[0]!.id,
    baseUnitPlural: basePlural,
    pluralEdited: true,
    barcodes: [],
  };
}

/** A product form filled from a DRAP price-list entry (still to be checked and saved). */
export function formFromDrap(f: ProductForm, m: DrapMedicine): ProductForm {
  const name = parseMedicineName(m.name);
  const pack = parsePackSize(m.packSize);
  const countable = /^(Tablet|Capsule)$/.test(name.dosageForm);
  const units: TemplateUnit[] = pack.perStrip
    ? packUnits({
        baseUnit: name.baseUnit,
        perStrip: pack.perStrip,
        stripsPerBox: pack.stripsPerBox,
        pricePaisa: m.pricePaisa,
        priceOf: 'box',
      })
    : countable && pack.perPack > 1
      ? [
          {
            label: name.baseUnit,
            baseUnitsPerUnit: 1,
            pricePaisa: Math.round(m.pricePaisa / pack.perPack),
          },
          { label: 'Pack', baseUnitsPerUnit: pack.perPack, pricePaisa: m.pricePaisa },
        ]
      : [{ label: name.baseUnit, baseUnitsPerUnit: 1, pricePaisa: m.pricePaisa }];
  return withUnits(
    {
      ...f,
      brandName: name.brandName,
      strength: name.strength,
      dosageForm: name.dosageForm || f.dosageForm,
      genericName: m.genericName && m.genericName !== m.name ? m.genericName : f.genericName,
      manufacturer: m.manufacturer || f.manufacturer,
    },
    units,
    name.basePlural,
  );
}

/** Reference pack fields used to fill the form (from the built-in catalogue). */
export interface ReferencePackFacts {
  unitKind: string | null;
  innerPackaging: string | null;
  unitsPerInner: string | null;
  totalUnits: string | null;
  hierarchyConfirmed: string | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
const posInt = (v: string | null) => (v && /^\d+$/.test(v) && Number(v) >= 1 ? Number(v) : null);

/**
 * Units from a reference pack, using ONLY documented facts:
 * - the base unit is the documented unit kind (e.g. tablet); unknown → "Unit";
 * - an inner unit (e.g. blister) only when the pack hierarchy is CONFIRMED with a count;
 * - a "Pack" unit only when the pack's total unit count is documented.
 * No strip is ever inferred from a total ("200 tablets" is not 10 strips of 20) and no price is
 * filled in: the pharmacy enters its own selling prices.
 */
export function referenceUnits(p: ReferencePackFacts): {
  units: TemplateUnit[];
  basePlural: string;
} {
  const base = p.unitKind ? cap(p.unitKind) : 'Unit';
  const units: TemplateUnit[] = [{ label: base, baseUnitsPerUnit: 1, pricePaisa: null }];
  const total = posInt(p.totalUnits);
  const inner = posInt(p.unitsPerInner);
  if (p.hierarchyConfirmed === 'true' && p.innerPackaging && inner && inner > 1 && inner !== total)
    units.push({ label: cap(p.innerPackaging), baseUnitsPerUnit: inner, pricePaisa: null });
  if (total && total > 1) units.push({ label: 'Pack', baseUnitsPerUnit: total, pricePaisa: null });
  return { units, basePlural: autoPlural(base) };
}

/** A product form filled from one exact reference pack (still to be checked, priced and saved). */
export function formFromReference(
  f: ProductForm,
  m: {
    brandName: string | null;
    productName: string | null;
    strength: string | null;
    dosageForm: string | null;
    genericName: string | null;
    manufacturer: string | null;
  },
  pack: ReferencePackFacts,
  eligiblePricePaisa: number | null = null,
): ProductForm {
  // A price without a documented unit count covers the entire listing. Never interpret
  // a bottle's volume as a unit count or offer the pack price for a single tablet.
  const { units, basePlural } =
    !pack.totalUnits && eligiblePricePaisa !== null
      ? {
          units: [{ label: 'Listed pack', baseUnitsPerUnit: 1, pricePaisa: null }],
          basePlural: 'listed packs',
        }
      : referenceUnits(pack);
  const form = m.dosageForm
    ? (DOSAGE_FORMS.find((d) => d.toLowerCase() === m.dosageForm!.toLowerCase()) ??
      cap(m.dosageForm))
    : '';
  return withUnits(
    {
      ...f,
      // Unknown facts stay empty (the form's text fields need strings); never pack text as strength.
      brandName: m.brandName ?? m.productName ?? '',
      strength: m.strength ?? '',
      dosageForm: form,
      genericName: m.genericName ?? '',
      manufacturer: m.manufacturer ?? '',
    },
    units,
    basePlural,
  );
}

export function startPack(f: ProductForm, labels: string[]): ProductForm {
  const units = labels.map((label, i) => ({
    id: newId(),
    label,
    factor: i ? '' : '1',
    price: '',
    sellable: true,
    inUse: false,
  }));
  const base = units[0];
  return {
    ...f,
    units,
    baseUnitPlural: autoPlural(base?.label ?? ''),
    pluralEdited: false,
    barcodes: [],
    defaultUnitId: base?.id ?? '',
    lowStockUnitId: base?.id ?? '',
  };
}

export function suggestedContainer(form: string) {
  if (['Syrup', 'Suspension', 'Drops', 'Lotion'].includes(form)) return 'Bottle';
  if (['Cream', 'Ointment', 'Gel'].includes(form)) return 'Tube';
  if (form === 'Injection' || !form) return '';
  return ['Tablet', 'Capsule', 'Sachet', 'Inhaler', 'Suppository'].includes(form) ? form : 'Unit';
}
