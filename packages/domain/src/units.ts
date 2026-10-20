/**
 * Selling units (Box / Strip / Tablet ...) convert to a product's atomic base unit using
 * integer factors only (PRD §3.2 MVP rule, CAT-04). Quantities are never fractional.
 */
export interface SellingUnit {
  /** Stable code, e.g. "BOX", "STRIP", "TAB". */
  code: string;
  /** Cashier-facing label, e.g. "Strip". */
  label: string;
  /** How many base units one of this unit contains. Base unit itself is 1. */
  baseUnitsPerUnit: number;
}

export class UnitError extends Error {
  override name = 'UnitError';
}

export function assertValidUnits(units: readonly SellingUnit[]): void {
  if (units.length === 0) throw new UnitError('A product needs at least one selling unit');
  const codes = new Set<string>();
  let hasBase = false;
  for (const unit of units) {
    if (!Number.isSafeInteger(unit.baseUnitsPerUnit) || unit.baseUnitsPerUnit < 1) {
      throw new UnitError(`Unit ${unit.code} must convert with a positive integer factor`);
    }
    if (codes.has(unit.code)) throw new UnitError(`Duplicate unit code ${unit.code}`);
    codes.add(unit.code);
    if (unit.baseUnitsPerUnit === 1) hasBase = true;
  }
  if (!hasBase) throw new UnitError('Exactly one unit must be the base unit (factor 1)');
}

export function toBaseUnits(quantity: number, unit: SellingUnit): number {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new UnitError(`Quantity must be a non-negative integer, got ${quantity}`);
  }
  const base = quantity * unit.baseUnitsPerUnit;
  if (!Number.isSafeInteger(base)) throw new UnitError('Quantity is too large');
  return base;
}

/** Splits a base-unit quantity into whole selling units plus a base-unit remainder. */
export function splitBaseUnits(
  baseQuantity: number,
  unit: SellingUnit,
): { units: number; remainder: number } {
  if (!Number.isSafeInteger(baseQuantity) || baseQuantity < 0) {
    throw new UnitError(`Base quantity must be a non-negative integer, got ${baseQuantity}`);
  }
  return {
    units: Math.floor(baseQuantity / unit.baseUnitsPerUnit),
    remainder: baseQuantity % unit.baseUnitsPerUnit,
  };
}

/** e.g. "Strip · 10 tablets" — conversions are shown, not hidden in tooltips (PRD §5.5). */
export function describeUnit(unit: SellingUnit, baseLabelPlural: string): string {
  return unit.baseUnitsPerUnit === 1
    ? unit.label
    : `${unit.label} · ${unit.baseUnitsPerUnit} ${baseLabelPlural}`;
}

/**
 * Human-readable stock, largest units first: 1,234 tablets with Box=100, Strip=10 →
 * "12 Box, 3 Strip, 4 Tablet". Integer arithmetic only.
 */
export function describeBaseQuantity(baseQuantity: number, units: readonly SellingUnit[]): string {
  if (!Number.isSafeInteger(baseQuantity) || baseQuantity < 0) {
    throw new UnitError(`Base quantity must be a non-negative integer, got ${baseQuantity}`);
  }
  const ladder = [...units].sort((a, b) => b.baseUnitsPerUnit - a.baseUnitsPerUnit);
  const parts: string[] = [];
  let rest = baseQuantity;
  for (const unit of ladder) {
    const count = Math.floor(rest / unit.baseUnitsPerUnit);
    if (count > 0) {
      parts.push(`${count} ${unit.label}`);
      rest -= count * unit.baseUnitsPerUnit;
    }
  }
  return parts.length ? parts.join(', ') : '0';
}

/**
 * Proportional price suggestion between units (Q-03): offered as an editable suggestion during
 * setup, never applied automatically. Rounds to whole paisa.
 */
export function suggestProportionalPrice(
  fromPricePaisa: number,
  fromUnit: Pick<SellingUnit, 'baseUnitsPerUnit'>,
  toUnit: Pick<SellingUnit, 'baseUnitsPerUnit'>,
): number {
  return Math.round((fromPricePaisa * toUnit.baseUnitsPerUnit) / fromUnit.baseUnitsPerUnit);
}
