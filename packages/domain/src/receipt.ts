import { formatPaisa, paisa } from './money';
import { DISPLAY_TIME_ZONE } from './time';

/**
 * 80 mm (or 58 mm) thermal receipt (PRD PRT-02). Pure and deterministic: the same function
 * produces the HTML document that the main process sends to the Windows printer driver AND the
 * preview shown in Settings, so what the administrator sees is what is printed.
 *
 * Design rules for thermal paper:
 *  - pure black only (thermal heads cannot print grey; light text fades or dithers);
 *  - medium/bold weights and ≥ 11.5 px text so it survives a worn print head;
 *  - medicine names wrap onto as many lines as needed (never clipped or ellipsed);
 *  - every money amount sits in a right-aligned, non-wrapping column with tabular digits;
 *  - one continuous page: the caller sizes the page to the measured content height.
 */

export interface ReceiptPharmacy {
  name: string;
  addressLines: string[];
  phone: string | null;
  licenceNo: string | null;
  footer: string | null;
}

export interface ReceiptItem {
  description: string;
  unitLabel: string;
  quantity: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export type ReceiptCopy =
  | { kind: 'original' }
  | { kind: 'reprint'; copyNumber: number; reprintedAtUtc: string; reprintedBy: string }
  | { kind: 'test' };

export interface ReceiptData {
  receiptNumber: string;
  issuedAtUtc: string;
  cashierName: string;
  items: ReceiptItem[];
  subtotalPaisa: number;
  discountPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  paymentMethod: 'cash';
  tenderedPaisa: number;
  changePaisa: number;
  pharmacy: ReceiptPharmacy | null;
  copy: ReceiptCopy;
}

export interface ReceiptFormat {
  /** Physical roll width. */
  paperWidthMm: 58 | 80;
  /** Width the print head can reach (XP-T80Q: 72 mm on 80 mm paper). Content is centred in it. */
  printableWidthMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  fontSize: 'normal' | 'large';
}

export const DEFAULT_RECEIPT_FORMAT: ReceiptFormat = {
  paperWidthMm: 80,
  printableWidthMm: 72,
  marginTopMm: 2,
  marginRightMm: 0,
  marginBottomMm: 4,
  marginLeftMm: 0,
  fontSize: 'normal',
};

export class ReceiptFormatError extends Error {
  override name = 'ReceiptFormatError';
}

/** Throws when the configuration would clip or squeeze the receipt. */
export function validateReceiptFormat(f: ReceiptFormat): void {
  const ints = [
    f.printableWidthMm,
    f.marginTopMm,
    f.marginRightMm,
    f.marginBottomMm,
    f.marginLeftMm,
  ];
  if (!ints.every((n) => Number.isInteger(n) && n >= 0))
    throw new ReceiptFormatError('Widths and margins must be whole millimetres');
  if (f.printableWidthMm > f.paperWidthMm)
    throw new ReceiptFormatError('Printable width cannot be wider than the paper');
  if (f.printableWidthMm - f.marginLeftMm - f.marginRightMm < 44)
    throw new ReceiptFormatError('Margins leave less than 44 mm for the receipt text');
  if (f.marginTopMm > 20 || f.marginBottomMm > 30)
    throw new ReceiptFormatError('Top margin up to 20 mm, bottom margin up to 30 mm');
}

/** Width of the text column in millimetres. */
export function receiptContentWidthMm(f: ReceiptFormat): number {
  return f.printableWidthMm - f.marginLeftMm - f.marginRightMm;
}

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const money = (v: number) => formatPaisa(paisa(v), { symbol: null });

/** "21/10/2026 10:05 AM" in Pakistan time, independent of the PC's locale. */
export function formatReceiptDateTime(iso: string): string {
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: DISPLAY_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return `${date} ${time}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function css(f: ReceiptFormat): string {
  const base = f.fontSize === 'large' ? 13.5 : 12;
  const sideGap = (f.paperWidthMm - f.printableWidthMm) / 2;
  return `
@page { margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; color: #000; }
body {
  width: ${f.paperWidthMm}mm;
  padding: ${f.marginTopMm}mm ${sideGap + f.marginRightMm}mm ${f.marginBottomMm}mm ${sideGap + f.marginLeftMm}mm;
  font-family: Arial, "Segoe UI", Helvetica, sans-serif;
  font-size: ${base}px;
  line-height: 1.3;
  font-weight: 500;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
  overflow-wrap: anywhere;
}
.receipt { width: ${receiptContentWidthMm(f)}mm; }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.center { text-align: center; }
.shop { font-size: ${base + 5}px; font-weight: 700; line-height: 1.2; }
.shop-line { font-size: ${base - 0.5}px; }
.banner { margin: 5px 0 2px; padding: 3px 4px; border: 2px solid #000; font-weight: 700; text-align: center; letter-spacing: 0.04em; }
.rule { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
.rule.solid { border-top: 2px solid #000; }
.meta { display: grid; grid-template-columns: auto 1fr; column-gap: 8px; row-gap: 1px; }
.meta dt { font-weight: 500; }
.meta dd { text-align: right; font-weight: 700; }
.items { list-style: none; }
.item { padding: 3px 0; }
.item + .item { border-top: 1px dotted #000; }
.item-name { font-weight: 700; }
.item-row { display: grid; grid-template-columns: 1fr auto; column-gap: 8px; align-items: baseline; }
.totals { display: grid; grid-template-columns: 1fr auto; column-gap: 8px; row-gap: 1px; align-items: baseline; }
.grand { font-size: ${base + 5}px; font-weight: 700; }
.foot { margin-top: 4px; font-size: ${base - 0.5}px; white-space: pre-line; }
.small { font-size: ${base - 1}px; }
.summary { margin-top: 3px; }
`;
}

/** The complete, self-contained HTML document for one receipt (no scripts, no external files). */
export function receiptHtml(
  data: ReceiptData,
  format: ReceiptFormat = DEFAULT_RECEIPT_FORMAT,
): string {
  validateReceiptFormat(format);
  const e = escapeHtml;
  const p = data.pharmacy;
  const units = data.items.reduce((n, i) => n + i.quantity, 0);
  const parts: string[] = [];

  if (p && p.name.trim()) {
    parts.push(`<p class="center shop">${e(p.name.trim())}</p>`);
    for (const line of p.addressLines.filter((l) => l.trim()))
      parts.push(`<p class="center shop-line">${e(line.trim())}</p>`);
    const contact = [
      p.phone ? `Ph: ${p.phone}` : null,
      p.licenceNo ? `Licence: ${p.licenceNo}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    if (contact) parts.push(`<p class="center shop-line">${e(contact)}</p>`);
  }

  if (data.copy.kind === 'reprint')
    parts.push(`<p class="banner">REPRINT · COPY ${data.copy.copyNumber}</p>`);
  if (data.copy.kind === 'test') parts.push(`<p class="banner">TEST RECEIPT · NOT A SALE</p>`);

  parts.push('<hr class="rule solid">');
  parts.push(`<dl class="meta">
<dt>Receipt</dt><dd class="num">${e(data.receiptNumber)}</dd>
<dt>Date</dt><dd class="num">${e(formatReceiptDateTime(data.issuedAtUtc))}</dd>
<dt>Cashier</dt><dd>${e(data.cashierName)}</dd>
</dl>`);
  parts.push('<hr class="rule">');

  parts.push('<ol class="items">');
  data.items.forEach((item, i) => {
    parts.push(`<li class="item">
<p class="item-name">${i + 1}. ${e(item.description)}</p>
<div class="item-row"><span>${item.quantity} × ${e(item.unitLabel)} @ <span class="num">${money(item.unitPricePaisa)}</span></span><span class="num">${money(item.lineTotalPaisa)}</span></div>
</li>`);
  });
  parts.push('</ol>');
  parts.push('<hr class="rule solid">');

  const rows: string[] = [];
  const row = (label: string, value: string, cls = '') =>
    rows.push(`<span class="${cls}">${label}</span><span class="num ${cls}">${value}</span>`);
  if (data.discountPaisa !== 0 || data.taxPaisa !== 0) {
    row('Subtotal', money(data.subtotalPaisa));
    if (data.discountPaisa !== 0) row('Discount', `-${money(data.discountPaisa)}`);
    if (data.taxPaisa !== 0) row('Tax', money(data.taxPaisa));
  }
  row(`TOTAL Rs`, money(data.totalPaisa), 'grand');
  row('Cash received', money(data.tenderedPaisa));
  row('Change', money(data.changePaisa));
  parts.push(`<div class="totals">${rows.join('\n')}</div>`);
  parts.push(
    `<p class="small summary">${plural(data.items.length, 'item', 'items')} · ${plural(units, 'unit', 'units')} · paid in cash</p>`,
  );

  const foot: string[] = [];
  if (p?.footer?.trim()) foot.push(`<p class="center foot">${e(p.footer.trim())}</p>`);
  if (data.copy.kind === 'reprint')
    foot.push(
      `<p class="center small">Reprinted ${e(formatReceiptDateTime(data.copy.reprintedAtUtc))} by ${e(data.copy.reprintedBy)}. Original sale unchanged.</p>`,
    );
  if (foot.length) parts.push('<hr class="rule">', ...foot);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Receipt ${e(data.receiptNumber)}</title>
<style>${css(format)}</style></head>
<body><main class="receipt">
${parts.join('\n')}
</main></body></html>`;
}

/** Fixed sample for previews and test prints, including a long name that must wrap. */
export function sampleReceiptData(
  pharmacy: ReceiptPharmacy | null,
  atUtc: string,
  cashierName: string,
): ReceiptData {
  const items: ReceiptItem[] = [
    {
      description: 'Calcivit-D Forte Effervescent Chewable 600 mg + 400 IU Effervescent tablet',
      unitLabel: 'Tube',
      quantity: 1,
      unitPricePaisa: 68_500,
      lineTotalPaisa: 68_500,
    },
    {
      description: 'Paramol 500 mg Tablet',
      unitLabel: 'Strip',
      quantity: 2,
      unitPricePaisa: 3_000,
      lineTotalPaisa: 6_000,
    },
    {
      description: 'Enoxa 40 mg/0.4 ml Pre-filled syringe',
      unitLabel: 'Box',
      quantity: 1,
      unitPricePaisa: 1_450_000,
      lineTotalPaisa: 1_450_000,
    },
  ];
  const total = items.reduce((s, i) => s + i.lineTotalPaisa, 0);
  return {
    receiptNumber: 'TEST-000000',
    issuedAtUtc: atUtc,
    cashierName,
    items,
    subtotalPaisa: total,
    discountPaisa: 0,
    taxPaisa: 0,
    totalPaisa: total,
    paymentMethod: 'cash',
    tenderedPaisa: 1_600_000,
    changePaisa: 1_600_000 - total,
    pharmacy,
    copy: { kind: 'test' },
  };
}

// ---------------------------------------------------------------------------------------------
// Return / refund receipt (M2B-2)
// ---------------------------------------------------------------------------------------------

export interface ReturnReceiptItem {
  description: string;
  unitLabel: string;
  quantity: number;
  /** The ORIGINAL sale's unit price. */
  unitPricePaisa: number;
  refundPaisa: number;
}

export interface ReturnReceiptData {
  returnNumber: string;
  issuedAtUtc: string;
  originalReceiptNumber: string;
  originalIssuedAtUtc: string;
  /** 'refund' = cash paid back; 'inventory_only' = goods taken back, no money. */
  kind: 'refund' | 'inventory_only';
  reason: string;
  recordedBy: string;
  authorizedBy: string;
  items: ReturnReceiptItem[];
  refundPaisa: number;
  pharmacy: ReceiptPharmacy | null;
  copy:
    | { kind: 'original' }
    | { kind: 'reprint'; copyNumber: number; reprintedAtUtc: string; reprintedBy: string };
}

/** Return receipt: same paper rules as the sale receipt, clearly titled and never a sale. */
export function returnReceiptHtml(
  data: ReturnReceiptData,
  format: ReceiptFormat = DEFAULT_RECEIPT_FORMAT,
): string {
  validateReceiptFormat(format);
  const e = escapeHtml;
  const p = data.pharmacy;
  const parts: string[] = [];
  if (p && p.name.trim()) {
    parts.push(`<p class="center shop">${e(p.name.trim())}</p>`);
    for (const line of p.addressLines.filter((l) => l.trim()))
      parts.push(`<p class="center shop-line">${e(line.trim())}</p>`);
    if (p.phone) parts.push(`<p class="center shop-line">Ph: ${e(p.phone)}</p>`);
  }
  parts.push(
    `<p class="banner">${data.kind === 'refund' ? 'RETURN · CASH REFUND' : 'RETURN · NO REFUND'}</p>`,
  );
  if (data.copy.kind === 'reprint')
    parts.push(`<p class="banner">REPRINT · COPY ${data.copy.copyNumber}</p>`);
  parts.push('<hr class="rule solid">');
  parts.push(`<dl class="meta">
<dt>Return</dt><dd class="num">${e(data.returnNumber)}</dd>
<dt>Date</dt><dd class="num">${e(formatReceiptDateTime(data.issuedAtUtc))}</dd>
<dt>Original receipt</dt><dd class="num">${e(data.originalReceiptNumber)}</dd>
<dt>Sold on</dt><dd class="num">${e(formatReceiptDateTime(data.originalIssuedAtUtc))}</dd>
<dt>Recorded by</dt><dd>${e(data.recordedBy)}</dd>
<dt>Authorised by</dt><dd>${e(data.authorizedBy)}</dd>
</dl>`);
  parts.push(`<p class="small summary">Reason: ${e(data.reason)}</p>`);
  parts.push('<hr class="rule">');
  parts.push('<ol class="items">');
  data.items.forEach((item, i) => {
    parts.push(`<li class="item">
<p class="item-name">${i + 1}. ${e(item.description)}</p>
<div class="item-row"><span>${item.quantity} × ${e(item.unitLabel)} @ <span class="num">${money(item.unitPricePaisa)}</span></span><span class="num">${money(item.refundPaisa)}</span></div>
</li>`);
  });
  parts.push('</ol>');
  parts.push('<hr class="rule solid">');
  parts.push(
    `<div class="totals"><span class="grand">${data.kind === 'refund' ? 'REFUND Rs' : 'REFUND'}</span><span class="num grand">${data.kind === 'refund' ? money(data.refundPaisa) : 'None'}</span></div>`,
  );
  const units = data.items.reduce((n, i) => n + i.quantity, 0);
  parts.push(
    `<p class="small summary">${plural(data.items.length, 'item', 'items')} · ${plural(units, 'unit', 'units')} returned${data.kind === 'refund' ? ' · refunded in cash' : ''}</p>`,
  );
  parts.push('<hr class="rule">');
  parts.push(
    `<p class="center small">Returned medicines are kept aside for inspection and are not resold automatically.</p>`,
  );
  if (data.copy.kind === 'reprint')
    parts.push(
      `<p class="center small">Reprinted ${e(formatReceiptDateTime(data.copy.reprintedAtUtc))} by ${e(data.copy.reprintedBy)}.</p>`,
    );
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Return ${e(data.returnNumber)}</title>
<style>${css(format)}</style></head>
<body><main class="receipt">
${parts.join('\n')}
</main></body></html>`;
}
