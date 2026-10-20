import { describeBaseQuantity, formatExpiry, formatKarachiTime } from '@pharmapro/domain';

export { formatExpiry };

/** "1,240 tablets" */
export function formatBase(quantity: number, plural: string): string {
  return `${quantity.toLocaleString('en-US')} ${plural}`;
}

/** "12 Box, 4 Tablet" — falls back to base units when no ladder is known. */
export function formatStock(
  quantity: number,
  units: { label: string; baseUnitsPerUnit: number }[],
  plural: string,
): string {
  if (quantity === 0) return `0 ${plural}`;
  if (units.length <= 1) return formatBase(quantity, plural);
  return describeBaseQuantity(
    quantity,
    units.map((u) => ({ code: u.label, label: u.label, baseUnitsPerUnit: u.baseUnitsPerUnit })),
  );
}

export function productTitle(p: { brandName: string; strength: string }): string {
  return [p.brandName, p.strength].filter(Boolean).join(' ');
}

const datePart = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

/** "21 Oct 2026, 3:43 AM" in Pakistan time, matching the top bar clock. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${datePart.format(d)}, ${formatKarachiTime(d)}`;
}

export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}
