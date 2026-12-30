import mark from '../../../assets/icon.svg?raw';
import { DISPLAY_NAME } from '../../../brand';
import { formatPaisa, paisa } from '@pharmapro/domain';
import type { Branding, PharmacyProfile, SaleDetail } from '@pharmapro/contracts';

/**
 * Branded A4 documents (PDF): sales report, stock & expiry report, supplier report, sale invoice
 * and shift report. Plain HTML + CSS, rendered to PDF by Chromium in a hidden window with
 * scripts disabled. Every value is HTML-escaped. Figures come from the local records only.
 */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (p: number) => esc(formatPaisa(paisa(p)));
const n = (v: number) => v.toLocaleString('en-US');
const date = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export interface Letterhead {
  branding: Branding;
  profile: PharmacyProfile;
  generatedAt: Date;
  generatedBy: string;
  practice?: boolean;
}

function shell(head: Letterhead, title: string, subtitle: string, body: string): string {
  const accent = head.branding.accentHex ?? '#4d7c5f';
  const name = head.profile.name || head.branding.appName || 'Pharmacy';
  const lines = [
    head.profile.address1,
    head.profile.address2,
    head.profile.phone && `Phone ${head.profile.phone}`,
    head.profile.licenceNo && `Drug licence ${head.profile.licenceNo}`,
  ]
    .filter(Boolean)
    .map(esc)
    .join(' · ');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', 'Plus Jakarta Sans', Arial, sans-serif; color: #141418; font-size: 10.5pt; margin: 0; }
.head { display: flex; align-items: center; gap: 14px; padding-bottom: 12px; border-bottom: 3px solid ${accent}; }
.logo { width: 54px; height: 54px; border-radius: 14px; object-fit: contain; }
.mark { width: 54px; height: 54px; border-radius: 14px; background: ${accent}; color: #fff; display:flex; align-items:center; justify-content:center; font-size: 22pt; }
.name { font-size: 17pt; font-weight: 600; margin: 0; }
.tag { color: #6b6b78; font-size: 9pt; margin: 2px 0 0; }
.meta { color: #4a4a55; font-size: 8.5pt; margin-top: 2px; }
h1 { font-size: 15pt; font-weight: 500; margin: 18px 0 2px; }
.sub { color: #6b6b78; margin: 0 0 14px; }
.cards { display: flex; gap: 10px; margin: 10px 0 16px; }
.card { flex: 1; border-radius: 12px; padding: 10px 12px; background: #f4f4f7; }
.card.dark { background: #18181c; color: #fff; }
.card .k { font-size: 8.5pt; color: inherit; opacity: .7; }
.card .v { font-size: 15pt; margin-top: 3px; }
table { width: 100%; border-collapse: collapse; margin: 6px 0 14px; }
th { text-align: left; font-weight: 500; font-size: 8.5pt; color: #6b6b78; border-bottom: 1px solid #d6d6de; padding: 6px 6px; }
td { padding: 6px; border-bottom: 1px solid #ebebf0; vertical-align: top; }
.r { text-align: right; font-variant-numeric: tabular-nums; }
.muted { color: #6b6b78; font-size: 8.5pt; }
h2 { font-size: 11.5pt; font-weight: 600; margin: 16px 0 4px; color: ${accent}; }
.totals { margin-left: auto; width: 260px; }
.totals td { border: 0; padding: 3px 6px; }
.totals .grand td { font-size: 13pt; font-weight: 600; border-top: 2px solid #141418; padding-top: 6px; }
.foot { margin-top: 22px; padding-top: 8px; border-top: 1px solid #ebebf0; color: #6b6b78; font-size: 8pt; display: flex; justify-content: space-between; }
.badge { display:inline-block; padding: 1px 8px; border-radius: 99px; font-size: 8pt; background: #fde8e8; color: #991b1b; }
.badge.warn { background: #fff4dd; color: #92400e; }
</style></head><body>
<div class="head">
  ${head.branding.logo ? `<img class="logo" src="${esc(head.branding.logo)}" alt="">` : `<img class="logo" alt="" src="data:image/svg+xml;base64,${Buffer.from(mark).toString('base64')}"/>`}
  <div><p class="name">${esc(name)}</p>${head.branding.tagline ? `<p class="tag">${esc(head.branding.tagline)}</p>` : ''}<p class="meta">${lines}</p></div>
</div>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
${body}
<div class="foot"><span>Generated ${esc(date(head.generatedAt.toISOString()))} by ${esc(head.generatedBy)}</span><span>${esc(head.branding.appName ?? DISPLAY_NAME)}</span></div>
</body></html>`;
}

export function invoiceHtml(head: Letterhead, sale: SaleDetail): string {
  const body = `
<table style="margin-bottom:6px"><tbody><tr>
  <td style="border:0;padding:0"><div class="muted">Invoice no.</div><strong>${esc(sale.receiptNo)}</strong></td>
  <td style="border:0;padding:0"><div class="muted">Date</div>${esc(date(sale.completedAt))}</td>
  <td style="border:0;padding:0"><div class="muted">Served by</div>${esc(sale.cashierName)}</td>
  <td style="border:0;padding:0"><div class="muted">Payment</div>Cash</td>
</tr></tbody></table>
<table><thead><tr><th>#</th><th>Medicine</th><th>Batch / expiry</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr></thead><tbody>
${sale.lines.map((l) => `<tr><td>${l.lineNo}</td><td>${esc(l.productName)}<div class="muted">${esc(l.genericName ?? '')}</div></td><td class="muted">${l.allocations.map((a) => `${esc(a.batchNo)} · ${esc(a.expiryDate)}`).join('<br>')}</td><td class="r">${n(l.quantity)} ${esc(l.unitLabel)}</td><td class="r">${money(l.unitPricePaisa)}</td><td class="r">${money(l.lineTotalPaisa)}</td></tr>`).join('')}
</tbody></table>
<table class="totals"><tbody>
<tr><td>Subtotal</td><td class="r">${money(sale.subtotalPaisa)}</td></tr>
${sale.discountPaisa ? `<tr><td>Discount</td><td class="r">− ${money(sale.discountPaisa)}</td></tr>` : ''}
${sale.taxPaisa ? `<tr><td>Tax</td><td class="r">${money(sale.taxPaisa)}</td></tr>` : ''}
<tr class="grand"><td>Total</td><td class="r">${money(sale.totalPaisa)}</td></tr>
<tr><td>Cash received</td><td class="r">${money(sale.tenderedPaisa)}</td></tr>
<tr><td>Change</td><td class="r">${money(sale.changePaisa)}</td></tr>
</tbody></table>
${sale.returns.length ? `<p class="muted">Returns against this invoice: ${sale.returns.map((r) => `${esc(r.returnNo)} (${money(r.refundPaisa)})`).join(', ')}</p>` : ''}
${head.profile.footer ? `<p style="margin-top:18px">${esc(head.profile.footer)}</p>` : ''}`;
  return shell(head, 'Sales invoice', `Receipt ${sale.receiptNo}`, body);
}

export function demandHtml(
  head: Letterhead,
  supplier: string,
  lines: { item: string; quantity: number; unit: string }[],
  notes: string,
  format: 'pdf' | '58' | '80',
) {
  const note = notes
    ? '<p style="white-space:pre-wrap;overflow-wrap:anywhere"><strong>Notes</strong><br>' +
      esc(notes) +
      '</p>'
    : '';
  if (format === 'pdf')
    return shell(
      head,
      'Supplier demand',
      supplier + ' · ' + lines.length + ' line items',
      '<table style="overflow-wrap:anywhere"><thead><tr><th>#</th><th>Item</th><th>Pack</th><th class="r">Quantity</th></tr></thead><tbody>' +
        lines
          .map(
            (l, i) =>
              `<tr style="break-inside:avoid"><td>${i + 1}</td><td>${esc(l.item)}</td><td>${esc(l.unit)}</td><td class="r"><b>${l.quantity}</b></td></tr>`,
          )
          .join('') +
        '</tbody></table>' +
        note,
    );
  return `<!doctype html><meta charset="utf-8"><style>@page{margin:0}body{margin:2mm;width:${format === '58' ? 48 : 70}mm;font:10pt Arial;overflow-wrap:anywhere}header{text-align:center}section{border-top:1px dashed;padding:2mm 0;break-inside:avoid}strong{font-size:12pt}</style>
<header><strong>${esc(head.profile.name || head.branding.appName || 'Pharmacy')}</strong><br>${esc(head.profile.phone)}<p>SUPPLIER DEMAND<br>${esc(date(head.generatedAt.toISOString()))}</p></header>
<p>To <b>${esc(supplier)}</b></p>
${lines.map((l, i) => `<section>${i + 1}. ${esc(l.item)}<br><strong>${l.quantity}</strong> &times; ${esc(l.unit)}</section>`).join('')}
<section>${lines.length} line items</section>${note}<br>`;
}
