import { describe, expect, it } from 'vitest';
import { expiryCutoff, scope, defaults, dismiss, ready, due, expiring } from './reminders';
import type { Plan } from './reminders';
import type { BatchRow } from '../api';
const plan: Plan = {
  id: 'abc',
  name: 'Check order',
  date: '2026-12-25',
  time: '09:00',
  repeat: 'weekly',
  active: true,
};
const settings = { ...defaults, plans: [plan] };
describe('owner reminders', () => {
  it('uses calendar months and inclusive fixed dates without drifting', () => {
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
  it('isolates owners, origins and ports', () => {
    expect(scope('https://a:44', '1')).not.toBe(scope('https://a', '1'));
    expect(scope('https://a', '1')).not.toBe(scope('https://a', '2'));
    expect(scope('https://a', '1')).toMatch(/^[\w.-]+$/);
  });
  it('uses Pakistan time, with a fresh dismissal key each week', () => {
    expect(due(settings, new Date('2026-12-25T03:59Z'))).toHaveLength(0);
    const events = due(settings, new Date('2026-12-25T04:00Z'));
    expect(events).toHaveLength(2);
    const read = { ...settings, dismissed: events.map((e) => e.key) };
    expect(due(read, new Date('2026-12-25T05:00Z'))).toHaveLength(0);
    expect(due(read, new Date('2026-12-26T05:00Z'))).toHaveLength(1);
    expect(due(read, new Date('2027-01-01T05:00Z'))).toHaveLength(2);
  });
  it('retains overdue one-time alerts, excludes paused reminders and disabled review', () => {
    const s = {
      ...settings,
      review: false,
      plans: [
        { ...plan, repeat: 'once' as const },
        { ...plan, id: 'paused', active: false },
      ],
    };
    expect(due(s, new Date('2027-01-01T04:00Z')).map((e) => e.key)).toEqual([
      'abc/2026-12-25/09:00',
    ]);
  });
  it('keeps a completed one-off dismissed after many daily reviews', () => {
    let prefs = dismiss(
      { ...settings, plans: [{ ...plan, repeat: 'once' }] },
      'abc/2026-12-25/09:00',
    );
    for (let i = 0; i < 45; i++)
      prefs = dismiss(
        prefs,
        'expiry/' + new Date(Date.UTC(2027, 0, i + 1)).toISOString().slice(0, 10) + '/09:00',
      );
    expect(prefs.dismissed).toHaveLength(2);
    expect(due(prefs, new Date('2027-02-14T07:00Z'))).toEqual([]);
  });
  it('rejects bad dates, time and limits', () => {
    expect(ready(settings)).toBe(true);
    for (const p of [
      { time: '24:00' },
      { days: 0 },
      { days: 731 },
      { window: { mode: 'months' as const, months: 25 } },
      { window: { mode: 'date' as const, date: '2026-02-29' } },
      { plans: [{ ...plan, date: '2026-02-29' }] },
    ])
      expect(ready({ ...settings, ...p })).toBe(false);
  });
  it('includes expired and cutoff-day batches only with positive stock', () => {
    const rows = [-4, 0, 45, 46].map((daysToExpiry) => ({
      daysToExpiry,
      expiryDate: new Date(Date.UTC(2026, 0, 1 + daysToExpiry)).toISOString().slice(0, 10),
      onHandBase: 1,
    })) as BatchRow[];
    expect(expiring([...rows, { ...rows[0]!, onHandBase: 0 }], '2026-02-15')).toEqual(
      rows.slice(0, 3),
    );
  });
});
