import { formatPaisa, paisa } from '@pharmapro/domain';
import type {
  Branding,
  PharmacyProfile,
  ReorderList,
  ReportsOverview,
  SaleDetail,
} from '@pharmapro/contracts';
import { all } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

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
  ${head.branding.logo ? `<img class="logo" src="${esc(head.branding.logo)}" alt="">` : `<div class="mark">✳</div>`}
  <div><p class="name">${esc(name)}</p>${head.branding.tagline ? `<p class="tag">${esc(head.branding.tagline)}</p>` : ''}<p class="meta">${lines}</p></div>
</div>
<h1>${esc(title)}</h1><p class="sub">${esc(subtitle)}</p>
${body}
<div class="foot"><span>Generated ${esc(date(head.generatedAt.toISOString()))} by ${esc(head.generatedBy)}</span><span>${esc(head.branding.appName ?? 'PharmaPro POS')}</span></div>
</body></html>`;
}

export function salesReportHtml(head: Letterhead, o: ReportsOverview): string {
  const body = `
<div class="cards">
  <div class="card dark"><div class="k">Revenue</div><div class="v">${money(o.revenuePaisa)}</div></div>
  <div class="card"><div class="k">Bills</div><div class="v">${n(o.salesCount)}</div></div>
  <div class="card"><div class="k">Average bill</div><div class="v">${money(o.averageBillPaisa)}</div></div>
  <div class="card"><div class="k">Refunds (${n(o.returnsCount)})</div><div class="v">${money(o.refundsPaisa)}</div></div>
