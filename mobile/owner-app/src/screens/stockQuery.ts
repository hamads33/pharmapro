import type { RangeId } from '../format';
import { rangeOf } from '../format';

export type Section = 'products' | 'batches' | 'movements';
export const filters: Record<Section, Array<[string, string]>> = {
  products: [
    ['all', 'All'],
    ['low', 'Low'],
    ['out', 'Out'],
    ['in_stock', 'In stock'],
    ['expired_only', 'Expired only'],
    ['disabled', 'Disabled'],
  ],
  batches: [
    ['expiring', 'Expiring in 90 days'],
    ['expired', 'Expired'],
    ['in_stock', 'On hand'],
  ],
  movements: [
    ['all', 'All'],
    ['sale', 'Sale'],
    ['purchase', 'Purchase'],
    ['opening', 'Opening'],
    ['adjustment', 'Adjustment'],
    ['return_release', 'Return release'],
  ],
};

export interface Selection {
  section: Section;
  filter: string;
  page: number;
  term: string;
  range: RangeId;
  offset: number;
  product?: { id: string; name: string };
}

export function selection(initial?: string): Selection {
  const section =
    initial === 'expired' || initial === 'expiring'
      ? 'batches'
      : initial === 'movements'
        ? 'movements'
        : 'products';
  const filter = filters[section].find(([key]) => key === initial)?.[0] ?? 'all';
  return { section, filter, term: '', page: 1, range: '7d', offset: 0 };
}

export function movementDates(query: Selection, today: string) {
  const { days } = rangeOf(query.range, today);
  const end = new Date(Date.parse(today + 'T00:00:00Z') - query.offset * days * 86400000)
    .toISOString()
    .slice(0, 10);
  const { from, to } = rangeOf(query.range, end);
  return { from, to };
}

export function stockParams(query: Selection, today: string): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, pageSize: 25 };
  if (query.section === 'movements') {
    Object.assign(params, movementDates(query, today), { kind: query.filter });
    if (query.product) params.productId = query.product.id;
  } else {
    params.filter = query.filter;
    if (query.term.trim()) params.q = query.term.trim();
  }
  return params;
}
