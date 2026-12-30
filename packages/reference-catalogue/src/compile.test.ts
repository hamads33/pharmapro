import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compileCatalogue,
  MEDICINE_COLS,
  PACK_COLS,
  PRICE_COLS,
  SUPPLIER_COLS,
  VERIFY_COLS,
} from './compile.ts';
import { readCsv } from './csv.ts';
import { ReferenceCatalogue, ftsQuery } from './query.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'refcat-'));
  dirs.push(d);
  return d;
};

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
const N = '\\N';
const q = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
function row(o: Record<string, string>) {
  return HEADER.map((h) => q(o[h] ?? N)).join(',');
}
const base = (i: number, over: Record<string, string> = {}) => ({
  row_id: `price_${i}`,
  medicine_id: 'med_a',
  pack_id: 'pack_a',
  price_observation_id: `price_${i}`,
  registration_number: '062802',
  product_name: 'Artecxin Dispersible “20/120” Tablet',
  composition_raw: 'Artemether 20 mg + Lumefantrine 120 mg',
  active_ingredients: JSON.stringify([
    { name: 'Artemether', quantity: '20', unit: 'mg' },
    { name: 'Lumefantrine', quantity: '120', unit: 'mg' },
  ]),
  strength: '20mg',
  dosage_form: 'tablet',
  pack_pack_description_raw: '2x8\'s, "dispersible"\nblister',
  pack_inner_packs_per_outer: '2',
  pack_units_per_inner: '8',
  price_price_type: 'drap_published_retail',
  price_amount_paisa: String(57000 + i),
  price_effective_date: '2026-07-27',
  price_source_ids: JSON.stringify([`src_${i}`]),
  all_linked_sources_json: JSON.stringify([
    {
      source_id: `src_${i}`,
      url: 'https://e.dra.gov.pk/public/price?page=1',
      retrieved_at: '2026-10-21',
      source_type: 'drap_price_record',
      supporting_text: 'Artecxin | 062802',
    },
  ]),
  review_issues_json: JSON.stringify([
    {
      review_id: 'rev_1',
      entity_type: 'medicine',
      entity_id: 'med_a',
      issue_code: 'missing_fields',
      status: 'open',
    },
  ]),
  data_research_date: '2026-11-02',
  ...over,
});

async function build(lines: string[], gz = false) {
  const d = tmp();
  const text = `\uFEFF${[HEADER.join(','), ...lines].join('\r\n')}\r\n`;
  const input = join(d, gz ? 'in.csv.gz' : 'in.csv');
  writeFileSync(input, gz ? gzipSync(Buffer.from(text, 'utf8')) : text, 'utf8');
  const out = join(d, 'out.sqlite');
  const r = await compileCatalogue(input, out);
  return { r, out };
}

describe('CSV reader', () => {
  it('handles BOM, quotes, embedded newlines and UTF-8 split across chunks', async () => {
    const text = Buffer.from('﻿a,b\r\n"x,""y""\nz",’é\n', 'utf8');
    // Feed one byte at a time: every boundary splits something.
    async function* bytes() {
      for (const b of text) yield Buffer.from([b]);
    }
    const recs = [];
    for await (const r of readCsv(bytes())) recs.push(r.fields);
    expect(recs).toEqual([
      ['a', 'b'],
      ['x,"y"\nz', '’é'],
    ]);
  });
  it('reports an unterminated quote instead of guessing', async () => {
    async function* s() {
      yield 'a,b\n"open,1\n';
    }
    await expect(async () => {
      for await (const _ of readCsv(s())) void _;
    }).rejects.toThrow(/unterminated/);
  });
});

