import { describe, expect, it } from 'vitest';
import { GS, gs1DateToIso, gtinLookupForms, parseScan } from './scan';

// Valid GTIN-14 for EAN-13 4006381333931 → 04006381333931
const GTIN = '04006381333931';

describe('1D codes', () => {
  it('classifies EAN-13 / EAN-8 / UPC-A and builds the GTIN-14 only with a valid check digit', () => {
    expect(parseScan('4006381333931')).toEqual({
      kind: 'linear',
      raw: '4006381333931',
      code: '4006381333931',
      symbology: 'EAN-13',
      gtin14: GTIN,
    });
    expect(parseScan('96385074')).toMatchObject({ symbology: 'EAN-8', gtin14: '00000096385074' });
    expect(parseScan('036000291452')).toMatchObject({
      symbology: 'UPC-A',
      gtin14: '00036000291452',
    });
    expect(parseScan('4006381333932')).toMatchObject({
      kind: 'linear',
      symbology: 'EAN-13',
      gtin14: null,
    });
  });

  it('keeps other codes verbatim and strips scanner CR/LF', () => {
    expect(parseScan('INT-0042\r\n')).toMatchObject({
      kind: 'linear',
      code: 'INT-0042',
      symbology: 'OTHER',
    });
    expect(parseScan('   ')).toMatchObject({ kind: 'invalid' });
  });

  it('treats a plain numeric code starting with 01 as plain when it is not a full GS1 string', () => {
    expect(parseScan('0123456789')).toMatchObject({ kind: 'linear', symbology: 'OTHER' });
  });
});

describe('GS1 element strings (2D DataMatrix / GS1-128)', () => {
  it('parses GTIN, expiry, batch and serial with group separators and symbology prefix', () => {
    const r = parseScan(`]d201${GTIN}17271231` + `10ABC123${GS}21SN0001`);
    expect(r).toEqual({
      kind: 'gs1',
      raw: `]d201${GTIN}1727123110ABC123${GS}21SN0001`,
      gtin14: GTIN,
      expiry: '2027-12-31',
      batch: 'ABC123',
      serial: 'SN0001',
      elements: { '01': GTIN, '17': '271231', '10': 'ABC123', '21': 'SN0001' },
    });
  });

  it('accepts any field order and a leading FNC1/GS', () => {
    const r = parseScan(`${GS}21XYZ9${GS}10LOT-7${GS}01${GTIN}17280600`);
    expect(r).toMatchObject({ kind: 'gs1', serial: 'XYZ9', batch: 'LOT-7', expiry: '2028-06-30' });
  });

  it('parses the human-readable bracket form', () => {
    expect(parseScan(`(01)${GTIN}(17)270131(10)B1(21)S1`)).toMatchObject({
      kind: 'gs1',
      expiry: '2027-01-31',
      batch: 'B1',
      serial: 'S1',
    });
  });

  it('accepts an unprefixed GS1 string only if it parses fully with a valid GTIN', () => {
    expect(parseScan(`01${GTIN}17271231`)).toMatchObject({
      kind: 'gs1',
      expiry: '2027-12-31',
      batch: null,
      serial: null,
    });
  });

  it('maps day 00 to the end of the month and rejects impossible dates', () => {
    expect(gs1DateToIso('280200')).toBe('2028-02-29');
    expect(gs1DateToIso('271331')).toBeNull();
    expect(parseScan(`]d201${GTIN}17271340`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/not a valid date/),
    });
  });

  it('refuses a wrong GTIN check digit', () => {
    expect(parseScan(`]d20104006381333932`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/check digit/),
    });
  });

  it('refuses unknown AIs instead of guessing', () => {
    expect(parseScan(`]d201${GTIN}99ABC`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/unknown GS1/),
    });
  });

  it('refuses a variable field that probably swallowed a missing separator', () => {
    // No GS at all: "10ABC21XYZ" could be batch ABC + serial XYZ, or batch "ABC21XYZ".
    expect(parseScan(`]d201${GTIN}1727123110ABC21XYZ`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/group separators/),
    });
    // Over-long batch caused by a missing separator
    expect(parseScan(`]d201${GTIN}10${'A'.repeat(25)}`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/longer than 20/),
    });
  });

  it('refuses the same AI twice with different values (conflicting batch data)', () => {
    expect(parseScan(`]d201${GTIN}10B1${GS}21S${GS}10B2`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/appears twice/),
    });
    expect(parseScan(`]d201${GTIN}10B1${GS}10B1`)).toMatchObject({ kind: 'gs1', batch: 'B1' });
  });

  it('refuses GS1 data without a product number, truncated fixed fields and bad characters', () => {
    expect(parseScan(`]d21727123110B1`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/no product number/),
    });
    expect(parseScan(`]d2010400638`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/too short/),
    });
    expect(parseScan(`]d201${GTIN}10B 1`)).toMatchObject({
      kind: 'invalid',
      reason: expect.stringMatching(/not allowed/),
    });
  });
});

describe('GTIN lookup forms', () => {
  it('lists the 14/13/12/8-digit spellings', () => {
    expect(gtinLookupForms(GTIN)).toEqual([GTIN, '4006381333931']);
    expect(gtinLookupForms('00036000291452')).toEqual([
      '00036000291452',
      '0036000291452',
      '036000291452',
    ]);
    expect(gtinLookupForms('00000096385074')).toEqual([
      '00000096385074',
      '0000096385074',
      '000096385074',
      '96385074',
    ]);
  });
});
