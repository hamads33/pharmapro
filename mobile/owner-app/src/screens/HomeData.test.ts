import { describe, expect, it } from 'vitest';
import { amount, average, chartScale, comparison } from './HomeData';
import type { SeriesPoint } from '../api';

describe('Owner dashboard', () => {
  it('shows exact money and refuses unsafe amounts', () => {
    expect(amount(123456)).toBe('Rs 1,234.56');
    expect(amount(100)).toBe('Rs 1.00');
    expect(amount(-1)).toBe('-Rs 0.01');
    expect(amount(9007199254740992)).toBe('Unavailable');
  });
  it('rounds a gross bill average once in paisa', () => {
    expect(average(5332200, 720)).toBe('Rs 74.06');
    expect(average(201, 2)).toBe('Rs 1.01');
    expect(average(0, 0)).toBe('—');
  });
  it('does not invert trends against negative net sales', () => {
    expect(comparison(-20, -100)).toBe('Up');
    expect(comparison(-20, 0)).toBe('Down');
    expect(comparison(50, 100)).toBe('Down 50.0%');
  });
  it('places negative days below zero and scales an empty period safely', () => {
    const points: SeriesPoint[] = [100, -100, 0].map((netPaisa) => ({
      netPaisa,
      bucket: '2026-10-21',
      grossPaisa: 100,
      refundedPaisa: 100 - netPaisa,
      salesCount: 1,
    }));
    const bars = chartScale(points, 'netPaisa');
    expect(bars[0]).toEqual({ top: 0, height: 50, baseline: 50 });
    expect(bars[1]).toEqual({ top: 50, height: 50, baseline: 50 });
    expect(chartScale([points[2]!], 'netPaisa')[0]).toEqual({ top: 100, height: 0, baseline: 100 });
  });
});
