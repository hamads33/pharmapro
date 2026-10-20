import { describe, expect, it } from 'vitest';
import { PREVIEW_CATALOG } from './previewCatalog';
import { searchCatalog } from './search';

describe('preview search', () => {
  it('is idle for empty input', () => {
    expect(searchCatalog(PREVIEW_CATALOG, '   ').kind).toBe('idle');
  });

  it('ranks brand prefix matches above generic matches', () => {
    const r = searchCatalog(PREVIEW_CATALOG, 'para');
    expect(r.kind).toBe('results');
    if (r.kind === 'results') expect(r.items[0]?.brand).toBe('Paramol');
  });

  it('finds medicines by generic name', () => {
    const r = searchCatalog(PREVIEW_CATALOG, 'omeprazole');
    expect(r.kind === 'results' && r.items.map((m) => m.brand)).toEqual(['Omepra', 'Esomep']);
  });

  it('resolves an exact barcode to its product and pack unit', () => {
    const r = searchCatalog(PREVIEW_CATALOG, '2900000000014');
    expect(r).toMatchObject({
      kind: 'barcode_match',
      unitCode: 'BOX',
      medicine: { id: 'pv-paramol-500' },
    });
  });

  it('reports unknown barcodes without guessing a product (CAT-03, A-05)', () => {
    expect(searchCatalog(PREVIEW_CATALOG, '4006381333931')).toEqual({
      kind: 'barcode_unknown',
      code: '4006381333931',
    });
  });

  it('reports no results for unmatched names', () => {
    expect(searchCatalog(PREVIEW_CATALOG, 'zzz').kind).toBe('no_results');
  });

  it('uses only GS1 restricted-circulation barcodes in preview data', () => {
    for (const m of PREVIEW_CATALOG)
      for (const b of m.barcodes) expect(b.code).toMatch(/^2\d{12}$/);
  });
});
