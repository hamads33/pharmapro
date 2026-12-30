import { describe, expect, it } from 'vitest';
import { latestPackPrice } from './referencePrice';

const observation = {
  pack_id: 'pack-a',
  price_type: 'drap_published_retail',
  effective_date: '2026-10-30',
  amount_paisa: 12345,
  currency: 'PKR',
  price_basis: 'listed_pack',
  basis_quantity: '1',
};
const latest = { ...observation, effective_date: '2026-11-01', amount_paisa: 12999 };
const select = (prices: Record<string, unknown>[]) =>
  latestPackPrice(prices, 'pack-a', '2026-11-02');

describe('latest published DRAP pack price', () => {
  it('uses effective dates, preserves integer paisa and collapses identical evidence', () => {
    expect(
      select([
        latest,
        { ...observation, observed_at: '2026-11-02' },
        { ...latest, effective_date: '2026-12-01', amount_paisa: 15000 },
        { ...latest },
      ]),
    ).toEqual({ amountPaisa: 12999, effectiveDate: '2026-11-01' });
  });

  it('ignores other packs and seller offers', () => {
    expect(
      select([
        { ...latest, pack_id: 'pack-b' },
        { ...latest, price_type: 'pharmacy_regular_selling' },
      ]),
    ).toBeNull();
  });

  it('withholds a disputed price until a later effective date resolves it', () => {
    const disputed = [observation, { ...observation, amount_paisa: 999 }];
    expect(select(disputed)).toBeNull();
    expect(select([...disputed, latest])?.amountPaisa).toBe(12999);
  });

  it.each([
    { amount_paisa: 0 },
    { amount_paisa: null },
    { amount_paisa: -1 },
    { amount_paisa: 10.1 },
    { effective_date: null },
    { effective_date: '2026-02-30' },
    { price_basis: 'tablet' },
    { basis_quantity: '2' },
    { currency: 'USD' },
  ])('does not fall back to an older price when the latest is invalid: %o', (change) => {
    expect(select([observation, { ...latest, ...change }])).toBeNull();
  });
});
