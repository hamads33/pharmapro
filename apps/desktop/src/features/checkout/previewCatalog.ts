import { paisa } from '@pharmapro/domain';
import type { Paisa, SellingUnit } from '@pharmapro/domain';

/**
 * PREVIEW DATA — NOT SAVED, NOT REAL.
 * Fictional brand names (with real generic ingredients) used only to exercise the checkout
 * layout in M0. Prices, stock and expiry are invented and must never be read as pricing
 * guidance. Barcodes use the GS1 "restricted circulation" 2xx prefix, so they cannot collide
 * with real retail products. Nothing here is written to SQLite.
 */
export type Availability =
  'in_stock' | 'low_stock' | 'near_expiry' | 'out_of_stock' | 'expired_only';

export interface PreviewUnit extends SellingUnit {
  pricePaisa: Paisa;
}

export interface PreviewMedicine {
  id: string;
  brand: string;
  strength: string;
  dosageForm: string;
  generic: string | null;
  manufacturer: string;
  /** Base unit label (plural), e.g. "tablets". */
  baseUnitPlural: string;
  units: PreviewUnit[];
  /** Unit used when the row is added without choosing one. */
  defaultUnitCode: string;
  barcodes: Array<{ code: string; unitCode: string }>;
  availability: Availability;
  /** Eligible (non-expired) quantity in base units — preview only. */
  eligibleBaseQuantity: number;
  /** Earliest eligible expiry (FEFO), ISO month. */
  nearestExpiry: string | null;
}

const tabletLadder = (
  perStrip: number,
  stripsPerBox: number,
  stripPrice: number,
  tabletsSold = true,
  baseLabel = 'Tablet',
) => {
  const units: PreviewUnit[] = [
    {
      code: 'BOX',
      label: 'Box',
      baseUnitsPerUnit: perStrip * stripsPerBox,
      pricePaisa: paisa(stripPrice * stripsPerBox),
    },
    { code: 'STRIP', label: 'Strip', baseUnitsPerUnit: perStrip, pricePaisa: paisa(stripPrice) },
  ];
  if (tabletsSold && stripPrice % perStrip === 0) {
    units.push({
      code: baseLabel === 'Tablet' ? 'TAB' : 'CAP',
      label: baseLabel,
      baseUnitsPerUnit: 1,
      pricePaisa: paisa(stripPrice / perStrip),
    });
  }
  return units;
};

const single = (code: string, label: string, price: number): PreviewUnit[] => [
  { code, label, baseUnitsPerUnit: 1, pricePaisa: paisa(price) },
];

