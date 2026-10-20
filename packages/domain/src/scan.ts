import { isValidGtinCheckDigit } from './barcode';
import { isValidIsoDate } from './expiry';
import type { IsoDate } from './expiry';

/**
 * Scanner input adapter (BAR-01, BAR-04, BAR-05). Pure and deterministic: turns exactly what a
 * keyboard-wedge scanner typed into a structured result, or refuses it with a reason.
 *
 * Supported:
 *  - 1D retail codes (EAN-13, EAN-8, UPC-A, GTIN-14) and other plain codes (looked up verbatim)
 *  - GS1 element strings from 2D DataMatrix / GS1-128, with or without a symbology identifier
 *    (]d2, ]C1, ]Q3, ]e0), FNC1 transmitted as ASCII 29 (GS), or the human-readable "(01)…" form
 *
 * Never guesses: unknown AIs, bad check digits, invalid dates, over-long fields, duplicated AIs
 * with different values and variable fields that may have swallowed a missing separator are all
 * refused (`kind: 'invalid'`).
 */
export const GS = '\u001d';

export type LinearSymbology = 'EAN-13' | 'EAN-8' | 'UPC-A' | 'GTIN-14' | 'OTHER';

export type ScanResult =
  | {
      kind: 'linear';
      raw: string;
      /** Code as scanned (trimmed): used for an exact catalog match first. */
      code: string;
      symbology: LinearSymbology;
      /** 14-digit GTIN when the code is a GTIN with a valid check digit, else null. */
      gtin14: string | null;
    }
  | {
      kind: 'gs1';
      raw: string;
      gtin14: string;
      /** AI 17, as an ISO date (DD=00 means end of month). */
      expiry: IsoDate | null;
      /** AI 10 */
      batch: string | null;
      /** AI 21 */
      serial: string | null;
      /** Every AI found, e.g. { "01": "...", "17": "...", "10": "..." } */
      elements: Record<string, string>;
    }
  | { kind: 'invalid'; raw: string; reason: string };

interface AiSpec {
  /** Fixed data length, or undefined for variable length */
  fixed?: number;
  max: number;
  numeric?: boolean;
  date?: boolean;
}

/** The AIs found on medicine packs. Anything else is refused rather than guessed. */
const AIS: Record<string, AiSpec> = {
  '00': { fixed: 18, max: 18, numeric: true },
  '01': { fixed: 14, max: 14, numeric: true },
  '02': { fixed: 14, max: 14, numeric: true },
  '10': { max: 20 },
  '11': { fixed: 6, max: 6, numeric: true, date: true },
  '13': { fixed: 6, max: 6, numeric: true, date: true },
  '15': { fixed: 6, max: 6, numeric: true, date: true },
  '16': { fixed: 6, max: 6, numeric: true, date: true },
  '17': { fixed: 6, max: 6, numeric: true, date: true },
  '21': { max: 20 },
  '30': { max: 8, numeric: true },
  '240': { max: 30 },
  '241': { max: 30 },
  '710': { max: 20 },
  '711': { max: 20 },
  '712': { max: 20 },
  '713': { max: 20 },
  '714': { max: 20 },
  '715': { max: 20 },
};

const SYMBOLOGY_PREFIX = /^\](d2|C1|Q3|e0|d1)/;
/** GS1 AI encodable character set 82 (printable ASCII subset). */
const CSET82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]+$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** GS1 YYMMDD → ISO date. DD "00" means the last day of the month. */
export function gs1DateToIso(yymmdd: string): IsoDate | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const year = 2000 + Number(yymmdd.slice(0, 2));
  const month = Number(yymmdd.slice(2, 4));
  let day = Number(yymmdd.slice(4, 6));
  if (month < 1 || month > 12) return null;
  if (day === 0) day = daysInMonth(year, month);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

function readAi(data: string, pos: number): string | null {
  for (const len of [2, 3]) {
    const ai = data.slice(pos, pos + len);
    if (AIS[ai]) return ai;
  }
  return null;
}

function parseElementString(data: string, hadSeparator: boolean): Record<string, string> | string {
  const elements: Record<string, string> = {};
  let pos = 0;
  while (pos < data.length) {
    if (data[pos] === GS) {
      pos += 1;
      continue;
    }
    const ai = readAi(data, pos);
    if (!ai)
      return `Unsupported or unknown GS1 application identifier at "${data.slice(pos, pos + 4)}"`;
    const spec = AIS[ai]!;
    pos += ai.length;
    let value: string;
    if (spec.fixed !== undefined) {
      value = data.slice(pos, pos + spec.fixed);
      if (value.length !== spec.fixed || value.includes(GS))
        return `GS1 field (${ai}) is too short`;
      pos += spec.fixed;
    } else {
      const end = data.indexOf(GS, pos);
      value = end === -1 ? data.slice(pos) : data.slice(pos, end);
      pos = end === -1 ? data.length : end + 1;
      if (value.length === 0) return `GS1 field (${ai}) is empty`;
      if (value.length > spec.max)
        return `GS1 field (${ai}) is longer than ${spec.max} characters — a group separator is probably missing`;
      // Without any separator in the scan we cannot tell "10ABC21XYZ" (batch ABC, serial XYZ)
      // from batch "ABC21XYZ". Refuse instead of guessing (scanner must transmit GS, see W-19/W-20).
      if (
        !hadSeparator &&
        (ai === '10' || ai === '21') &&
        /(10|17|21)[!-~]{2,}/.test(value.slice(1))
      ) {
        return 'Ambiguous GS1 data: the scanner did not send group separators between fields';
      }
    }
    if (spec.numeric && !/^\d+$/.test(value)) return `GS1 field (${ai}) must be numeric`;
    if (!spec.numeric && !CSET82.test(value))
      return `GS1 field (${ai}) contains characters that are not allowed`;
    if (spec.date && !gs1DateToIso(value)) return `GS1 date field (${ai}) is not a valid date`;
    if (elements[ai] !== undefined && elements[ai] !== value)
      return `GS1 field (${ai}) appears twice with different values`;
    elements[ai] = value;
  }
  return elements;
}

