import { describe, expect, it } from 'vitest';
import { assertValidUnits, describeUnit, splitBaseUnits, toBaseUnits, UnitError } from './units';
import type { SellingUnit } from './units';

const tablet: SellingUnit = { code: 'TAB', label: 'Tablet', baseUnitsPerUnit: 1 };
const strip: SellingUnit = { code: 'STRIP', label: 'Strip', baseUnitsPerUnit: 10 };
const box: SellingUnit = { code: 'BOX', label: 'Box', baseUnitsPerUnit: 100 };

describe('selling units', () => {
  it('accepts an integer conversion ladder with one base unit', () => {
    expect(() => assertValidUnits([tablet, strip, box])).not.toThrow();
  });

  it('rejects fractional, zero or missing base factors', () => {
    expect(() => assertValidUnits([{ ...strip, baseUnitsPerUnit: 2.5 }, tablet])).toThrow(
      UnitError,
    );
    expect(() => assertValidUnits([{ ...strip, baseUnitsPerUnit: 0 }, tablet])).toThrow(UnitError);
    expect(() => assertValidUnits([strip, box])).toThrow(/base unit/);
    expect(() => assertValidUnits([tablet, tablet])).toThrow(/Duplicate/);
    expect(() => assertValidUnits([])).toThrow(UnitError);
  });

  it('converts mixed pack sales to exact base units (scenario A-07 arithmetic)', () => {
    const total = toBaseUnits(1, box) + toBaseUnits(2, strip) + toBaseUnits(3, tablet);
    expect(total).toBe(123);
  });

  it('rejects fractional quantities', () => {
    expect(() => toBaseUnits(0.5, strip)).toThrow(UnitError);
    expect(() => toBaseUnits(-1, strip)).toThrow(UnitError);
  });

  it('splits base units back into whole units and remainder', () => {
    expect(splitBaseUnits(123, strip)).toEqual({ units: 12, remainder: 3 });
  });

  it('describes conversion explicitly', () => {
    expect(describeUnit(strip, 'tablets')).toBe('Strip · 10 tablets');
    expect(describeUnit(tablet, 'tablets')).toBe('Tablet');
  });
});

describe('stock description and price suggestions', () => {
  it('breaks base units into the largest whole units', async () => {
    const { describeBaseQuantity } = await import('./units');
    expect(describeBaseQuantity(1234, [tablet, strip, box])).toBe('12 Box, 3 Strip, 4 Tablet');
    expect(describeBaseQuantity(0, [tablet, strip])).toBe('0');
  });

  it('suggests proportional prices rounded to whole paisa', async () => {
    const { suggestProportionalPrice } = await import('./units');
    expect(suggestProportionalPrice(60_000, box, strip)).toBe(6_000);
    expect(suggestProportionalPrice(1_000, { baseUnitsPerUnit: 3 }, { baseUnitsPerUnit: 1 })).toBe(
      333,
    );
  });
});
