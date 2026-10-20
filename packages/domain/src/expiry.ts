import { DISPLAY_TIME_ZONE } from './time';

/**
 * Expiry dates are stored as ISO calendar dates (YYYY-MM-DD). Packs in Pakistan usually print
 * only month/year; such input means "until the end of that month".
 *
 * Eligibility rule (MVP baseline, INV-05): a batch is sellable through its expiry date and is
 * blocked from the next day. Whether to stop selling earlier is a pending policy (Q-10).
 */
export type IsoDate = string;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function iso(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function isValidIsoDate(value: string): boolean {
  const m = ISO.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= 2000 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/**
 * Accepts "03/2027", "3/27", "03-2027", "2027-03", "2027-03-15", "15/03/2027".
 * Two-digit years mean 20xx. Returns null for anything else.
 */
export function parseExpiryInput(input: string): IsoDate | null {
  const s = input.trim();
  let m: RegExpExecArray | null;
  let result: IsoDate | null = null;
  if ((m = /^(\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    const month = Number(m[1]);
    const year = m[2]!.length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    if (month >= 1 && month <= 12) result = iso(year, month, daysInMonth(year, month));
  } else if ((m = /^(\d{4})-(\d{1,2})$/.exec(s))) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) result = iso(year, month, daysInMonth(year, month));
  } else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) {
    result = iso(Number(m[1]), Number(m[2]), Number(m[3]));
  } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) {
    result = iso(Number(m[3]), Number(m[2]), Number(m[1]));
  }
  return result && isValidIsoDate(result) ? result : null;
}

/** Today's calendar date in Pakistan, regardless of the computer's time-zone setting. */
export function karachiToday(now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DISPLAY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}

export function isExpired(expiry: IsoDate, today: IsoDate): boolean {
  return expiry < today;
}

export function daysUntil(expiry: IsoDate, today: IsoDate): number {
  const toUtc = (d: IsoDate) =>
    Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return Math.round((toUtc(expiry) - toUtc(today)) / 86_400_000);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const t =
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) +
    days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Mar 2027" for end-of-month expiries (as printed on packs), else "15 Mar 2027". */
export function formatExpiry(expiry: IsoDate): string {
  const y = Number(expiry.slice(0, 4));
  const mo = Number(expiry.slice(5, 7));
  const d = Number(expiry.slice(8, 10));
  const label = `${MONTHS[mo - 1] ?? '?'} ${y}`;
  return d === daysInMonth(y, mo) ? label : `${d} ${label}`;
}

/** Inverse of parseExpiryInput for editing: "03/2027" for month-end dates, else "15/03/2027". */
export function expiryToInput(expiry: IsoDate): string {
  const y = Number(expiry.slice(0, 4));
  const mo = Number(expiry.slice(5, 7));
  const d = Number(expiry.slice(8, 10));
  const mm = String(mo).padStart(2, '0');
  return d === daysInMonth(y, mo) ? `${mm}/${y}` : `${String(d).padStart(2, '0')}/${mm}/${y}`;
}