function parseBracketed(data: string): Record<string, string> | string {
  const elements: Record<string, string> = {};
  const re = /\((\d{2,4})\)([^(]*)/gy;
  let consumed = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(data))) {
    consumed = re.lastIndex;
    const ai = m[1]!;
    const value = m[2]!;
    const spec = AIS[ai];
    if (!spec) return `Unsupported or unknown GS1 application identifier (${ai})`;
    if (
      spec.fixed !== undefined
        ? value.length !== spec.fixed
        : value.length === 0 || value.length > spec.max
    )
      return `GS1 field (${ai}) has the wrong length`;
    if (spec.numeric && !/^\d+$/.test(value)) return `GS1 field (${ai}) must be numeric`;
    if (!spec.numeric && !CSET82.test(value))
      return `GS1 field (${ai}) contains characters that are not allowed`;
    if (spec.date && !gs1DateToIso(value)) return `GS1 date field (${ai}) is not a valid date`;
    if (elements[ai] !== undefined && elements[ai] !== value)
      return `GS1 field (${ai}) appears twice with different values`;
    elements[ai] = value;
  }
  if (consumed !== data.length) return 'Unreadable GS1 text';
  return elements;
}

function linearResult(raw: string, code: string): ScanResult {
  if (/^\d{8}$|^\d{12,14}$/.test(code)) {
    const valid = isValidGtinCheckDigit(code);
    const symbology: LinearSymbology =
      code.length === 8
        ? 'EAN-8'
        : code.length === 12
          ? 'UPC-A'
          : code.length === 13
            ? 'EAN-13'
            : 'GTIN-14';
    return { kind: 'linear', raw, code, symbology, gtin14: valid ? code.padStart(14, '0') : null };
  }
  return { kind: 'linear', raw, code, symbology: 'OTHER', gtin14: null };
}

export function parseScan(input: string): ScanResult {
  const raw = input;
  // Scanners end with Enter (handled by the UI) and sometimes CR/LF/space padding.
  let data = input.replace(/[\r\n]+$/g, '').trim();
  if (!data) return { kind: 'invalid', raw, reason: 'Nothing was scanned' };

  const prefixed = SYMBOLOGY_PREFIX.test(data);
  if (prefixed) data = data.replace(SYMBOLOGY_PREFIX, '');
  const bracketed = data.startsWith('(');
  const hasGs = data.includes(GS);
  // An unprefixed long numeric string starting with AI 01 + 14 digits is treated as GS1 only if it
  // parses completely and the GTIN check digit is valid; otherwise it is a plain code.
  const looksGs1 = prefixed || bracketed || hasGs || (/^01\d{14}./.test(data) && data.length > 16);
  if (!looksGs1) return linearResult(raw, data);

  if (data.startsWith(GS)) data = data.slice(1); // FNC1 in first position
  const parsed = bracketed ? parseBracketed(data) : parseElementString(data, hasGs);
  if (typeof parsed === 'string') {
    // A plain numeric code that merely starts with "01" is not GS1 unless marked as such.
    if (!prefixed && !bracketed && !hasGs && /^\d+$/.test(data)) return linearResult(raw, data);
    return { kind: 'invalid', raw, reason: parsed };
  }
  const gtin = parsed['01'] ?? parsed['02'];
  if (!gtin)
    return { kind: 'invalid', raw, reason: 'GS1 code has no product number (GTIN, AI 01)' };
  if (!isValidGtinCheckDigit(gtin))
    return { kind: 'invalid', raw, reason: 'GTIN check digit is wrong — rescan the pack' };
  return {
    kind: 'gs1',
    raw,
    gtin14: gtin,
    expiry: parsed['17'] ? gs1DateToIso(parsed['17']) : null,
    batch: parsed['10'] ?? null,
    serial: parsed['21'] ?? null,
    elements: parsed,
  };
}

/**
 * Catalog spellings of one GTIN: the 14-digit form and the shorter forms it is padded from
 * (EAN-13, UPC-A, EAN-8). Used to match a GS1 GTIN to barcodes stored as printed.
 */
export function gtinLookupForms(gtin14: string): string[] {
  const forms = [gtin14];
  if (gtin14.startsWith('0')) forms.push(gtin14.slice(1));
  if (gtin14.startsWith('00')) forms.push(gtin14.slice(2));
  if (gtin14.startsWith('000000')) forms.push(gtin14.slice(6));
  return forms;
}
