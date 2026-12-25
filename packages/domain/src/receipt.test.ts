import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECEIPT_DESIGN,
  receiptQrText,
  DEFAULT_RECEIPT_FORMAT,
  formatReceiptDateTime,
  receiptContentWidthMm,
  receiptHtml,
  returnReceiptHtml,
  sampleReceiptData,
  validateReceiptFormat,
} from './receipt';
import type { ReceiptData } from './receipt';

const pharmacy = {
  name: 'Shifa Pharmacy & <Clinic>',
  addressLines: ['12 Main Boulevard', 'Lahore'],
  phone: '0300-1234567',
  licenceNo: 'DSL-123',
  footer: 'Thank you.\nPlease check your medicines before leaving.',
};
const sale = (overrides: Partial<ReceiptData> = {}): ReceiptData => ({
  ...sampleReceiptData(pharmacy, '2026-10-21T05:05:00Z', 'Ayesha'),
  receiptNumber: '7C54-000123',
  copy: { kind: 'original' },
  ...overrides,
});
const text = (html: string) =>
  html
    .replace(/<style>[\s\S]*<\/style>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('80 mm receipt (PRT-02)', () => {
  for (const layout of ['classic', 'standard'] as const) {
    it('uses a walk-in label only for unnamed customers in ' + layout, () => {
      const fmt = { ...DEFAULT_RECEIPT_FORMAT, design: { ...DEFAULT_RECEIPT_DESIGN, layout } };
      for (const customerName of [null, '', '   ']) {
        expect(text(receiptHtml(sale({ customerName }), fmt))).toContain('Walk-in Customer');
      }
      const named = text(receiptHtml(sale({ customerName: '  Ali & Sons  ' }), fmt));
      expect(named).toContain('Ali &amp; Sons');
      expect(named).not.toContain('Walk-in Customer');
    });
    it('prints uppercase descriptions and packs in ' + layout, () => {
      const data = sale();
      const item = {
        ...data.items[0]!,
        description: 'cotton rolls 100 g / sterile gauze 10 cm / Dettol 250 mL / vitamin C 500 mg',
        unitLabel: 'small pack',
      };
      const output = text(
        receiptHtml(
          { ...data, items: [item] },
          { ...DEFAULT_RECEIPT_FORMAT, design: { ...DEFAULT_RECEIPT_DESIGN, layout } },
        ),
      );
      expect(output).toContain(
        'COTTON ROLLS 100 g / STERILE GAUZE 10 cm / DETTOL 250ml / VITAMIN C 500 mg',
      );
      expect(output).toContain('SMALL PACK');
      expect(item.description).toContain('cotton rolls');
    });
  }
  it('contains identity, receipt number, Pakistan date/time, cashier, lines, totals, cash and change', () => {
    const t = text(receiptHtml(sale()));
    for (const s of [
      'Shifa Pharmacy &amp; &lt;Clinic&gt;',
      '12 Main Boulevard',
      'Ph: 0300-1234567 · Licence: DSL-123',
      'Receipt 7C54-000123',
      'Date 21/10/2026 10:05 AM',
      'Cashier Ayesha',
      '1. CALCIVIT-D FORTE EFFERVESCENT CHEWABLE 600 mg + 400 IU EFFERVESCENT TABLET',
      '1 × TUBE @ 685.00 685.00',
      '2 × STRIP @ 30.00 60.00',
      'TOTAL Rs 15,245.00',
      'Cash received 16,000.00',
      'Change 755.00',
      '3 items · 4 units · paid in cash',
      'Please check your medicines before leaving.',
    ])
      expect(t).toContain(s);
    expect(t).not.toContain('REPRINT');
    expect(t).not.toContain('Subtotal'); // shown only when a discount or tax exists
  });

  it('escapes every user-entered string (no markup injection into the print document)', () => {
    const html = receiptHtml(
      sale({
        cashierName: '<img src=x onerror=alert(1)>',
        items: [
          {
            description: '<script>x</script>',
            unitLabel: 'Box"',
            quantity: 1,
            unitPricePaisa: 1,
            lineTotalPaisa: 1,
          },
        ],
      }),
    );
    expect(html).not.toMatch(/<script>|<img/);
    expect(html).toContain('&lt;SCRIPT&gt;X&lt;/SCRIPT&gt;');
  });

  it('marks reprints and test receipts visibly, without changing amounts', () => {
    const original = text(receiptHtml(sale()));
    const reprint = text(
      receiptHtml(
        sale({
          copy: {
            kind: 'reprint',
            copyNumber: 2,
            reprintedAtUtc: '2026-10-22T09:00:00Z',
            reprintedBy: 'Bilal',
          },
        }),
      ),
    );
    expect(reprint).toContain('REPRINT · COPY 2');
    expect(reprint).toContain('Reprinted 22/10/2026 2:00 PM by Bilal. Original sale unchanged.');
    const amounts = (s: string) => s.match(/\d{1,3}(,\d{3})*\.\d{2}/g);
    expect(amounts(reprint)).toEqual(amounts(original));
    expect(text(receiptHtml(sampleReceiptData(null, '2026-10-21T05:05:00Z', 'X')))).toContain(
      'TEST RECEIPT · NOT A SALE',
    );
  });

  it('wraps long names and keeps money in a bounded right-aligned column', () => {
    const html = receiptHtml(sale());
    expect(html).toContain('overflow-wrap: anywhere');
    expect(html).toMatch(/\.num \{[^}]*white-space: normal[^}]*text-align: right/);
    expect(html).toMatch(
      /\.item-row \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, auto\)/,
    );
    expect(html).not.toMatch(/text-overflow|ellipsis|overflow: hidden/);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}(?<!#000)(?<!#fff);/i); // black on white only
  });

  it('sizes content to the printable width and validates configuration', () => {
    expect(receiptContentWidthMm(DEFAULT_RECEIPT_FORMAT)).toBe(72);
    const html = receiptHtml(sale(), {
      ...DEFAULT_RECEIPT_FORMAT,
      marginLeftMm: 2,
      marginRightMm: 3,
    });
    expect(html).toContain('width: 80mm');
    expect(html).toContain('.receipt { width: 100%; max-width: 67mm; }');
    expect(html).toContain('padding: 2mm 7mm 4mm 6mm');
    expect(() =>
      validateReceiptFormat({ ...DEFAULT_RECEIPT_FORMAT, printableWidthMm: 81 }),
    ).toThrow(/wider/);
    expect(() =>
      validateReceiptFormat({ ...DEFAULT_RECEIPT_FORMAT, marginLeftMm: 15, marginRightMm: 15 }),
    ).toThrow(/44 mm/);
    expect(() => validateReceiptFormat({ ...DEFAULT_RECEIPT_FORMAT, marginTopMm: 1.5 })).toThrow(
      /whole/,
    );
    expect(() =>
      validateReceiptFormat({ ...DEFAULT_RECEIPT_FORMAT, paperWidthMm: 58, printableWidthMm: 48 }),
    ).not.toThrow();
  });

  it('prints without a header when no pharmacy profile is set, and shows discount/tax only if present', () => {
    const t = text(
      receiptHtml(sale({ pharmacy: null, discountPaisa: 500, taxPaisa: 0, totalPaisa: 1_524_000 })),
    );
    expect(t.trim().startsWith('Receipt')).toBe(true);
    expect(t).toContain('Subtotal 15,245.00 Discount -5.00 TOTAL Rs 15,240.00');
  });

  it('formats dates in Pakistan time regardless of the PC locale', () => {
    expect(formatReceiptDateTime('2026-12-31T19:30:00Z')).toBe('01/01/2027 12:30 AM');
  });
});

