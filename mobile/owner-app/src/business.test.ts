import { it, expect } from 'vitest';
import { businessRange, sortedSuppliers } from './business';
import { OwnerApi } from './api';
it('includes today and handles leap years and rollover', () => {
  expect(businessRange('today', '2028-02-29').from).toBe('2028-02-29');
  expect(businessRange('7d', '2028-03-01').from).toBe('2028-02-24');
  expect(businessRange('month', '2028-02-29').from).toBe('2028-02-01');
  expect(businessRange('year', '2028-12-31').from).toBe('2028-01-01');
  expect(businessRange('90d', '2026-01-01').from).toBe('2025-10-04');
});
it('sorts supplier costs without mutating the source and searches phone numbers', () => {
  const common = { lastPurchaseAt: null, isActive: true, purchaseCount: 1 };
  const items = [
    { ...common, id: 'a', name: 'ABC', totalCostPaisa: 10, phone: null },
    { ...common, id: 'b', name: 'B', totalCostPaisa: 11, phone: '0333' },
  ];
  expect(sortedSuppliers(items, '', true)[0]!.id).toBe('b');
  expect(sortedSuppliers(items, '033', false)).toEqual([items[1]]);
  expect(sortedSuppliers(items, 'abc', false)).toEqual([items[0]]);
});
it('encodes filters, uses GET and clears expired sessions', async () => {
  let expired = false;
  const api = new OwnerApi('https://shop.invalid', async (url, opts) => {
    expect(String(url)).toBe('https://shop.invalid/owner/v1/purchases?q=A%26B&page=2');
    expect(opts?.method).toBe('GET');
    return new Response('{}', { status: 401 });
  });
  api.onExpired = () => {
    expired = true;
  };
  await expect(api.read('purchases', { q: 'A&B', page: 2 })).rejects.toMatchObject({ status: 401 });
  expect(expired).toBe(true);
  expect(() => api.read('../admin')).toThrow();
});
