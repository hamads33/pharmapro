/**
 * Display-only cleanup of medicine names as they arrive from imported pharmacy databases and
 * price lists ("*AUGMENTIN 625MG TAB 2X6"). Never used to change stored data: screens, the bill
 * and the receipt show `displayName(raw)`, while search, barcodes and records keep the original.
 *
 *  - a leading "*" (a common "favourite"/import marker) is removed;
 *  - an ALL CAPS name becomes Title Case, keeping units and strengths correct
 *    (625 mg, 120 mg/5 ml, 100 mcg, 10 ml, 100 IU, DS, SR, HCl, Vitamin D3);
 *  - a pack size inside the name ("2X6", "3 x 10's", "14S", "(1X50)") is split out as `pack`
 *    ("2×6", "3×10", "14's", "1×50") so it can be shown as muted text.
 * A name that already uses mixed case keeps its own capitalisation.
 */
export interface DisplayName {
  name: string;
  pack: string | null;
}

const UNITS: Record<string, string> = {
  MG: 'mg',
  MCG: 'mcg',
  UG: 'mcg',
  G: 'g',
  GM: 'g',
  KG: 'kg',
  ML: 'ml',
  L: 'L',
  IU: 'IU',
  MIU: 'MIU',
  MMOL: 'mmol',
  MEQ: 'mEq',
  CM: 'cm',
  '%': '%',
};
/** Tokens kept upper case (release types, vitamins, common abbreviations). */
const UPPER = new Set([
  'DS',
  'IU',
  'SR',
  'XR',
  'CR',
  'ER',
  'MR',
  'XL',
  'LA',
  'ES',
  'EC',
  'DR',
  'OD',
  'BD',
  'HC',
  'D',
  'D2',
  'D3',
  'B',
  'B1',
  'B2',
  'B6',
  'B12',
  'C',
  'E',
  'K',
  'Z',
  'II',
  'III',
  'IV',
  'ORS',
  'ENT',
  'BP',
  'USP',
  'NS',
  'DNS',
  'RL',
  'IM',
  'IV',
  'SC',
  'PH',
  'Q10',
  'COQ10',
]);
const SPECIAL: Record<string, string> = { HCL: 'HCl', COQ10: 'CoQ10', PLUS: 'Plus' };

const PACK = [
  // (1X50) / 3 x 10's / 2X6 / 20×10
  /\(?\b(\d{1,3})\s*[xX×]\s*(\d{1,4})(?:\s*'?\s*[sS])?\b\)?/,
  // 14S / 30's / 10'S / (20's pack)
  /\(?\b(\d{1,4})\s*'\s*[sS]\b(?:\s+pack)?\)?|\b(\d{1,4})[sS]\b/,
];

function isAllCaps(s: string): boolean {
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length > 0.8;
}

function caseWord(w: string): string {
  if (!w) return w;
  const up = w.toUpperCase();
  if (SPECIAL[up]) return SPECIAL[up]!;
  if (UPPER.has(up)) return up;
  if (UNITS[up]) return UNITS[up]!;
  // 625MG, 0.5ML, 100IU, 10ML
  const m = /^(\d+(?:[.,]\d+)?)([A-Z%]+)$/i.exec(w);
  if (m) {
    const unit = m[2]!.toUpperCase();
    // "625 mg", "120 ml", "100 IU"; "%" stays attached ("0.1%").
    const u = UNITS[unit] ?? (UPPER.has(unit) ? unit : m[2]!.toLowerCase());
    return unit === '%' ? m[1]! + u : `${m[1]!} ${u}`;
  }
  if (/\d/.test(w)) return w; // codes such as 30/70 stay as written
  return up.charAt(0) + up.slice(1).toLowerCase();
}

function titleCase(s: string): string {
  // Split on separators but keep them: spaces, '/', '-', '+', '(', ')', ','.
  return s
    .split(/([\s/+\-(),]+)/)
    .map((part, i) => (i % 2 === 1 ? part : caseWord(part)))
    .join('');
}

export function displayName(raw: string): DisplayName {
  let s = (raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[*\s]+/, '');
  let pack: string | null = null;
  const x = PACK[0]!.exec(s);
  if (x) {
    pack = `${x[1]}×${x[2]}`;
    s = s.slice(0, x.index) + s.slice(x.index + x[0].length);
  } else {
    const n = PACK[1]!.exec(s);
    if (n) {
      pack = `${n[1] ?? n[2]}'s`;
      s = s.slice(0, n.index) + s.slice(n.index + n[0].length);
    }
  }
  s = s
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,)])/g, '$1')
    .trim();
  if (isAllCaps(s)) s = titleCase(s);
  return { name: s || (raw ?? '').trim(), pack };
}

/** One-line text form ("Augmentin 625mg Tab · 2×6"), for receipts, tooltips and labels. */
export function displayNameText(raw: string): string {
  const d = displayName(raw);
  return d.pack ? `${d.name} · ${d.pack}` : d.name;
}
