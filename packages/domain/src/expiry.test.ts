import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysUntil,
  expiryToInput,
  formatExpiry,
  isExpired,
  karachiToday,
  parseExpiryInput,
} from './expiry';

describe('expiry input', () => {
  it('treats month/year as the last day of that month', () => {
    expect(parseExpiryInput('03/2027')).toBe('2027-03-31');
    expect(parseExpiryInput('2/28')).toBe('2028-02-29'); // leap year
    expect(parseExpiryInput('2027-02')).toBe('2027-02-28');
    expect(parseExpiryInput('11-2026')).toBe('2026-11-30');
  });

  it('accepts full dates in ISO or day/month/year order', () => {
    expect(parseExpiryInput('2027-03-15')).toBe('2027-03-15');
    expect(parseExpiryInput('15/03/2027')).toBe('2027-03-15');
  });

  it('rejects impossible or ambiguous values', () => {
    for (const bad of [
      '',
      '13/2027',
      '00/2027',
      '31/02/2027',
      'Mar 2027',
      '2027',
      '1/1/27',
      '1999-01-01',
    ]) {
      expect(parseExpiryInput(bad), bad).toBeNull();
    }
  });

  it('round-trips for editing and displays like a pack', () => {
    expect(expiryToInput('2027-03-31')).toBe('03/2027');
    expect(expiryToInput('2027-03-15')).toBe('15/03/2027');
    expect(formatExpiry('2027-03-31')).toBe('Mar 2027');
    expect(formatExpiry('2027-03-15')).toBe('15 Mar 2027');
  });
});

describe('eligibility', () => {
  it('sells through the expiry date and blocks from the next day', () => {
    expect(isExpired('2026-10-31', '2026-10-31')).toBe(false);
    expect(isExpired('2026-10-31', '2026-11-01')).toBe(true);
  });

  it('uses the Pakistan calendar date, not the machine time zone', () => {
    // 20:30 UTC on 20 Oct is already 21 Oct in Karachi (UTC+5).
    expect(karachiToday(new Date('2026-10-20T20:30:00Z'))).toBe('2026-10-21');
  });

  it('counts days between calendar dates', () => {
    expect(daysUntil('2026-12-31', '2026-10-21')).toBe(71);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
