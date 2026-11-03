import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAgainst, packCounts, parseMakerPage, tokens } from './highnoon.ts';

const HTML = readFileSync(join(__dirname, '__fixtures__/highnoon-misar-h.html'), 'utf8');

describe('manufacturer page evidence (Highnoon)', () => {
  it('extracts composition and presentation from a real cached page', () => {
    const p = parseMakerPage('https://highnoon-labs.com/hi_products/misar-h/', HTML)!;
    expect(p.composition).toMatch(/Telmisartan 40mg/);
    expect(p.presentation).toMatch(/2 x 7/);
    expect(packCounts(p.presentation)).toEqual([14]);
    expect(tokens('Telmisartan 40 mg + HCTZ 12.5mg')).toEqual(new Set(['40mg', '12.5mg']));
  });
  it('field-level results only: token corroboration, numeric pack match, conflicts for review', () => {
    const p = parseMakerPage('u', HTML)!;
    const ok = checkAgainst(p, {
      id: 'm1',
      strength: '40mg',
      packs: [
        { id: 'p1', totalUnits: '14' },
        { id: 'p2', totalUnits: '30' },
      ],
    });
    expect(ok.map((c) => [c.field, c.status])).toEqual([
      ['strength_token', 'corroborated'],
      ['pack_total_units', 'corroborated'],
      ['pack_total_units', 'unresolved'],
    ]);
    expect(checkAgainst(p, { id: 'm2', strength: '20mg', packs: [] })[0]!.status).toBe('conflict');
  });
});
