import { karachiToday } from '../format';
import type { BatchRow } from '../api';

const DAY = 86_400_000;
export type Plan = {
  id: string;
  name: string;
  time: string;
  date: string;
  repeat: 'once' | 'daily' | 'weekly';
  active: boolean;
};
export type Preferences = {
  window?: { mode: 'months'; months: number } | { mode: 'date'; date: string } | undefined;
  days: number;
  review: boolean;
  time: string;
  phone: boolean;
  plans: Plan[];
  dismissed: string[];
};
export const defaults: Preferences = {
  days: 90,
  review: true,
  time: '09:00',
  phone: false,
  plans: [],
  dismissed: [],
};

// The last day of the target month is the ceiling, so Jan 31 + 1 month stays in February.
export function expiryCutoff(
  today: string,
  s: {
    days: number;
    window?: { mode: 'months'; months: number } | { mode: 'date'; date: string } | undefined;
  },
) {
  if (s.window?.mode === 'date') return s.window.date;
  const end = new Date(today + 'T00:00:00Z');
  if (s.window?.mode === 'months') {
    const day = end.getUTCDate();
    end.setUTCMonth(end.getUTCMonth() + s.window.months + 1, 0);
    end.setUTCDate(Math.min(day, end.getUTCDate()));
  } else end.setUTCDate(end.getUTCDate() + s.days);
  return end.toISOString().slice(0, 10);
}
export function scope(server: string, account: string) {
  // SecureStore keys accept only letters, digits, dots, underscores and hyphens.
  return (
    'reminders.' +
    Array.from(JSON.stringify([server, account]), (ch) => ch.codePointAt(0)!.toString(16)).join('-')
  );
}
export function validTime(time: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}
export function validDate(date: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return false;
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}
export function at(date: string, time: string) {
  return Date.parse(date + 'T' + time + ':00+05:00');
}
export function ready(s: Preferences) {
  return (
    (s.window === undefined ||
      (s.window?.mode === 'date'
        ? validDate(s.window.date)
        : s.window?.mode === 'months' &&
          Number.isInteger(s.window.months) &&
          s.window.months >= 1 &&
          s.window.months <= 24)) &&
    Number.isInteger(s.days) &&
    s.days >= 1 &&
    s.days <= 730 &&
    validTime(s.time) &&
    s.plans.every((r) => r.name.trim() && validDate(r.date) && validTime(r.time))
  );
}
export function dismiss(s: Preferences, key: string) {
  // Keep the latest acknowledgement for each reminder, including overdue one-offs.
  const ids = new Set(['expiry', ...s.plans.map((r) => r.id)]);
  const latest = new Map<string, string>();
  for (const event of [...s.dismissed, key]) {
    const id = event.split('/')[0]!;
    if (ids.has(id)) latest.set(id, event);
  }
  return { ...s, dismissed: [...latest.values()] };
}
export function due(s: Preferences, now: Date) {
  const today = karachiToday(now);
  const events: { key: string; title: string; date: string; time: string }[] = [];
  if (s.review && at(today, s.time) <= +now)
    events.push({
      key: 'expiry/' + today + '/' + s.time + (s.window ? '/' + expiryCutoff(today, s) : ''),
      title: 'Review expiry and expired stock',
      date: today,
      time: s.time,
    });
  for (const r of s.plans) {
    if (!r.active || at(r.date, r.time) > +now) continue;
    if (r.repeat === 'weekly' && (Date.parse(today) - Date.parse(r.date)) % (7 * DAY) !== 0)
      continue;
    const date = r.repeat === 'once' ? r.date : today;
    if (at(date, r.time) > +now) continue;
    events.push({ key: r.id + '/' + date + '/' + r.time, title: r.name, date, time: r.time });
  }
  return events
    .filter((e) => !s.dismissed.includes(e.key))
    .sort((a, b) => at(a.date, a.time) - at(b.date, b.time));
}
export function expiring(rows: BatchRow[], cutoff: string) {
  return rows.filter((b) => b.onHandBase > 0 && b.expiryDate <= cutoff);
}
