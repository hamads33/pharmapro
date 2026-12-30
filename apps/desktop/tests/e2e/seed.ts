import type { Page } from '@playwright/test';

/**
 * Test/screenshot fixture data entered through the REAL IPC write methods as a signed-in admin
 * (validation, audit and stock ledger all apply). Fictional brands with real generic names.
 * Not shipped with the app.
 */
export async function seedCatalog(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const api = (
      window as unknown as {
        pharmacy: Record<
          string,
          (input?: unknown) => Promise<{ ok: boolean; data?: { id: string }; error?: unknown }>
        >;
      }
    ).pharmacy;
    const must = async (method: string, input: unknown) => {
      const r = await api[method]!(input);
      if (!r.ok) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
      return r.data!;
    };
    const id = () => crypto.randomUUID();
    const product = async (p: {
      brand: string;
      strength: string;
      form: string;
      generic: string;
      plural: string;
      base: string;
      basePrice: number | null;
      packs: Array<{ label: string; factor: number; price: number | null }>;
      defaultIdx: number;
      barcode?: { code: string; idx: number };
      low?: number;
    }) => {
      const units = [
        {
          id: id(),
          label: p.base,
          baseUnitsPerUnit: 1,
          pricePaisa: p.basePrice,
          isSellable: p.basePrice !== null,
        },
        ...p.packs.map((u) => ({
          id: id(),
          label: u.label,
          baseUnitsPerUnit: u.factor,
          pricePaisa: u.price,
          isSellable: u.price !== null,
        })),
      ];
      return must('saveProduct', {
        id: id(),
        brandName: p.brand,
        strength: p.strength,
        dosageForm: p.form,
        genericName: p.generic,
        manufacturer: 'Sample Pharma',
        sku: '',
        baseUnitPlural: p.plural,
        units,
        defaultUnitId: units[p.defaultIdx]!.id,
        barcodes: p.barcode ? [{ code: p.barcode.code, unitId: units[p.barcode.idx]!.id }] : [],
        lowStockThresholdBase: p.low ?? null,
        isActive: true,
      }) as unknown as Promise<{ id: string; units: Array<{ id: string; label: string }> }>;
    };
    const opening = (
      prod: { id: string; units: Array<{ id: string; label: string }> },
      unitLabel: string,
      quantity: number,
      batchNo: string,
      expiryDate: string,
      acknowledgeExpired = false,
    ) =>
      must('recordOpeningStock', {
        requestId: id(),
        productId: prod.id,
        unitId: prod.units.find((u) => u.label === unitLabel)!.id,
        quantity,
        batchNo,
        expiryDate,
        unitCostPaisa: null,
        sourceNote: 'Opening shelf count',
        acknowledgeExpired,
      });

    const paramol = await product({
      brand: 'Paramol',
      strength: '500 mg',
      form: 'Tablet',
      generic: 'Paracetamol',
      plural: 'tablets',
      base: 'Tablet',
      basePrice: 300,
      packs: [
        { label: 'Strip', factor: 10, price: 3_000 },
        { label: 'Box', factor: 200, price: 60_000 },
      ],
      defaultIdx: 1,
      barcode: { code: '2900000000014', idx: 2 },
      low: 100,
    });
    const extra = await product({
      brand: 'Paramol Extra',
      strength: '500 mg / 65 mg',
      form: 'Tablet',
      generic: 'Paracetamol + Caffeine',
      plural: 'tablets',
      base: 'Tablet',
      basePrice: 450,
      packs: [
        { label: 'Strip', factor: 10, price: 4_500 },
        { label: 'Box', factor: 100, price: 45_000 },
      ],
      defaultIdx: 1,
      barcode: { code: '2900000000021', idx: 2 },
    });
    const kids = await product({
      brand: 'Paramol Kids',
      strength: '120 mg/5 ml',
      form: 'Syrup 60 ml',
      generic: 'Paracetamol',
      plural: 'bottles',
      base: 'Bottle',
      basePrice: 9_500,
      packs: [],
      defaultIdx: 0,
      barcode: { code: '2900000000038', idx: 0 },
      low: 5,
    });
    const omepra = await product({
      brand: 'Omepra',
      strength: '20 mg',
      form: 'Capsule',
      generic: 'Omeprazole',
      plural: 'capsules',
      base: 'Capsule',
      basePrice: 1_800,
      packs: [{ label: 'Strip', factor: 14, price: 25_200 }],
      defaultIdx: 1,
      barcode: { code: '2900000000076', idx: 1 },
    });
    const calcivit = await product({
      brand: 'Calcivit-D Forte Effervescent Chewable',
      strength: '600 mg + 400 IU',
      form: 'Effervescent tablet',
      generic: 'Calcium carbonate + Cholecalciferol (Vitamin D3)',
      plural: 'tubes',
      base: 'Tube',
      basePrice: 68_500,
      packs: [],
      defaultIdx: 0,
      barcode: { code: '2900000000113', idx: 0 },
    });
    const enoxa = await product({
      brand: 'Enoxa',
      strength: '40 mg/0.4 ml',
      form: 'Pre-filled syringe',
      generic: 'Enoxaparin sodium',
      plural: 'syringes',
      base: 'Syringe',
      basePrice: 145_000,
      packs: [{ label: 'Box', factor: 10, price: 1_450_000 }],
      defaultIdx: 0,
      barcode: { code: '2900000000144', idx: 1 },
    });
    const diclo = await product({
      brand: 'Diclo',
      strength: '50 mg',
      form: 'Tablet',
      generic: 'Diclofenac sodium',
      plural: 'tablets',
      base: 'Tablet',
      basePrice: 400,
      packs: [{ label: 'Strip', factor: 10, price: 4_000 }],
      defaultIdx: 1,
      barcode: { code: '2900000000168', idx: 1 },
    });
    await product({
      brand: 'Loratin',
      strength: '10 mg',
      form: 'Tablet',
      generic: 'Loratadine',
      plural: 'tablets',
      base: 'Tablet',
      basePrice: 900,
      packs: [{ label: 'Strip', factor: 10, price: 9_000 }],
      defaultIdx: 1,
    });

    await opening(paramol, 'Box', 4, 'PM-2401', '2027-08-31');
    await opening(paramol, 'Strip', 6, 'PM-2312', '2026-12-31');
    await opening(extra, 'Box', 3, 'PX-2405', '2027-03-31');
    await opening(kids, 'Bottle', 3, 'PK-2402', '2027-01-31');
    await opening(omepra, 'Strip', 15, 'OM-2406', '2027-06-30');
    await opening(calcivit, 'Tube', 24, 'CV-2404', '2027-07-31');
    await opening(enoxa, 'Box', 4, 'EN-2403', '2027-02-28');
    await opening(diclo, 'Strip', 5, 'DC-2309', '2026-09-30', true);
    await must('saveSupplier', {
      id: id(),
      name: 'Sample Distributors (Pvt) Ltd',
      contactPerson: 'Imran',
      phone: '0300-1234567',
      address: 'Lahore',
      notes: '',
      isActive: true,
    });
    await must('saveSupplier', {
      id: id(),
      name: 'Example Medical Supplies',
      contactPerson: '',
      phone: '',
      address: '',
      notes: '',
      isActive: true,
    });
  });
}

/**
 * M5: a new installation first shows the licence activation screen. In builds that do not
 * enforce licensing (development, these tests) it can be skipped; tests of licensing itself
 * activate instead (m5-licensing.spec.ts).
 */
export async function passActivation(page: Page): Promise<void> {
  const either = page.getByRole('heading', {
    name: /Activate Behtreen POS|Create the administrator account/,
  });
  await either.first().waitFor();
  if (await page.getByRole('heading', { name: 'Activate Behtreen POS' }).isVisible())
    await page.getByRole('button', { name: 'Continue without activating' }).click();
}

export async function setupAdmin(page: Page, password = 'owner-pass-1'): Promise<void> {
  await passActivation(page);
  await page.getByLabel('Full name').fill('Ayesha Owner');
  await page.getByLabel('Username').fill('owner');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create administrator and sign in' }).click();
  await page.waitForSelector('#medicine-search');
}

export async function signIn(page: Page, username: string, password: string): Promise<void> {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForSelector('#medicine-search');
}
