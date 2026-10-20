import { describe, expect, it } from 'vitest';
import {
  AdjustmentInput,
  ApiHealth,
  IPC_CHANNELS,
  IPC_METHODS,
  IPC_SCHEMAS,
  IntegrationState,
  LocalDatabaseStatus,
  PostPurchaseInput,
  ProductInput,
  fieldErrorsFrom,
} from './index';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('IPC contract', () => {
  it('has schemas for every method and unique channel names', () => {
    expect(Object.keys(IPC_SCHEMAS).sort()).toEqual(Object.keys(IPC_METHODS).sort());
    const names = Object.values(IPC_CHANNELS);
    expect(new Set(names).size).toBe(names.length);
  });

  it('puts every write method behind administrator access', () => {
    const writes = [
      'saveProduct',
      'saveSupplier',
      'postPurchase',
      'recordOpeningStock',
      'postAdjustment',
      'createUser',
      'setUserActive',
    ];
    for (const m of writes)
      expect(IPC_METHODS[m as keyof typeof IPC_METHODS].access, m).toBe('admin');
  });

  it('offers no "connected" integration state that could be shown unverified', () => {
    expect(IntegrationState.options).not.toContain('connected');
  });

  it('rejects malformed database status payloads', () => {
    expect(LocalDatabaseStatus.safeParse({ state: 'ready' }).success).toBe(false);
  });
});

const product = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: uuid(1),
  brandName: 'Paramol',
  strength: '500 mg',
  dosageForm: 'Tablet',
  genericName: 'Paracetamol',
  manufacturer: '',
  sku: '',
  baseUnitPlural: 'tablets',
  units: [
    { id: uuid(10), label: 'Tablet', baseUnitsPerUnit: 1, pricePaisa: 300, isSellable: true },
    { id: uuid(11), label: 'Strip', baseUnitsPerUnit: 10, pricePaisa: 3000, isSellable: true },
  ],
  defaultUnitId: uuid(11),
  barcodes: [{ code: '4006381333931', unitId: uuid(11) }],
  lowStockThresholdBase: null,
  isActive: true,
  ...overrides,
});

describe('product input validation', () => {
  it('accepts a valid product and normalises empty optional text to null', () => {
    const r = ProductInput.parse(product());
    expect(r.manufacturer).toBeNull();
  });

  it('requires exactly one base unit and integer pack sizes', () => {
    const r = ProductInput.safeParse(
      product({
        units: [
          { id: uuid(11), label: 'Strip', baseUnitsPerUnit: 10, pricePaisa: 1, isSellable: true },
        ],
        barcodes: [],
      }),
    );
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrorsFrom(r.error)['units']).toMatch(/base unit/);
    const frac = ProductInput.safeParse(
      product({
        units: [
          { id: uuid(10), label: 'Tablet', baseUnitsPerUnit: 1.5, pricePaisa: 1, isSellable: true },
        ],
      }),
    );
    expect(frac.success).toBe(false);
  });

  it('requires a price for sold units and a sold default unit', () => {
    const r = ProductInput.safeParse(
      product({
        units: [
          {
            id: uuid(10),
            label: 'Tablet',
            baseUnitsPerUnit: 1,
            pricePaisa: null,
            isSellable: true,
          },
        ],
        defaultUnitId: uuid(10),
        barcodes: [],
      }),
    );
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrorsFrom(r.error)['units.0.pricePaisa']).toMatch(/price/);
  });

  it('rejects duplicate barcodes and barcodes for unknown units', () => {
    const r = ProductInput.safeParse(
      product({
        barcodes: [
          { code: '1234', unitId: uuid(10) },
          { code: '1234', unitId: uuid(99) },
        ],
      }),
    );
    expect(r.success).toBe(false);
    if (!r.success) {
      const errors = fieldErrorsFrom(r.error);
      expect(errors['barcodes.1.code']).toMatch(/twice/);
      expect(errors['barcodes.1.unitId']).toBeDefined();
    }
  });
});

describe('stock write validation', () => {
  it('rejects the same batch with two expiries in one purchase', () => {
    const line = {
      productId: uuid(1),
      unitId: uuid(11),
      quantity: 1,
      batchNo: 'B1',
      unitCostPaisa: 100,
    };
    const r = PostPurchaseInput.safeParse({
      requestId: uuid(5),
      supplierId: uuid(6),
      supplierInvoiceNo: 'INV-1',
      invoiceDate: '2026-10-20',
      notes: '',
      lines: [
        { ...line, expiryDate: '2027-01-31' },
        { ...line, expiryDate: '2027-02-28' },
      ],
    });
    expect(r.success).toBe(false);
  });

  it('ties adjustment reasons to their direction', () => {
    const base = {
      requestId: uuid(1),
      batchId: uuid(2),
      unitId: uuid(3),
      quantity: 1,
      note: 'broken bottle',
    };
    expect(
      AdjustmentInput.safeParse({ ...base, direction: 'increase', reasonCode: 'damaged' }).success,
    ).toBe(false);
    expect(
      AdjustmentInput.safeParse({ ...base, direction: 'decrease', reasonCode: 'damaged' }).success,
    ).toBe(true);
    expect(
      AdjustmentInput.safeParse({
        ...base,
        direction: 'decrease',
        reasonCode: 'damaged',
        note: 'x',
      }).success,
    ).toBe(false);
  });
});

describe('API health contract', () => {
  it('cannot express a healthy database without a measured latency', () => {
    const base = {
      service: 'pharmapro-api',
      version: '0.0.0',
      status: 'ok',
      time: new Date().toISOString(),
      uptimeSeconds: 1,
      checks: { sync: { status: 'not_implemented', detail: 'M3' } },
    };
    expect(
      ApiHealth.safeParse({ ...base, checks: { ...base.checks, database: { status: 'up' } } })
        .success,
    ).toBe(false);
  });
});
