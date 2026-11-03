/**
 * Highnoon Laboratories product pages (manufacturer's own site) as SECONDARY field evidence.
 * Field-level, token-level checks only: a matching "40mg" corroborates that strength token, not
 * the whole formula or the medicine. Pack text is compared numerically ("2 x 7's" = 14) without
 * inferring blisters or strips. Brand matching is exact on the normalised brand; anything else is
 * reported as unresolved for review.
 */
export interface MakerPage {
  url: string;
  title: string;
  composition: string;
  presentation: string;
}

const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");

export function parseMakerPage(url: string, html: string): MakerPage | null {
  const clean = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  const lines = decode(clean.replace(/<[^>]+>/g, '\n'))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const title = decode(
    (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] ?? '').replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
  const c = at(/^composition:?$/i);
  const p = at(/^presentation:?$/i);
  if (c < 0 && p < 0) return null;
  const headings =
    /^(presentation|indications?|dosage|contra-?indications?|side effects|warnings|storage|description|pharmacology)\b/i;
  const block = (from: number) => {
    const out: string[] = [];
    for (let i = from + 1; i < lines.length && out.length < 12; i++) {
      if (headings.test(lines[i]!) || /^composition:?$/i.test(lines[i]!)) break;
      out.push(lines[i]!);
    }
    return out.join(' ');
  };
  return { url, title, composition: c >= 0 ? block(c) : '', presentation: p >= 0 ? block(p) : '' };
}

export const tokens = (s: string | null) =>
  new Set(
    [...(s ?? '').toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|iu|%)/g)].map(
      (m) => `${Number(m[1])}${m[2]}`,
    ),
  );

/** Numeric pack counts stated in presentation text: "2 x 7's" → 14, "10's" → 10. */
export function packCounts(s: string): number[] {
  const out = new Set<number>();
  for (const m of s.matchAll(/(\d+)\s*[x×]\s*(\d+)/gi)) out.add(Number(m[1]) * Number(m[2]));
  // Standalone counts only: "7's" inside "2 x 7's" is not a separate 7-unit pack.
  const rest = s.replace(/(\d+)\s*[x×]\s*(\d+)\s*['’]?s?/gi, ' ');
  for (const m of rest.matchAll(/\b(\d+)\s*['’]s\b/gi)) out.add(Number(m[1]));
  return [...out];
}

export const brandKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')[0] ?? '';

export interface FieldCheck {
  medicineId: string;
  packId: string | null;
  field: 'strength_token' | 'pack_total_units';
  status: 'corroborated' | 'conflict' | 'unresolved';
  existingValue: unknown;
  observedValue: unknown;
  sourceUrl: string;
  reason: string;
}

export function checkAgainst(
  page: MakerPage,
  med: {
    id: string;
    strength: string | null;
    packs: Array<{ id: string; totalUnits: string | null }>;
  },
): FieldCheck[] {
  const out: FieldCheck[] = [];
  const seen = tokens(page.composition);
  const own = [...tokens(med.strength)];
  if (own.length && seen.size) {
    const hit = own.every((t) => seen.has(t));
    out.push({
      medicineId: med.id,
      packId: null,
      field: 'strength_token',
      status: hit ? 'corroborated' : 'conflict',
      existingValue: med.strength,
      observedValue: [...seen],
      sourceUrl: page.url,
      reason: hit
        ? 'Exact quantity/unit token appears in the manufacturer composition (token level only; does not verify the full formula).'
        : 'Manufacturer composition for this brand lists other strengths; may be a presentation not on the site, or a data error — review.',
    });
  }
  const counts = packCounts(page.presentation);
  for (const p of med.packs) {
    const total = p.totalUnits && /^\d+$/.test(p.totalUnits) ? Number(p.totalUnits) : null;
    if (total === null || counts.length === 0) continue;
    out.push({
      medicineId: med.id,
      packId: p.id,
      field: 'pack_total_units',
      status: counts.includes(total) ? 'corroborated' : 'unresolved',
      existingValue: total,
      observedValue: counts,
      sourceUrl: page.url,
      reason: counts.includes(total)
        ? 'Manufacturer presentation states the same total unit count (no strip/blister structure inferred).'
        : 'Manufacturer presentation lists other pack sizes; an omitted pack is not proof of error.',
    });
  }
  return out;
}
