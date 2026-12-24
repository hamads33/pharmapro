import { describe, expect, it } from 'vitest';
import { movementDates, selection, stockParams } from './stockQuery';

describe('inventory requests', () => {
  it('maps each dashboard shortcut to the correct endpoint and filter', () => {
    for (const [initial, section, filter] of [
      ['stock', 'products', 'all'],
      ['low', 'products', 'low'],
      ['out', 'products', 'out'],
      ['expired', 'batches', 'expired'],
      ['expiring', 'batches', 'expiring'],
      ['movements', 'movements', 'all'],
    ] as const) {
      expect(selection(initial)).toMatchObject({ section, filter, page: 1 });
    }
  });
  it('sends the selected page and search to the server', () => {
    expect(
      stockParams({ ...selection('expired'), page: 4, term: '  B 19 ' }, '2026-12-25'),
    ).toEqual({
      page: 4,
      pageSize: 25,
      filter: 'expired',
      q: 'B 19',
    });
  });
  it('sends a bounded movement period and product, without unsupported free text', () => {
    expect(
      stockParams(
        {
          ...selection('movements'),
          term: 'unused',
          filter: 'sale',
          product: { id: 'p1', name: 'Sample' },
        },
        '2027-01-02',
      ),
    ).toEqual({
      page: 1,
      pageSize: 25,
      from: '2026-12-27',
      to: '2027-01-02',
      kind: 'sale',
      productId: 'p1',
    });
  });
  it('pages backwards in consecutive windows across leap day', () => {
    expect(movementDates({ ...selection('movements'), offset: 1 }, '2028-03-07')).toEqual({
      from: '2028-02-23',
      to: '2028-02-29',
    });
  });
});
