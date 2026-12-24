import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { makeBackend, signInAdmin, productInput } from '../test/fixtures';
it('checks stocked expiry, custom schedules and stale settings in Pakistan time', async () => {
  const t = makeBackend('2026-10-21T03:59:00Z');
  await signInAdmin(t);
  const p = productInput();
  await t.ok('saveProduct', p);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: p.id,
    unitId: p.unitIds.strip,
    quantity: 4,
    batchNo: 'OP-1',
    expiryDate: '2026-10-31',
    unitCostPaisa: 2500,
    sourceNote: 'Initial shelf count',
  });
  const settings = {
    revision: 0,
    enabled: true,
    days: 10,
    time: '09:00',
    custom: [
      {
        id: randomUUID(),
        enabled: true,
        title: 'Call supplier',
        time: '09:00',
        date: '2026-10-21',
        repeat: 'weekly' as const,
      },
    ],
  };
  const get = () => t.ok('getNotifications', {});
  await t.ok('saveReminders', settings);
  expect((await get()).due).toHaveLength(0);
  expect((await t.call('saveReminders', settings)).ok).toBe(false);
  t.setNow('2026-10-21T04:00:00Z');
  expect((await get()).due).toHaveLength(2);
  t.setNow('2026-10-28T04:00:00Z');
  expect((await get()).due[1]?.when).toBe('2026-10-28 09:00');
  await t.ok('saveReminders', { ...settings, revision: 1, enabled: false, custom: [] });
  expect((await get()).due).toHaveLength(0);
});
