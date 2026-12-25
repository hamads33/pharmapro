import { expect, it } from 'vitest';
import { allowed, areas, server } from './routes';
const base = 'https://staff.example.org';
it('recognizes staff origins', () => {
  expect(server(' HTTPS://Staff.example.org:443/vendor/ ')).toBe(base);
  expect(server(base + ':8443')).toBe(base + ':8443');
});
it.each([
  'http://staff.example.org',
  'https://user@staff.example.org',
  base + '?link',
  base + ':99999',
  base + '/owner/',
  base + '/vendor/#/customers',
  'https://a..b',
])('rejects invalid origins %s', (v) => expect(server(v)).toBeNull());
it('keeps all shortcuts in the vendor app', () => {
  expect(areas.map(([path]) => path)).toEqual(expect.arrayContaining(['releases', 'company']));
  for (const [route] of areas) expect(allowed(base, base + '/vendor/#/' + route)).toBe(true);
});
it.each([
  '.example.com/vendor/',
  '@other.org/vendor/',
  '/owner/',
  '/vendor/../owner',
  '/vendor/%2e%2e/owner',
  '/vendor/..\\outside',
])('blocks unsafe navigation %s', (v) => expect(allowed(base, base + v)).toBe(false));