describe('compiler', () => {
  it('keeps conflicted identities available for old links but out of new search results', async () => {
    const { out } = await build([
      row(
        base(1, {
          review_issues_json: JSON.stringify([
            {
              review_id: 'review_conflict',
              entity_type: 'medicine',
              entity_id: 'med_a',
              issue_code: 'identity_conflict',
              status: 'open',
            },
          ]),
        }),
      ),
    ]);
    const catalogue = new ReferenceCatalogue(out);
    expect(catalogue.selectableCount()).toBe(0);
    expect(catalogue.search({ query: '062802' }).total).toBe(0);
    expect(catalogue.search({ query: 'Artecxin' }).total).toBe(0);
    expect(catalogue.details('med_a')?.packs).toHaveLength(1);
    catalogue.close();
  });

  it('rebuilds entities by stable id; every dated price survives once; \\N is null; registration keeps zeros', async () => {
    const { r, out } = await build([
      row(base(1)),
      row(base(2)),
      row(base(3, { pack_id: 'pack_b', pack_pack_description_raw: '1x14' })),
    ]);
    expect(r.counts).toMatchObject({ rows: 3, medicines: 1, packs: 2, prices: 3, quarantined: 0 });
    const c = new ReferenceCatalogue(out);
    const d = c.details('med_a')!;
    expect(d.medicine['registration_number']).toBe('062802');
    expect(d.medicine['route']).toBeNull();
    expect(d.packs.find((p) => p['id'] === 'pack_a')!['pack_description_raw']).toBe(
      '2x8\'s, "dispersible"\nblister',
    );
    // Unknown counts stay null; nothing is derived (no outer carton).
    expect(d.packs.find((p) => p['id'] === 'pack_a')!['outer_packaging']).toBeNull();
    expect(d.prices.map((p) => p['amount_paisa'])).toEqual(
      expect.arrayContaining([57001, 57002, 57003]),
    );
    expect(c.search({ query: '062802' }).items[0]!.medicineId).toBe('med_a');
    expect(c.search({ query: 'lumefantrine' }).total).toBe(1);
    expect(c.integrityOk()).toBe(true);
    c.close();
  });

  it('quarantines malformed rows and conflicting repeated payloads (first kept, never last-row-wins)', async () => {
    const short = 'price_9,med_x';
    const badJson = row(
      base(4, { price_observation_id: 'price_4', active_ingredients: '{not json' }),
    );
    const badMoney = row(base(5, { price_amount_paisa: '12.50' }));
    const conflict = row(base(6, { medicine_id: 'med_a', product_name: 'Different name' }));
    const { r, out } = await build([row(base(1)), short, badJson, badMoney, conflict]);
    const reasons = r.quarantined.map((x) => x.reason);
    expect(reasons).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/expected \d+ fields/),
        'invalid JSON in active_ingredients',
        'price_amount_paisa is not integer paisa',
        'conflicting repeated payload (first kept)',
      ]),
    );
    const c = new ReferenceCatalogue(out);
    expect(c.details('med_a')!.medicine['product_name']).toBe(
      'Artecxin Dispersible “20/120” Tablet',
    );
    expect((c.db.prepare('SELECT count(*) n FROM quarantine').get() as { n: number }).n).toBe(4);
    c.close();
  });

  it('is deterministic, and .csv.gz compiles to the identical bundle', async () => {
    const lines = [row(base(1)), row(base(2, { pack_id: 'pack_b' }))];
    const a = await build(lines);
    const b = await build(lines, true);
    expect(a.r.bundleSha256).toBe(b.r.bundleSha256);
    expect(readFileSync(a.out).equals(readFileSync(b.out))).toBe(true);
  });

  it('refuses input that is missing required columns', async () => {
    const d = tmp();
    writeFileSync(join(d, 'x.csv'), 'a,b\n1,2\n');
    await expect(compileCatalogue(join(d, 'x.csv'), join(d, 'o.sqlite'))).rejects.toThrow(
      /missing columns/,
    );
  });
});

describe('search query', () => {
  it('turns free text into safe prefix terms (no FTS operator injection)', () => {
    expect(ftsQuery('Para* OR "x" NEAR(')).toBe('"para"* "or"* "x"* "near"*');
    expect(ftsQuery('  ')).toBeNull();
  });
});
