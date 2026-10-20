/**
 * Barcode input boundary (PRD §3.5). This module only classifies and validates what a
 * keyboard-wedge scanner typed. GS1 DataMatrix element parsing is deliberately NOT
 * implemented: payload handling depends on scanner/compliance decisions D-03/D-04.
 */
export type BarcodeKind = 'EAN-13' | 'EAN-8' | 'UPC-A' | 'GS1-ELEMENT-STRING' | 'UNKNOWN';

export interface ClassifiedBarcode {
  raw: string;
  kind: BarcodeKind;
  /** True only when a GTIN check digit was verified. */
  checkDigitValid: boolean;
}

/** ASCII Group Separator, used by GS1 DataMatrix scanners to terminate variable fields. */
export const GS1_GROUP_SEPARATOR = '\u001d';

export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(digits)) return false;
  const body = digits.slice(0, -1);
  const check = Number(digits.at(-1));
  let sum = 0;
  // Weights alternate 3,1,3... starting from the rightmost body digit.
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body[body.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === check;
}

export function classifyBarcode(input: string): ClassifiedBarcode {
  const raw = input.trim();
  if (raw.includes(GS1_GROUP_SEPARATOR) || /^(\]d2|\]C1)/.test(raw) || /^\(01\)/.test(raw)) {
    return { raw, kind: 'GS1-ELEMENT-STRING', checkDigitValid: false };
  }
  if (/^\d{13}$/.test(raw))
    return { raw, kind: 'EAN-13', checkDigitValid: isValidGtinCheckDigit(raw) };
  if (/^\d{12}$/.test(raw))
    return { raw, kind: 'UPC-A', checkDigitValid: isValidGtinCheckDigit(raw) };
  if (/^\d{8}$/.test(raw))
    return { raw, kind: 'EAN-8', checkDigitValid: isValidGtinCheckDigit(raw) };
  return { raw, kind: 'UNKNOWN', checkDigitValid: false };
}

/** Heuristic: input that should be treated as a barcode lookup rather than a name search. */
export function looksLikeBarcode(input: string): boolean {
  const { kind } = classifyBarcode(input);
  return kind !== 'UNKNOWN' || /^\d{6,}$/.test(input.trim());
}

/**
 * Extension point for 2D/GS1 payloads (BAR-05). No implementation ships in M0; a parser
 * will be added once the scanner model and DRAP retailer workflow are confirmed.
 */
export interface Gs1Payload {
  gtin?: string;
  expiry?: string;
  batch?: string;
  serial?: string;
  rawElements: Record<string, string>;
}

export interface Gs1Parser {
  parse(raw: string): Gs1Payload;
}

/**
 * Distinguishes a keyboard-wedge scanner burst from human typing by inter-key timing.
 * Pure and deterministic: callers pass keystroke timestamps. Thresholds are placeholders
 * until measured with the purchased scanner (D-04).
 */
export interface ScanDetectorOptions {
  maxInterKeyMs: number;
  minLength: number;
}

export const DEFAULT_SCAN_DETECTOR: ScanDetectorOptions = { maxInterKeyMs: 35, minLength: 6 };

export function isLikelyScannerBurst(
  timestampsMs: readonly number[],
  options: ScanDetectorOptions = DEFAULT_SCAN_DETECTOR,
): boolean {
  if (timestampsMs.length < options.minLength) return false;
  for (let i = 1; i < timestampsMs.length; i += 1) {
    const gap = (timestampsMs[i] ?? 0) - (timestampsMs[i - 1] ?? 0);
    if (gap < 0 || gap > options.maxInterKeyMs) return false;
  }
  return true;
}
