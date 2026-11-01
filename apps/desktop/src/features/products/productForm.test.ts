import { describe, expect, it } from 'vitest';
import { autoPlural, emptyForm, formFromDrap, suggestPrice, toInput } from './productForm';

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

describe('quick start from DRAP and the tablet / strip / box template', () => {
  it('fills a new product from a DRAP entry with box, strip and tablet prices', () => {
    const f = formFromDrap(emptyForm(), {
      name: 'Panadol 500mg Tablet',
      genericName: 'Paracetamol',
      registrationNo: '000123',
      manufacturer: 'GSK Pakistan',
      category: 'Others',
      packSize: "(10x10's pack)",
      pricePaisa: 30_000,
      effectiveFrom: '2026-07-01',
    });
    expect(f).toMatchObject({
      brandName: 'Panadol',
      strength: '500mg',
      dosageForm: 'Tablet',
      genericName: 'Paracetamol',
      manufacturer: 'GSK Pakistan',
      baseUnitPlural: 'tablets',
    });
    expect(f.units.map((u) => [u.label, u.factor, u.price])).toEqual([
      ['Tablet', '1', '3.00'],
      ['Strip', '10', '30.00'],
      ['Box', '100', '300.00'],
    ]);
    expect(f.units.find((u) => u.id === f.defaultUnitId)?.label).toBe('Strip');
    const { errors } = toInput(f);
    expect(errors).toEqual({});
  });

  it('a syrup becomes one bottle at the DRAP price', () => {
    const f = formFromDrap(emptyForm(), {
      name: 'Calpol 120mg/5ml Syrup',
      genericName: 'Paracetamol',
      registrationNo: '1',
      manufacturer: 'GSK',
      category: 'x',
      packSize: '60ml',
      pricePaisa: 9_500,
      effectiveFrom: '2026-07-01',
    });
    expect(f.units.map((u) => [u.label, u.factor, u.price])).toEqual([['Bottle', '1', '95.00']]);
  });
});