describe('return receipt (M2B-2)', () => {
  const base = {
    returnNumber: '7C54-R000004',
    issuedAtUtc: '2026-10-22T09:00:00Z',
    originalReceiptNumber: '7C54-000123',
    originalIssuedAtUtc: '2026-10-21T05:05:00Z',
    kind: 'refund' as const,
    reason: 'Damaged or defective — box crushed',
    recordedBy: 'Bilal <Cashier>',
    authorizedBy: 'Ayesha Owner',
    items: [
      {
        description: 'Paramol 500 mg Tablet',
        unitLabel: 'Strip',
        quantity: 2,
        unitPricePaisa: 3_000,
        refundPaisa: 6_000,
      },
    ],
    refundPaisa: 6_000,
    pharmacy,
    copy: { kind: 'original' as const },
  };
  it('names both documents, the people, the reason and the refund; never looks like a sale', () => {
    const t = text(returnReceiptHtml(base));
    expect(t).toContain('Software Developed by Behtreen Softwares (+92-325-5871059)');
    for (const s of [
      'RETURN · CASH REFUND',
      'Return 7C54-R000004',
      'Original receipt 7C54-000123',
      'Sold on 21/10/2026 10:05 AM',
      'Recorded by Bilal &lt;Cashier&gt;',
      'Authorised by Ayesha Owner',
      'Reason: Damaged or defective — box crushed',
      '2 × STRIP @ 30.00 60.00',
      'REFUND Rs 60.00',
      'not resold automatically',
    ])
      expect(t).toContain(s);
    expect(t).not.toMatch(/TOTAL|Cash received|Change/);
  });
  it('an inventory-only return shows no money; reprints are marked', () => {
    const t = text(
      returnReceiptHtml({
        ...base,
        kind: 'inventory_only',
        refundPaisa: 0,
        copy: {
          kind: 'reprint',
          copyNumber: 2,
          reprintedAtUtc: '2026-10-23T09:00:00Z',
          reprintedBy: 'X',
        },
      }),
    );
    expect(t).toContain('RETURN · NO REFUND');
    expect(t).toContain('REFUND None');
    expect(t).toContain('REPRINT · COPY 2');
    expect(t).not.toContain('refunded in cash');
  });
});

