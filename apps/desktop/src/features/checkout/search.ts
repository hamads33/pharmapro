import { looksLikeBarcode } from '@pharmapro/domain';
import type { PreviewMedicine } from './previewCatalog';

export type SearchOutcome =
  | { kind: 'idle' }
  | { kind: 'results'; items: PreviewMedicine[] }
  | { kind: 'no_results'; query: string }
  | { kind: 'barcode_match'; medicine: PreviewMedicine; unitCode: string; code: string }
  | { kind: 'barcode_unknown'; code: string };

const normalise = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Ranks name/generic/barcode matches. Exact barcode matches are reported separately (scan path). */
export function searchCatalog(
  catalog: readonly PreviewMedicine[],
  rawQuery: string,
  limit = 30,
): SearchOutcome {
  const query = normalise(rawQuery);
  if (!query) return { kind: 'idle' };

  const digits = query.replace(/\s/g, '');
  if (/^\d+$/.test(digits)) {
    for (const medicine of catalog) {
      const hit = medicine.barcodes.find((b) => b.code === digits);
      if (hit) return { kind: 'barcode_match', medicine, unitCode: hit.unitCode, code: digits };
    }
    if (looksLikeBarcode(digits)) return { kind: 'barcode_unknown', code: digits };
  }

  const terms = query.split(' ');
  const scored: Array<{ m: PreviewMedicine; score: number }> = [];
  for (const m of catalog) {
    const brand = normalise(`${m.brand} ${m.strength}`);
    const generic = normalise(m.generic ?? '');
    const haystack = `${brand} ${generic} ${normalise(m.dosageForm)} ${m.barcodes.map((b) => b.code).join(' ')}`;
    if (!terms.every((t) => haystack.includes(t))) continue;
    let score = 0;
    if (brand.startsWith(query)) score += 100;
    else if (brand.includes(query)) score += 60;
    if (generic.startsWith(query)) score += 40;
    else if (generic.includes(query)) score += 20;
    if (m.eligibleBaseQuantity > 0) score += 5;
    scored.push({ m, score });
  }
  scored.sort((a, b) => b.score - a.score || a.m.brand.localeCompare(b.m.brand));
  if (scored.length === 0) return { kind: 'no_results', query: rawQuery.trim() };
  return { kind: 'results', items: scored.slice(0, limit).map((s) => s.m) };
}
