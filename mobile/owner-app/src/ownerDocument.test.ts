import { it, expect } from 'vitest';
import { documentHtml } from './ownerDocument';
import type { InvoiceDetail } from './business';
import type { Sale, Refund } from './screens/Sales';
const invoice: InvoiceDetail = {
  id: '1',
  supplierName: 'A & B',
  supplierInvoiceNo: '<script>',
  invoiceDate: '2026-12-01',
  postedAt: '2026-12-01T01:30:00Z',
  totalCostPaisa: 12005,
  lineCount: 1,
  notes: '<img onerror=alert(1)>',
  lines: [
    {
      lineNo: 1,
      productName: 'Cotton rolls',
      unitLabel: 'Box',
      quantity: 1,
      baseQuantity: 20,
      baseUnitPlural: 'rolls',
      unitCostPaisa: 12005,
      lineCostPaisa: 12005,
      batchNo: 'B1',
      expiryDate: null,
    },
  ],
};
it('exports safe purchase details with exact paisa and batch', () => {
  const html = documentHtml(invoice);
  expect(html).toContain('120.05');
  expect(html).toContain('Batch B1');
  expect(html).toContain('A &#38; B');
  expect(html).not.toMatch(/<script|<img|<svg/);
  expect(html).toContain('Behtreen Softwares');
});
it('refuses missing lines and unsafe amounts', () => {
  expect(() => documentHtml({ ...invoice, lineCount: 2 })).toThrow();
  expect(() => documentHtml({ ...invoice, totalCostPaisa: 1.5 })).toThrow();
});
const line = {
  lineNo: 1,
  productName: 'Syrup',
  unitLabel: 'Bottle',
  quantity: 1,
  baseQuantity: 1,
  baseUnitPlural: 'bottles',
  unitPricePaisa: 1025,
  batches: [],
};
const base = { id: 'x', businessDate: '2026-12-01', lineCount: 1 };
const sale: Sale = {
  ...base,
  receiptNo: 'AB12-12',
  completedAt: invoice.postedAt,
  totalPaisa: 1025,
  subtotalPaisa: 1025,
  refundedPaisa: 0,
  returnCount: 0,
  cashierName: null,
  tenderedPaisa: 2000,
  changePaisa: 975,
  lines: [{ ...line, lineTotalPaisa: 1025, returnedQuantity: 0, serials: [] }],
  payments: [],
  returns: [],
};
it('keeps sale totals and hides unavailable cashier data', () => {
  const html = documentHtml(sale);
  expect(html).toContain('10.25');
  expect(html).toContain('9.75');
  expect(html).not.toContain('Cashier');
});
it('separates stock-only returns from refunds', () => {
  const refund: Refund = {
    ...base,
    createdAt: invoice.postedAt,
    originalReceiptNo: sale.receiptNo,
    returnNo: 'R1',
    saleId: sale.id,
    kind: 'inventory_only',
    reasonCode: 'wrong_product',
    reasonNote: '',
    refundPaisa: 0,
    quarantine: [],
    lines: [{ ...line, refundPaisa: 0, condition: 'sealed', stockAction: 'held' }],
  };
  expect(documentHtml(refund)).toContain('Return · no refund');
  expect(documentHtml(refund)).toContain('AB12-12');
});
