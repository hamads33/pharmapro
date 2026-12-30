import { expect, it } from 'vitest';
import { matches, presets } from './Retail';
import { artKey } from './Artwork';
it('uses all supplied retail groups, aliases and custom fallback', () => {
  expect(presets).toHaveLength(159);
  expect(new Set(presets.map((p) => p.group)).size).toBe(12);
  for (const q of [
    'cold drink',
    'juices',
    'candies',
    'chewing gums',
    'winter cream',
    'facewash',
    'shampoo',
    'cosmetics',
  ])
    expect(matches(q).length).toBeGreaterThan(1);
  expect(matches('my invented product')[0]?.key).toBe('other-custom');
  expect(matches('custom type', ['Custom type'])[0]?.label).toBe('Custom type');
});
it('uses explicit pack variants, not an inferred clinical classification', () => {
  const art = (key: string, retailUnit: string, dosageForm = '') =>
    artKey({ brandName: 'Unknown', dosageForm, retailUnit, retailType: key ? { key } : undefined });
  for (const [key, u, expected] of [
    ['juice', 'Bottle', 'juice-bottle'],
    ['juice', 'Carton', 'juice-carton'],
    ['soft-drink', 'Can', 'soft-drink-can'],
    ['sunscreen', 'Tube', 'sunscreen'],
    ['candy', 'Piece', 'candy'],
    ['other-custom', 'Bottle', 'generic-bottle'],
    ['other-custom', 'Piece', 'generic-box'],
  ] as const)
    expect(art(key, u)).toBe(expected);
  for (const [form, u, k] of [
    ['Injection', 'Ampoule', 'ampoule'],
    ['Nasal spray', 'Bottle', 'spray'],
    ['Tablet', 'Tablet', 'tablet'],
    ['Capsule', 'Pack', 'capsule'],
    ['Infusion', 'Bottle', 'infusion-bottle'],
    ['Unknown', 'Bottle', 'medicine-box'],
  ] as const)
    expect(art('', u, form)).toBe(k);
});