export const PREVIEW_CATALOG: PreviewMedicine[] = [
  {
    id: 'pv-paramol-500',
    brand: 'Paramol',
    strength: '500 mg',
    dosageForm: 'Tablet',
    generic: 'Paracetamol',
    manufacturer: 'Sample Pharma',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 20, 3000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000014', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 1240,
    nearestExpiry: '2027-08',
  },
  {
    id: 'pv-paramol-extra',
    brand: 'Paramol Extra',
    strength: '500 mg / 65 mg',
    dosageForm: 'Tablet',
    generic: 'Paracetamol + Caffeine',
    manufacturer: 'Sample Pharma',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 10, 4500),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000021', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 300,
    nearestExpiry: '2027-03',
  },
  {
    id: 'pv-paediatric-syrup',
    brand: 'Paramol Kids',
    strength: '120 mg/5 ml',
    dosageForm: 'Syrup 60 ml',
    generic: 'Paracetamol',
    manufacturer: 'Sample Pharma',
    baseUnitPlural: 'bottles',
    units: single('BTL', 'Bottle', 9500),
    defaultUnitCode: 'BTL',
    barcodes: [{ code: '2900000000038', unitCode: 'BTL' }],
    availability: 'low_stock',
    eligibleBaseQuantity: 3,
    nearestExpiry: '2027-01',
  },
  {
    id: 'pv-amoxiclav-625',
    brand: 'Amoxiclav',
    strength: '625 mg',
    dosageForm: 'Tablet',
    generic: 'Amoxicillin + Clavulanic acid',
    manufacturer: 'Demo Labs',
    baseUnitPlural: 'tablets',
    units: tabletLadder(6, 1, 39600, false),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000045', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 72,
    nearestExpiry: '2027-05',
  },
  {
    id: 'pv-ibufen-400',
    brand: 'Ibufen',
    strength: '400 mg',
    dosageForm: 'Tablet',
    generic: 'Ibuprofen',
    manufacturer: 'Demo Labs',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 20, 6000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000052', unitCode: 'BOX' }],
    availability: 'near_expiry',
    eligibleBaseQuantity: 180,
    nearestExpiry: '2026-12',
  },
  {
    id: 'pv-metrozol-400',
    brand: 'Metrozol',
    strength: '400 mg',
    dosageForm: 'Tablet',
    generic: 'Metronidazole',
    manufacturer: 'Example Healthcare',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 10, 5500),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000069', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 400,
    nearestExpiry: '2027-10',
  },
  {
    id: 'pv-omepra-20',
    brand: 'Omepra',
    strength: '20 mg',
    dosageForm: 'Capsule',
    generic: 'Omeprazole',
    manufacturer: 'Example Healthcare',
    baseUnitPlural: 'capsules',
    units: tabletLadder(14, 1, 25200, true, 'Capsule'),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000076', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 210,
    nearestExpiry: '2027-06',
  },
  {
    id: 'pv-cetrizin-10',
    brand: 'Cetrizin',
    strength: '10 mg',
    dosageForm: 'Tablet',
    generic: 'Cetirizine',
    manufacturer: 'Demo Labs',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 2, 7000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000083', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 160,
    nearestExpiry: '2028-02',
  },
  {
    id: 'pv-glucomet-500',
    brand: 'Glucomet',
    strength: '500 mg',
    dosageForm: 'Tablet',
    generic: 'Metformin',
    manufacturer: 'Sample Pharma',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 5, 4000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000090', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 500,
    nearestExpiry: '2027-11',
  },
  {
    id: 'pv-amlodin-5',
    brand: 'Amlodin',
    strength: '5 mg',
    dosageForm: 'Tablet',
    generic: 'Amlodipine',
    manufacturer: 'Example Healthcare',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 3, 12000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000106', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 90,
    nearestExpiry: '2027-04',
  },
  {
    id: 'pv-calcivit-forte',
    brand: 'Calcivit-D Forte Effervescent Chewable',
    strength: '600 mg + 400 IU',
    dosageForm: 'Effervescent tablet',
    generic: 'Calcium carbonate + Cholecalciferol (Vitamin D3)',
    manufacturer: 'Example Healthcare Nutrition Division',
    baseUnitPlural: 'tablets',
    units: [{ code: 'TUBE', label: 'Tube', baseUnitsPerUnit: 1, pricePaisa: paisa(68500) }],
    defaultUnitCode: 'TUBE',
    barcodes: [{ code: '2900000000113', unitCode: 'TUBE' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 24,
    nearestExpiry: '2027-07',
  },
  {
    id: 'pv-ors',
    brand: 'Rehydra ORS',
    strength: '20.5 g',
    dosageForm: 'Sachet',
    generic: 'Oral rehydration salts',
    manufacturer: 'Demo Labs',
    baseUnitPlural: 'sachets',
    units: [
      { code: 'BOX', label: 'Box', baseUnitsPerUnit: 20, pricePaisa: paisa(60000) },
      { code: 'SACHET', label: 'Sachet', baseUnitsPerUnit: 1, pricePaisa: paisa(3000) },
    ],
    defaultUnitCode: 'SACHET',
    barcodes: [{ code: '2900000000120', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 140,
    nearestExpiry: '2028-01',
  },
  {
    id: 'pv-salbu-inhaler',
    brand: 'Salbu',
    strength: '100 mcg/dose',
    dosageForm: 'Inhaler 200 doses',
    generic: 'Salbutamol',
    manufacturer: 'Example Healthcare',
    baseUnitPlural: 'inhalers',
    units: single('INH', 'Inhaler', 52000),
    defaultUnitCode: 'INH',
    barcodes: [{ code: '2900000000137', unitCode: 'INH' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 12,
    nearestExpiry: '2027-09',
  },
  {
    id: 'pv-enoxa-40',
    brand: 'Enoxa',
    strength: '40 mg/0.4 ml',
    dosageForm: 'Pre-filled syringe',
    generic: 'Enoxaparin sodium',
    manufacturer: 'Demo Biologics',
    baseUnitPlural: 'syringes',
    units: [
      { code: 'BOX', label: 'Box', baseUnitsPerUnit: 10, pricePaisa: paisa(14_500_00) },
      { code: 'SYR', label: 'Syringe', baseUnitsPerUnit: 1, pricePaisa: paisa(1_450_00) },
    ],
    defaultUnitCode: 'SYR',
    barcodes: [{ code: '2900000000144', unitCode: 'BOX' }],
    availability: 'in_stock',
    eligibleBaseQuantity: 400,
    nearestExpiry: '2027-02',
  },
  {
    id: 'pv-esomep-40',
    brand: 'Esomep',
    strength: '40 mg',
    dosageForm: 'Capsule',
    generic: 'Esomeprazole',
    manufacturer: 'Sample Pharma',
    baseUnitPlural: 'capsules',
    units: tabletLadder(7, 2, 21000, true, 'Capsule'),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000151', unitCode: 'BOX' }],
    availability: 'low_stock',
    eligibleBaseQuantity: 9,
    nearestExpiry: '2027-03',
  },
  {
    id: 'pv-diclo-50',
    brand: 'Diclo',
    strength: '50 mg',
    dosageForm: 'Tablet',
    generic: 'Diclofenac sodium',
    manufacturer: 'Demo Labs',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 2, 4000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000168', unitCode: 'BOX' }],
    availability: 'expired_only',
    eligibleBaseQuantity: 0,
    nearestExpiry: null,
  },
  {
    id: 'pv-loratin-10',
    brand: 'Loratin',
    strength: '10 mg',
    dosageForm: 'Tablet',
    generic: 'Loratadine',
    manufacturer: 'Example Healthcare',
    baseUnitPlural: 'tablets',
    units: tabletLadder(10, 1, 9000),
    defaultUnitCode: 'STRIP',
    barcodes: [{ code: '2900000000175', unitCode: 'BOX' }],
    availability: 'out_of_stock',
    eligibleBaseQuantity: 0,
    nearestExpiry: null,
  },
];

export function findUnit(medicine: PreviewMedicine, code: string): PreviewUnit {
  const unit = medicine.units.find((u) => u.code === code) ?? medicine.units[0];
  if (!unit) throw new Error(`Medicine ${medicine.id} has no units`);
  return unit;
}

export function medicineTitle(m: PreviewMedicine): string {
  return `${m.brand} ${m.strength}`;
}

export function isSellable(m: PreviewMedicine): boolean {
  return (
    m.eligibleBaseQuantity > 0 &&
    m.availability !== 'expired_only' &&
    m.availability !== 'out_of_stock'
  );
}
