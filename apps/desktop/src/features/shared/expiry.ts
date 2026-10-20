import { daysUntil, formatExpiry, karachiToday, parseExpiryInput } from '@pharmapro/domain';

export type ExpiryCheck =
  | { state: 'empty' }
  | { state: 'invalid'; message: string }
  | { state: 'ok' | 'soon' | 'expired'; iso: string; label: string };

/** Interprets typed expiry text ("03/2027") for inline feedback. Near expiry = 90 days (Q-08). */
export function checkExpiry(text: string, now = new Date()): ExpiryCheck {
  if (!text.trim()) return { state: 'empty' };
  const iso = parseExpiryInput(text);
  if (!iso) return { state: 'invalid', message: 'Use MM/YYYY, e.g. 03/2027' };
  const days = daysUntil(iso, karachiToday(now));
  const label = formatExpiry(iso);
  if (days < 0) return { state: 'expired', iso, label };
  return { state: days <= 90 ? 'soon' : 'ok', iso, label };
}
