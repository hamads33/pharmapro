import type { Overview, SeriesPoint } from '../api';
import { money } from '../format';

export const measures = {
  netPaisa: 'Net sales',
  grossPaisa: 'Gross sales',
  refundedPaisa: 'Refunds',
} as const;
export type Measure = keyof typeof measures;

export function amount(paisa: number): string {
  if (!Number.isSafeInteger(paisa)) return 'Unavailable';
  const formatted = money(paisa);
  return paisa % 100 === 0 ? formatted + '.00' : formatted;
}

export function average(gross: number, count: number): string {
  if (count === 0) return '—';
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(count) || count < 0 || gross < 0)
    return 'Unavailable';
  const remainder = gross % count;
  const whole = (gross - remainder) / count;
  return amount(whole + (remainder >= count - remainder ? 1 : 0));
}

export function total(report: Overview, metric: Measure): number {
  if (metric === 'netPaisa') return report.netSalesPaisa;
  if (metric === 'grossPaisa') return report.sales.grossPaisa;
  return report.returns.refundedPaisa;
}

// A zero or negative baseline is unsuitable for a percentage change.
export function comparison(current: number, previous: number): string {
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(previous)) return 'Unavailable';
  if (current === previous) return 'No change';
  const direction = current > previous ? 'Up' : 'Down';
  if (previous <= 0) return direction;
  const pct = Math.abs(((current - previous) / previous) * 100);
  return direction + (pct < 0.1 ? ' <0.1%' : ' ' + pct.toFixed(1) + '%');
}

export function chartScale(points: SeriesPoint[], metric: Measure) {
  const values = points.map((point) => (Number.isSafeInteger(point[metric]) ? point[metric] : 0));
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const span = high - low || 1;
  const baseline = high === 0 && low === 0 ? 100 : (high * 100) / span;
  return values.map((value) => ({
    top: value > 0 ? ((high - value) * 100) / span : baseline,
    height: (Math.abs(value) * 100) / span,
    baseline,
  }));
}
