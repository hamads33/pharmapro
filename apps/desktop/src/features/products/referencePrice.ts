import type { ReferenceMedicine } from '@pharmapro/contracts';
import { DISPLAY_TIME_ZONE } from '@pharmapro/domain';

const businessDate = new Intl.DateTimeFormat('sv-SE', { timeZone: DISPLAY_TIME_ZONE });

/** Only an unambiguous DRAP observation for one exact pack can be offered as a price. */
export function latestPackPrice(
  prices: ReferenceMedicine['prices'],
  packId: string,
  today = businessDate.format(new Date()),
) {
  let effectiveDate = '';
  const amounts = new Set<unknown>();
  for (const row of prices) {
    if (row['pack_id'] !== packId || row['price_type'] !== 'drap_published_retail') continue;
    const date = row['effective_date'];
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const parsed = Date.parse(date);
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date)
      return null;
    if (date > today || date < effectiveDate) continue;
    if (date > effectiveDate) {
      effectiveDate = date;
      amounts.clear();
    }
    // A newer incomplete observation must never cause fallback to an older price.
    const onePack = row['price_basis'] === 'listed_pack' && row['basis_quantity'] === '1';
    amounts.add(onePack && row['currency'] === 'PKR' ? row['amount_paisa'] : null);
  }
  if (amounts.size !== 1) return null;
  const [amountPaisa] = amounts;
  if (typeof amountPaisa !== 'number' || !Number.isSafeInteger(amountPaisa) || amountPaisa <= 0)
    return null;
  return { amountPaisa, effectiveDate };
}
