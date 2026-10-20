import { describe, expect, it } from 'vitest';
import {
  classifyBarcode,
  GS1_GROUP_SEPARATOR,
  isLikelyScannerBurst,
  isValidGtinCheckDigit,
  looksLikeBarcode,
} from './barcode';

describe('barcode classification', () => {
  it('validates GTIN check digits', () => {
    expect(isValidGtinCheckDigit('4006381333931')).toBe(true); // EAN-13
    expect(isValidGtinCheckDigit('4006381333932')).toBe(false);
    expect(isValidGtinCheckDigit('96385074')).toBe(true); // EAN-8
    expect(isValidGtinCheckDigit('036000291452')).toBe(true); // UPC-A
    expect(isValidGtinCheckDigit('12345')).toBe(false);
  });

  it('classifies common 1D symbologies', () => {
    expect(classifyBarcode('4006381333931')).toEqual({
      raw: '4006381333931',
      kind: 'EAN-13',
      checkDigitValid: true,
    });
    expect(classifyBarcode(' 96385074 ').kind).toBe('EAN-8');
    expect(classifyBarcode('036000291452').kind).toBe('UPC-A');
    expect(classifyBarcode('panadol').kind).toBe('UNKNOWN');
  });

  it('recognises GS1 element strings without parsing them (deferred D-04)', () => {
    expect(classifyBarcode(`010123456789012817261231${GS1_GROUP_SEPARATOR}10ABC`).kind).toBe(
      'GS1-ELEMENT-STRING',
    );
    expect(classifyBarcode('(01)01234567890128').kind).toBe('GS1-ELEMENT-STRING');
  });

  it('separates barcode-like input from name search', () => {
    expect(looksLikeBarcode('8964000012345')).toBe(true);
    expect(looksLikeBarcode('1234567')).toBe(true);
    expect(looksLikeBarcode('panadol 500')).toBe(false);
  });
});

describe('scanner burst detection', () => {
  it('treats fast uniform bursts as scans', () => {
    expect(isLikelyScannerBurst([0, 10, 20, 30, 40, 50, 60, 70])).toBe(true);
  });

  it('treats human typing or short input as manual', () => {
    expect(isLikelyScannerBurst([0, 120, 260, 400, 520, 640])).toBe(false);
    expect(isLikelyScannerBurst([0, 5, 10])).toBe(false);
    expect(isLikelyScannerBurst([0, 10, 20, 300, 310, 320, 330])).toBe(false);
  });
});
