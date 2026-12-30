import { expiryCutoff, ReminderSettings } from '@pharmapro/contracts';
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
  for (const window of [
    { mode: 'months', months: 0 },
    { mode: 'months', months: 25 },
    { mode: 'months', months: 6.25 },
    { mode: 'date', date: '2026-02-29' },
  ])
    expect(ReminderSettings.safeParse({ ...settings, window }).success).toBe(false);
  const base = { ...settings, custom: [], days: 1 };
  await t.ok('saveReminders', {
    ...base,
    revision: 2,
    window: { mode: 'date', date: '2026-10-30' },
  });
  expect((await get()).total).toBe(0);
  await t.ok('saveReminders', {
    ...base,
    revision: 3,
    window: { mode: 'date', date: '2026-10-31' },
  });
  expect((await get()).due[0]?.title).toContain('2026-10-31');
  await t.ok('saveReminders', { ...base, revision: 4, window: { mode: 'months', months: 1 } });
  expect((await get()).due[0]?.title).toContain('2026-11-28');
  await t.ok('saveReminders', { ...base, revision: 5, window: { mode: 'months', months: 6.5 } });
  expect((await get()).due[0]?.title).toContain('2027-05-13');
});
it('uses calendar months and inclusive fixed dates without drifting', () => {
  expect(expiryCutoff('2026-12-30', { days: 90, window: { mode: 'months', months: 6.5 } })).toBe(
    '2027-07-15',
  );
  expect(expiryCutoff('2028-01-31', { days: 90, window: { mode: 'months', months: 1.5 } })).toBe(
    '2028-03-15',
  );
  expect(expiryCutoff('2028-01-31', { days: 90, window: { mode: 'months', months: 1 } })).toBe(
    '2028-02-29',
  );
  expect(expiryCutoff('2026-12-31', { days: 90, window: { mode: 'months', months: 2 } })).toBe(
    '2027-02-28',
  );
  expect(expiryCutoff('2026-12-31', { days: 1 })).toBe('2027-01-01');
  expect(
    expiryCutoff('2026-12-31', { days: 1, window: { mode: 'date', date: '2026-10-31' } }),
  ).toBe('2026-10-31');
});
