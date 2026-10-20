import { describe, expect, it } from 'vitest';
import { formatKarachiDate, formatKarachiTime } from './time';

describe('Asia/Karachi display', () => {
  it('renders UTC instants in Pakistan time (UTC+5)', () => {
    const instant = new Date('2026-10-20T20:30:00Z');
    expect(formatKarachiDate(instant)).toBe('Wed, 21 Oct 2026');
    expect(formatKarachiTime(instant)).toBe('1:30 AM');
  });
});