describe('receipt designer', () => {
  const data = sampleReceiptData(
    {
      name: 'Shifa Pharmacy',
      addressLines: ['Mall Road'],
      phone: null,
      licenceNo: null,
      footer: null,
    },
    '2026-10-21T05:05:00Z',
    'Ali',
  );
  const design = { ...DEFAULT_RECEIPT_DESIGN };
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  const qr =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>';

  it('keeps the original layout when no design is set', () => {
    expect(receiptHtml(data)).toContain('Cashier');
    expect(receiptHtml(data)).not.toContain('class="logo"');
  });

  it('adds logo, header note, policy note and QR only when chosen', () => {
    const html = receiptHtml(
      data,
      {
        ...DEFAULT_RECEIPT_FORMAT,
        design: {
          ...design,
          showLogo: true,
          showQr: true,
          headerNote: 'Open 24 hours',
          policyNote: 'Returns within 7 days',
        },
      },
      { logoDataUrl: logo, qrSvg: qr },
    );
    expect(html).toContain(`src="${logo}"`);
    expect(html).toContain('Open 24 hours');
    expect(html).toContain('Returns within 7 days');
    expect(html).toContain('Receipt QR code');
  });

  it('hides cashier, item numbers and summary when switched off', () => {
    const html = receiptHtml(data, {
      ...DEFAULT_RECEIPT_FORMAT,
      design: { ...design, showCashier: false, showItemNumbers: false, showSummary: false },
    });
    expect(html).not.toContain('<dt>Cashier</dt>');
    expect(html).not.toContain('>1. ');
    expect(html).not.toContain('paid in cash');
  });

  it('refuses a logo that is not a data image and a QR that carries script', () => {
    const html = receiptHtml(
      data,
      { ...DEFAULT_RECEIPT_FORMAT, design: { ...design, showLogo: true, showQr: true } },
      { logoDataUrl: 'https://evil.example/x.png', qrSvg: '<svg onload="x()"></svg>' },
    );
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('onload');
  });

  it('encodes receipt number, time and total in the QR text', () => {
    expect(receiptQrText({ receiptNumber: 'LHR-1', issuedAtUtc: 'T', totalPaisa: 12_345 })).toBe(
      'RCPT:LHR-1;AT:T;TOTAL:123.45',
    );
  });
});
it('keeps the fixed attribution across style changes, reset and blank pharmacy footers', () => {
  for (const layout of ['standard', 'classic'] as const) {
    const data = sale({ pharmacy: { ...pharmacy, footer: null } });
    const html = receiptHtml(data, {
      ...DEFAULT_RECEIPT_FORMAT,
      design: {
        ...DEFAULT_RECEIPT_DESIGN,
        layout,
        showLogo: false,
        showSummary: false,
        policyNote: null,
        compact: true,
      },
    });
    expect(text(html)).toContain('Software Developed by Behtreen Softwares (+92-325-5871059)');
    expect(html.match(/class="center developer"/g)).toHaveLength(1);
  }
  expect(text(receiptHtml(sale({ pharmacy: null })))).toContain('Behtreen Softwares');
});
describe('classic invoice thermal style', () => {
  const format = {
    ...DEFAULT_RECEIPT_FORMAT,
    design: { ...DEFAULT_RECEIPT_DESIGN, layout: 'classic' as const },
  };
  it('prints the actual net amount in words and retains credit, tax, discount and reprint information', () => {
    const html = receiptHtml(
      sale({
        totalPaisa: 1524451,
        discountPaisa: 150,
        taxPaisa: 101,
        onAccountPaisa: 100000,
        tenderedPaisa: 1424451,
        changePaisa: 0,
        copy: {
          kind: 'reprint',
          copyNumber: 2,
          reprintedAtUtc: '2026-10-21T05:06:00Z',
          reprintedBy: 'Ayesha',
        },
      }),
      format,
    );
    const t = text(html);
    for (const s of [
      'Invoice No: 7C54-000123',
      'Cash + khata',
      'Discount -1.50',
      'Tax 1.01',
      '15,244.51',
      'Fifteen Thousand Two Hundred Forty-Four Rupees and Fifty-One Paise Only',
      'On account (khata) 1,000',
      'Paid 14,244.51',
      'Change 0',
      'REPRINT · COPY 2',
    ])
      expect(t).toContain(s);
    expect(html).toContain('Receipt barcode');
    expect(t).toContain('Software Developed by Behtreen Softwares (+92-325-5871059)');
    expect(html.indexOf('(+92-325-5871059)')).toBeLessThan(html.indexOf('Receipt barcode'));
  });
  it('handles fully deferred sales and large values on 58 mm', () => {
    const html = receiptHtml(
      sale({
        totalPaisa: 2816000,
        subtotalPaisa: 2816000,
        onAccountPaisa: 2816000,
        tenderedPaisa: 0,
        changePaisa: 0,
        items: [
          {
            description: 'A & B',
            unitLabel: '<Box>',
            quantity: 1,
            unitPricePaisa: 2816000,
            lineTotalPaisa: 2816000,
          },
        ],
      }),
      { ...format, paperWidthMm: 58, printableWidthMm: 44 },
    );
    expect(text(html)).toContain('Twenty-Eight Thousand One Hundred Sixty Only');
    expect(text(html)).not.toMatch(/Paid|Change/);
    expect(html).toContain('&lt;BOX&gt;');
    const wide = receiptHtml(
      sale({
        items: [
          {
            description: 'Bulk item',
            unitLabel: 'Box',
            quantity: 1,
            unitPricePaisa: 2816050,
            lineTotalPaisa: 2816050,
          },
        ],
        totalPaisa: 2816050,
        subtotalPaisa: 2816050,
        tenderedPaisa: 2816050,
        changePaisa: 0,
      }),
      { ...format, paperWidthMm: 58, printableWidthMm: 44 },
    );
    expect(wide).toContain('colspan="4"');
    expect(text(wide)).toContain('28,160.50');
  });
});