</div>
<p class="muted">Previous period: ${money(o.previousRevenuePaisa)} from ${n(o.previousSalesCount)} bills.</p>
<h2>By day</h2>
<table><thead><tr><th>Date</th><th class="r">Bills</th><th class="r">Sales</th><th class="r">Refunds</th></tr></thead><tbody>
${
  o.series
    .filter((s) => s.salesCount || s.refundsPaisa)
    .map(
      (s) =>
        `<tr><td>${esc(s.label)}</td><td class="r">${n(s.salesCount)}</td><td class="r">${money(s.revenuePaisa)}</td><td class="r">${money(s.refundsPaisa)}</td></tr>`,
    )
    .join('') || '<tr><td colspan="4" class="muted">No sales in this period.</td></tr>'
}
</tbody></table>
<h2>Top products</h2>
<table><thead><tr><th>Medicine</th><th class="r">Sold</th><th class="r">Revenue</th><th class="r">In stock</th></tr></thead><tbody>
${o.topProducts.map((p) => `<tr><td>${esc(p.name)}<div class="muted">${esc(p.genericName ?? '')}</div></td><td class="r">${n(p.quantityBase)} ${esc(p.basePlural)}</td><td class="r">${money(p.revenuePaisa)}</td><td class="r">${n(p.onHandBase)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">—</td></tr>'}
</tbody></table>
<h2>By cashier</h2>
<table><thead><tr><th>Cashier</th><th class="r">Bills</th><th class="r">Sales</th></tr></thead><tbody>
${o.byCashier.map((c) => `<tr><td>${esc(c.name)}</td><td class="r">${n(c.salesCount)}</td><td class="r">${money(c.revenuePaisa)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">—</td></tr>'}
</tbody></table>`;
  return shell(head, 'Sales report', `${o.from} to ${o.to}`, body);
}

export function stockReportHtml(head: Letterhead, db: LocalDatabase, today: string): string {
  const rows = all<{
    name: string;
    generic: string | null;
    plural: string;
    on_hand: number;
    threshold: number | null;
  }>(
    db,
    `SELECT p.brand_name || ' ' || p.strength || ' ' || p.dosage_form AS name, p.generic_name AS generic,
            p.base_unit_plural AS plural, p.low_stock_threshold_base AS threshold,
            (SELECT coalesce(sum(b.quantity_base), 0) FROM stock_balances b WHERE b.product_id = p.id) AS on_hand
       FROM products p WHERE p.is_active = 1
        -- Only medicines this pharmacy stocks or watches (not every catalogue entry never bought).
        AND (EXISTS (SELECT 1 FROM stock_balances b WHERE b.product_id = p.id AND b.quantity_base <> 0)
             OR p.low_stock_threshold_base IS NOT NULL
             OR EXISTS (SELECT 1 FROM stock_batches sb WHERE sb.product_id = p.id))
      ORDER BY p.brand_name, p.strength`,
  );
  const batches = all<{
    name: string;
    batch_no: string;
    expiry_date: string;
    qty: number;
    plural: string;
  }>(
    db,
    `SELECT p.brand_name || ' ' || p.strength AS name, s.batch_no, s.expiry_date, b.quantity_base AS qty, p.base_unit_plural AS plural
       FROM stock_batches s JOIN stock_balances b ON b.batch_id = s.id JOIN products p ON p.id = s.product_id
      WHERE b.quantity_base > 0 AND s.expiry_date <= date(?, '+90 days') ORDER BY s.expiry_date`,
    today,
  );
  const low = rows.filter((r) => r.threshold !== null && r.on_hand <= r.threshold).length;
  const body = `
<div class="cards">
  <div class="card dark"><div class="k">Medicines stocked</div><div class="v">${n(rows.length)}</div></div>
  <div class="card"><div class="k">Low stock</div><div class="v">${n(low)}</div></div>
  <div class="card"><div class="k">Expiring ≤ 90 days / expired</div><div class="v">${n(batches.length)}</div></div>
</div>
<h2>Expiry watch (90 days)</h2>
<table><thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th class="r">Quantity</th></tr></thead><tbody>
${batches.map((b) => `<tr><td>${esc(b.name)}</td><td>${esc(b.batch_no)}</td><td>${esc(b.expiry_date)} ${b.expiry_date < today ? '<span class="badge">expired</span>' : '<span class="badge warn">soon</span>'}</td><td class="r">${n(b.qty)} ${esc(b.plural)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No batch expires within 90 days.</td></tr>'}
</tbody></table>
<h2>Stock on hand</h2>
<table><thead><tr><th>Medicine</th><th class="r">On hand</th><th class="r">Reorder at</th></tr></thead><tbody>
${rows.map((r) => `<tr><td>${esc(r.name)}<div class="muted">${esc(r.generic ?? '')}</div></td><td class="r">${n(r.on_hand)} ${esc(r.plural)} ${r.threshold !== null && r.on_hand <= r.threshold ? '<span class="badge warn">low</span>' : ''}</td><td class="r">${r.threshold === null ? '—' : n(r.threshold)}</td></tr>`).join('')}
</tbody></table>`;
  return shell(head, 'Stock & expiry report', `As of ${today}`, body);
}

export function supplierReportHtml(
  head: Letterhead,
  db: LocalDatabase,
  from: string,
  to: string,
): string {
  const bySupplier = all<{
    name: string;
    phone: string | null;
    invoices: number;
    total: number;
    last: string | null;
  }>(
    db,
    `SELECT s.name, s.phone, count(p.id) AS invoices, coalesce(sum(p.total_cost_paisa), 0) AS total, max(p.invoice_date) AS last
       FROM suppliers s LEFT JOIN purchases p ON p.supplier_id = s.id AND p.invoice_date BETWEEN ? AND ?
      GROUP BY s.id ORDER BY total DESC, s.name`,
    from,
    to,
  );
  const invoices = all<{
    supplier: string;
    invoice: string;
    date: string;
    lines: number;
    total: number;
  }>(
    db,
    `SELECT s.name AS supplier, p.supplier_invoice_no AS invoice, p.invoice_date AS date, p.total_cost_paisa AS total,
            (SELECT count(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS lines
       FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.invoice_date BETWEEN ? AND ? ORDER BY p.invoice_date DESC`,
    from,
    to,
  );
  const total = invoices.reduce((a, i) => a + i.total, 0);
  const body = `
<div class="cards">
  <div class="card dark"><div class="k">Purchases</div><div class="v">${money(total)}</div></div>
  <div class="card"><div class="k">Invoices</div><div class="v">${n(invoices.length)}</div></div>
  <div class="card"><div class="k">Suppliers used</div><div class="v">${n(bySupplier.filter((s) => s.invoices).length)}</div></div>
</div>
<h2>By supplier</h2>
<table><thead><tr><th>Supplier</th><th>Phone</th><th class="r">Invoices</th><th class="r">Purchases</th><th>Last invoice</th></tr></thead><tbody>
${bySupplier.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.phone ?? '')}</td><td class="r">${n(s.invoices)}</td><td class="r">${money(s.total)}</td><td>${esc(s.last ?? '—')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No suppliers.</td></tr>'}
</tbody></table>
<h2>Invoices</h2>
<table><thead><tr><th>Date</th><th>Supplier</th><th>Invoice no.</th><th class="r">Lines</th><th class="r">Amount</th></tr></thead><tbody>
${invoices.map((i) => `<tr><td>${esc(i.date)}</td><td>${esc(i.supplier)}</td><td>${esc(i.invoice)}</td><td class="r">${n(i.lines)}</td><td class="r">${money(i.total)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No purchases in this period.</td></tr>'}
</tbody></table>`;
  return shell(head, 'Supplier report', `${from} to ${to}`, body);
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

const REASON: Record<string, string> = {
  out_of_stock: '<span class="badge">out of stock</span>',
  below_threshold: '<span class="badge warn">below reorder level</span>',
  running_low: '<span class="badge warn">runs out soon</span>',
};

/** Reorder list grouped by the supplier each medicine was last bought from. */
export function reorderReportHtml(head: Letterhead, list: ReorderList, today: string): string {
  const groups = new Map<string, ReorderList['items']>();
  for (const i of list.items) {
    const k = i.lastSupplier ?? 'No purchase recorded yet';
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const body = `
<div class="cards">
  <div class="card dark"><div class="k">Medicines to order</div><div class="v">${n(list.items.length)}</div></div>
  <div class="card"><div class="k">Out of stock</div><div class="v">${n(list.items.filter((i) => i.reason === 'out_of_stock').length)}</div></div>
  <div class="card"><div class="k">Estimated cost</div><div class="v">${money(list.estimatedTotalPaisa)}</div></div>
</div>
${
  [...groups]
    .map(
      ([supplier, items]) => `<h2>${esc(supplier)}</h2>
<table><thead><tr><th>Medicine</th><th class="r">On hand</th><th class="r">Sold (30 days)</th><th class="r">Order</th><th class="r">Est. cost</th></tr></thead><tbody>
${items
  .map(
    (i) =>
      `<tr><td>${esc(i.name)} ${REASON[i.reason] ?? ''}<div class="muted">${esc(i.genericName ?? '')}${i.daysOfCover !== null ? ` · lasts ${i.daysOfCover} days` : ''}</div></td><td class="r">${n(i.onHandBase)} ${esc(i.basePlural)}</td><td class="r">${n(i.soldLast30Base)}</td><td class="r"><b>${n(i.suggestedBase)} ${esc(i.basePlural)}</b></td><td class="r">${i.estimatedCostPaisa === null ? '—' : `${money(i.estimatedCostPaisa)}`}</td></tr>`,
  )
  .join('')}
</tbody></table>`,
    )
    .join('') ||
  '<p class="muted">Nothing needs ordering: every medicine is above its reorder level and has more than 14 days of stock.</p>'
}
<p class="muted">Suggested quantities cover 30 days of sales (at least twice the reorder level). Check before ordering.</p>`;
  return shell(head, 'Reorder list', `As of ${today}`, body);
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
