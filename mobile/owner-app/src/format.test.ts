import { describe, expect, it } from 'vitest';
import { normaliseServer } from './api';
import {
  change,
  compactMoney,
  freshnessLabel,
  karachiToday,
  money,
  rangeOf,
  timeOf,
} from './format';

describe('format', () => {
  it('formats rupees', () => {
    expect(money(123_456)).toBe('Rs 1,234.56');
    expect(money(100_000)).toBe('Rs 1,000');
    expect(money(-5_000)).toBe('-Rs 50');
    expect(compactMoney(2_923_500)).toBe('Rs 29.2k');
    expect(compactMoney(25_000_000)).toBe('Rs 2.50 Lac');
  });
  it('uses Pakistan business dates and ranges', () => {
    expect(karachiToday(new Date('2026-10-20T19:30:00Z'))).toBe('2026-10-21');
    expect(rangeOf('7d', '2026-10-21')).toMatchObject({
      from: '2026-10-15',
      prevFrom: '2026-10-08',
      prevTo: '2026-10-14',
    });
    expect(timeOf('2026-10-21T05:05:00Z')).toBe('10:05 AM');
  });
  it('compares periods honestly', () => {
    expect(change(110, 100)).toBe(10);
    expect(change(5, 0)).toBeNull();
  });
  it('describes data freshness', () => {
    const base = {
      acceptedThroughSeq: 1,
      initialSyncComplete: true,
      lastReconciliation: null,
      detail: '',
    };
    const now = new Date('2026-10-21T10:00:00Z');
    expect(
      freshnessLabel({ ...base, status: 'receiving', lastBatchAt: '2026-10-21T09:58:00Z' }, now),
    ).toEqual({ tone: 'ok', text: 'Live · updated 2 min ago' });
    expect(freshnessLabel({ ...base, status: 'not_enrolled', lastBatchAt: null }, now).tone).toBe(
      'bad',
    );
  });
  it('normalises the server address (https by default)', () => {
    expect(normaliseServer('pharmapro.example.pk/')).toBe('https://pharmapro.example.pk');
    expect(normaliseServer('http://192.168.1.5:8787')).toBe('http://192.168.1.5:8787');
  });
});
