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
  const base = newId();
  const strip = newId();
  return {
    id: newId(),
    isNew: true,
    brandName: '',
    strength: '',
    dosageForm: 'Tablet',
    genericName: '',
    manufacturer: '',
    sku: '',
    baseUnitPlural: 'tablets',
    pluralEdited: false,
    units: [
      { id: base, label: 'Tablet', factor: '1', price: '', sellable: true, inUse: false },
      { id: strip, label: 'Strip', factor: '', price: '', sellable: true, inUse: false },
    ],
    defaultUnitId: strip,
    barcodes: [],
    lowStockQty: '',
    lowStockUnitId: base,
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
