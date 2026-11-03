import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compileCatalogue,
  MEDICINE_COLS,
  PACK_COLS,
  PRICE_COLS,
  SUPPLIER_COLS,
  VERIFY_COLS,
} from '../compile.ts';
import { reconcile } from './reconcile.ts';

const HEADER = [
  'row_id',
  'medicine_id',
  'pack_id',
  'price_observation_id',
  ...MEDICINE_COLS,
  ...PACK_COLS,
  ...PRICE_COLS,
  ...SUPPLIER_COLS,
  ...VERIFY_COLS,
  'all_linked_sources_json',
  'review_issues_json',
  'data_research_date',
];
const line = (o: Record<string, string>) =>
  HEADER.map((h) =>
    (o[h] ?? '\\N').replace(/^(.*[,"].*)$/, (m) => `"${m.replace(/"/g, '""')}"`),
  ).join(',');

describe('fresh DRAP pass reconciliation', () => {
  it('classifies unchanged, re-priced, new, not-seen and duplicate rows; proposes, never applies', async () => {
    const d = mkdtempSync(join(tmpdir(), 'rec-'));
    const rec = (id: string, reg: string, name: string, pack: string, paisa: string, eff: string) =>
      line({
        row_id: `price_${id}`,
        medicine_id: `med_${id}`,
        pack_id: `pack_${id}`,
        price_observation_id: `price_${id}`,
        registration_number: reg,
        product_name: name,
        pack_pack_description_raw: pack,
        price_price_type: 'drap_published_retail',
        price_amount_paisa: paisa,
        price_effective_date: eff,
        all_linked_sources_json: '[]',
        review_issues_json: '[]',
        data_research_date: '2026-11-02',
      });
    writeFileSync(
      join(d, 'in.csv'),
      [
        HEADER.join(','),
        rec('a', '062802', 'Artecxin Dispersible Tablet', "2x8's", '66091', '2026-07-27'),
        rec('b', '077089', 'Zanzia 10mg', "2mlx1's", '23961', '2026-07-27'),
        rec('c', '000111', 'Gone Tablet', '10', '100', '2025-01-01'),
      ].join('\n'),
    );
    await compileCatalogue(join(d, 'in.csv'), join(d, 'b.sqlite'));
    const f = (reg: string, name: string, pack: string, paisa: number, eff: string) => ({
      productName: name,
      composition: null,
      registrationNumber: reg,
      manufacturer: null,
      licence: null,
      category: null,
      packSize: pack,
      pricePaisa: paisa,
      effectiveDate: eff,
      source: 'fixture',
    });
    const r = reconcile(join(d, 'b.sqlite'), [
      f('062802', 'Artecxin Dispersible Tablet', "2x8's", 66091, '2026-07-27'),
      f('062802', 'Artecxin Dispersible Tablet', "2x8's", 66091, '2026-07-27'),
      f('077089', 'Zanzia 10mg', "2mlx1's", 25000, '2026-10-01'),
      f('099999', 'Brand New Tablet', '1x10', 5000, '2026-10-01'),
    ]);
    expect(r.unchanged).toBe(1);
    expect(r.duplicateFreshRows).toBe(1);
    expect(r.newPriceObservations).toEqual([
      expect.objectContaining({ registration: '077089', oldPaisa: 23961, newPaisa: 25000 }),
    ]);
    expect(r.newRecords.map((x) => x.registrationNumber)).toEqual(['099999']);
    expect(r.notSeen.map((x) => x.registration)).toEqual(['000111']);
    rmSync(d, { recursive: true, force: true });
  });
});
