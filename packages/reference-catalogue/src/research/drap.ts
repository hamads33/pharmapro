/**
 * Parser for DRAP's public price index (https://e.dra.gov.pk/public/price). Pure function over
 * one page of HTML; values are transcribed as published (no normalisation beyond whitespace and
 * HTML entities). Money becomes integer paisa; registration numbers stay text.
 */
export interface DrapRow {
  productName: string;
  composition: string | null;
  registrationNumber: string | null;
  manufacturer: string | null;
  licence: string | null;
  category: string | null;
  packSize: string | null;
  pricePaisa: number | null;
  effectiveDate: string | null; // YYYY-MM-DD
}

const ENT: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#039': "'",
  apos: "'",
  nbsp: ' ',
};
const text = (s: string | undefined) =>
  s === undefined
    ? null
    : s
        .replace(/<[^>]*>/g, ' ')
        .replace(
          /&(#\d+|#x[0-9a-f]+|\w+);/gi,
          (m, e: string) =>
            ENT[e.toLowerCase()] ??
            (e.startsWith('#x')
              ? String.fromCodePoint(parseInt(e.slice(2), 16))
              : e.startsWith('#')
                ? String.fromCodePoint(Number(e.slice(1)))
                : m),
        )
        .replace(/\s+/g, ' ')
        .trim() || null;
const MONTHS: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export function parseDrapDate(s: string | null): string | null {
  const m = s?.match(/^(\d{1,2}) (\w{3}),? (\d{4})$/);
  if (!m) return null;
  const mm = MONTHS[m[2]!.toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1]!.padStart(2, '0')}` : null;
}
export function rupeesToPaisa(s: string | null): number | null {
  if (!s) return null;
  const c = s.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(c)) return null;
  const [r, p = ''] = c.split('.');
  return Number(r) * 100 + Number(p.padEnd(2, '0'));
}

export function parseDrapPage(html: string): { rows: DrapRow[]; maxPage: number | null } {
  const pages = [...html.matchAll(/[?&]page=(\d+)/g)].map((m) => Number(m[1]));
  const body = html.slice(html.indexOf('<tbody'));
  const trs = body.split(/<tr\b[^>]*hover:bg-emerald-50[^>]*>/).slice(1);
  const rows: DrapRow[] = [];
  for (const tr of trs) {
    const tds = tr
      .split(/<td\b/)
      .slice(1)
      .map((t) => t.slice(t.indexOf('>') + 1).split('</td>')[0]!);
    if (tds.length < 6) continue;
    const divs = (s: string) =>
      [...s.matchAll(/<div[^>]*class="[^"]*text-sm[^"]*"[^>]*>([\s\S]*?)<\/div>/g)].map((m) =>
        text(m[1]),
      );
    const name = divs(tds[0]!);
    const maker = divs(tds[2]!);
    const priceSpans = [...tds[5]!.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]!.trim());
    rows.push({
      productName: name[0] ?? '',
      composition: name[1] ?? null,
      registrationNumber: text(tds[1]),
      manufacturer: maker[0] ?? null,
      licence: maker[1] ?? null,
      category: text(tds[3]),
      packSize: text(tds[4]),
      pricePaisa: rupeesToPaisa(priceSpans[priceSpans.length - 1] ?? null),
      effectiveDate: parseDrapDate(text(tds[6])),
    });
  }
  return { rows, maxPage: pages.length ? Math.max(...pages) : null };
}
