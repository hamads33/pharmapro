/** Events are stored in UTC; cashier/owner display uses Pakistan time (PRD §6). */
export const DISPLAY_TIME_ZONE = 'Asia/Karachi';

export function formatKarachiDate(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIME_ZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatKarachiTime(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: DISPLAY_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatKarachiDateTime(date: Date): string {
  return `${formatKarachiDate(date)}, ${formatKarachiTime(date)}`;
}
