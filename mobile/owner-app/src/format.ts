import type { Freshness } from './api';

/** "Rs 12,345" (whole rupees; paisa shown only when present). */
export function money(paisa: number): string {
  const neg = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const s = rupees.toLocaleString('en-US') + (p ? `.${String(p).padStart(2, '0')}` : '');
  return `${neg ? '-' : ''}Rs ${s}`;
}

/** "Rs 1.2M", "Rs 45.3k", "Rs 950" for big headline numbers. */
export function compactMoney(paisa: number): string {
  const rs = paisa / 100;
  const a = Math.abs(rs);
  if (a >= 10_000_000) return `Rs ${(rs / 10_000_000).toFixed(2)} Cr`;
  if (a >= 100_000) return `Rs ${(rs / 100_000).toFixed(2)} Lac`;
  if (a >= 1_000) return `Rs ${(rs / 1_000).toFixed(1)}k`;
  return `Rs ${Math.round(rs)}`;
}

export type RangeId = 'today' | '7d' | '30d';
const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Today's business date in Pakistan time, whatever the phone's time zone. */
export function karachiToday(now = new Date()): string {
  return new Date(now.getTime() + 5 * 3_600_000).toISOString().slice(0, 10);
}

/** The range and the equally long range before it (for "vs previous"). */
export function rangeOf(id: RangeId, today: string) {
  const days = id === 'today' ? 1 : id === '7d' ? 7 : 30;
  const from = addDays(today, -(days - 1));
  return { from, to: today, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), days };
}

/** Percentage change, or null when there is nothing to compare with. */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function freshnessLabel(
  f: Freshness,
  now = new Date(),
): { tone: 'ok' | 'warn' | 'bad'; text: string } {
  if (f.status === 'not_enrolled') return { tone: 'bad', text: 'Checkout PC not connected yet' };
  if (f.status === 'revoked') return { tone: 'bad', text: 'Checkout PC disconnected' };
  if (f.status === 'inconsistent') return { tone: 'bad', text: 'Figures need checking' };
  const ago = f.lastBatchAt ? relative(f.lastBatchAt, now) : 'never';
  if (f.status === 'stale') return { tone: 'warn', text: `Last update ${ago}` };
  return { tone: 'ok', text: `Live · updated ${ago}` };
}

export function relative(iso: string, now = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

export function shortDate(d: string): string {
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(d.slice(8, 10))} ${m[Number(d.slice(5, 7)) - 1]}`;
}

export function timeOf(iso: string): string {
  const d = new Date(Date.parse(iso) + 5 * 3_600_000);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function greeting(now = new Date()): string {
  const h = new Date(now.getTime() + 5 * 3_600_000).getUTCHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
