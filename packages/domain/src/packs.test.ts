import { describe, expect, it } from 'vitest';
import { packUnits, parseMedicineName, parsePackSize } from './packs';

describe('DRAP names and packs', () => {
  it('splits brand, strength and form', () => {
    expect(parseMedicineName('Panadol 500mg Tablet')).toMatchObject({
      brandName: 'Panadol',
      strength: '500mg',
      dosageForm: 'Tablet',
      basePlural: 'tablets',
    });
    expect(parseMedicineName('Augmentin 625 mg Tablets')).toMatchObject({
      brandName: 'Augmentin',
      strength: '625 mg',
      dosageForm: 'Tablet',
    });
    expect(parseMedicineName('Calpol 120mg/5ml Syrup')).toMatchObject({
      brandName: 'Calpol',
      strength: '120mg/5ml',
      dosageForm: 'Syrup',
      baseUnit: 'Bottle',
    });
    expect(parseMedicineName('Equirab 1000 IU/5 ml')).toMatchObject({
      brandName: 'Equirab',
      strength: '1000 IU/5 ml',
      dosageForm: '',
    });
    expect(parseMedicineName('Snake Venom AntiSerum')).toMatchObject({
      brandName: 'Snake Venom AntiSerum',
      strength: '',
    });
  });

  it('reads DRAP pack sizes', () => {
    expect(parsePackSize("(10x10's pack)")).toEqual({
      perStrip: 10,
      stripsPerBox: 10,
      perPack: 100,
    });
    expect(parsePackSize("(2x14's pack)")).toEqual({ perStrip: 14, stripsPerBox: 2, perPack: 28 });
    expect(parsePackSize("(20's pack)")).toEqual({
      perStrip: null,
      stripsPerBox: null,
      perPack: 20,
    });
    expect(parsePackSize("(1's pack)")).toEqual({ perStrip: null, stripsPerBox: null, perPack: 1 });
    expect(parsePackSize('10 x 10’s')).toEqual({ perStrip: 10, stripsPerBox: 10, perPack: 100 });
    expect(parsePackSize('3x10')).toEqual({ perStrip: 10, stripsPerBox: 3, perPack: 30 });
    expect(parsePackSize("30'S")).toMatchObject({ perPack: 30, perStrip: null });
    expect(parsePackSize('20s')).toMatchObject({ perPack: 20 });
    expect(parsePackSize('14,s')).toMatchObject({ perPack: 14 });
    expect(parsePackSize('100')).toMatchObject({ perPack: 100 });
    expect(parsePackSize('120ml')).toMatchObject({ perPack: 1, perStrip: null });
    expect(parsePackSize("60 ml x 1's")).toMatchObject({ perPack: 1 });
    expect(parsePackSize('5 x 2ml')).toMatchObject({ perPack: 5, perStrip: null });
    expect(parsePackSize('Vial')).toMatchObject({ perPack: 1 });
  });

  it('builds tablet / strip / box units with proportional prices', () => {
    expect(
      packUnits({
        baseUnit: 'Tablet',
        perStrip: 10,
        stripsPerBox: 10,
        pricePaisa: 30_000,
        priceOf: 'box',
      }),
    ).toEqual([
      { label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 300 },
      { label: 'Strip', baseUnitsPerUnit: 10, pricePaisa: 3_000 },
      { label: 'Box', baseUnitsPerUnit: 100, pricePaisa: 30_000 },
    ]);
    // Priced per strip: the strip keeps its exact price.
    expect(
      packUnits({
        baseUnit: 'Capsule',
        perStrip: 7,
        stripsPerBox: 2,
        pricePaisa: 1_000,
        priceOf: 'strip',
      })[1],
    ).toEqual({
      label: 'Strip',
      baseUnitsPerUnit: 7,
      pricePaisa: 1_000,
    });
    expect(
      packUnits({
        baseUnit: 'Bottle',
        perStrip: null,
        stripsPerBox: null,
        pricePaisa: 9_500,
        priceOf: 'base',
      }),
    ).toEqual([{ label: 'Bottle', baseUnitsPerUnit: 1, pricePaisa: 9_500 }]);
  });
});
