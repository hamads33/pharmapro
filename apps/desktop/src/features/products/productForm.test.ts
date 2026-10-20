import { describe, expect, it } from 'vitest';
import { autoPlural, emptyForm, suggestPrice, toInput } from './productForm';

describe('product form', () => {
  it('derives plural base-unit names', () => {
    expect(autoPlural('Tablet')).toBe('tablets');
    expect(autoPlural('Sachet')).toBe('sachets');
    expect(autoPlural('Box')).toBe('boxes');
    expect(autoPlural('ml')).toBe('ml');
  });

  it('suggests proportional prices from the nearest priced unit, only on request', () => {
    const f = emptyForm();
    f.units[0]!.price = '3.50';
    f.units[1]!.factor = '10';
    expect(suggestPrice(f, f.units[1]!.id)).toBe(3_500);
    expect(f.units[1]!.price).toBe(''); // nothing applied automatically
  });

  it('flags unparseable numbers on the same paths the server uses', () => {
    const f = emptyForm();
    f.units[1]!.factor = '';
    f.units[0]!.price = '12.345';
    const { errors } = toInput(f);
    expect(errors).toEqual({
      'units.1.baseUnitsPerUnit': 'Enter a whole number',
      'units.0.pricePaisa': 'Enter a price like 45 or 45.50',
    });
  });

  it('converts the low-stock threshold to base units', () => {
    const f = emptyForm();
    f.units[1]!.factor = '10';
    f.lowStockQty = '3';
    f.lowStockUnitId = f.units[1]!.id;
    expect(toInput(f).input.lowStockThresholdBase).toBe(30);
  });
});
