import { formatPaisa, paisa } from '@pharmapro/domain';

/** PKR with the "Rs" symbol, from integer paisa. */
export const pkr = (v: number) => formatPaisa(paisa(v), { symbol: 'Rs' });
/** Compact PKR for chart axes, e.g. "Rs 1.2M". */
export function pkrCompact(v: number): string {
  const r = v / 100;
  if (Math.abs(r) >= 1e7) return `Rs ${(r / 1e7).toFixed(1)}Cr`;
  if (Math.abs(r) >= 1e5) return `Rs ${(r / 1e5).toFixed(1)}L`;
  if (Math.abs(r) >= 1e3) return `Rs ${(r / 1e3).toFixed(0)}k`;
  return `Rs ${r.toFixed(0)}`;
}
export const num = (v: number) => v.toLocaleString('en-PK');

const tz = 'Asia/Karachi';
/** "21 Oct 2026, 1:05 pm" in Pakistan time. */
export const dateTime = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-PK', {
        timeZone: tz,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(iso))
    : '—';
/** Business date (already a Pakistan calendar day) → "21 Oct 2026". */
export const day = (isoDate: string) =>
  new Intl.DateTimeFormat('en-PK', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${isoDate}T00:00:00Z`));
export const dayShort = (isoDate: string) =>
  new Intl.DateTimeFormat('en-PK', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );
export const monthLabel = (isoDate: string) =>
  new Intl.DateTimeFormat('en-PK', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  );

export function karachiToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
export function addDays(d: string, n: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
