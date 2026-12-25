import { money, timeOf } from './format';
import type { InvoiceDetail } from './business';
import type { Sale, Refund } from './screens/Sales';

export type OwnerRecord = Sale | Refund | InvoiceDetail;

const esc = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
function amount(n: number) {
  if (!Number.isSafeInteger(n)) throw new Error('Invalid amount');
  return money(n).replace(/^Rs /, '');
}

export function documentHtml(record: OwnerRecord) {
  const meta = (name: string, value: string) => '<div><b>' + name + '</b> ' + esc(value) + '</div>';
  const summary = (name: string, value: number, large = false) =>
    '<div class="' +
    (large ? 'large' : '') +
    '"><span>' +
    name +
    '</span><b>' +
    amount(value) +
    '</b></div>';
  const item = (
    description: string,
    qty: number,
    unit: string | null,
    price: number,
    total: number,
    batch = '',
  ) => {
    if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('Invalid quantity');
    const name =
      esc(description) +
      (unit ? ' · ' + esc(unit) : '') +
      (batch ? '<small>' + esc(batch) + '</small>' : '');
    const a = amount(price);
    const b = amount(total);
    return '<tr><td>' + name + '</td><td>' + qty + '</td><td>' + a + '</td><td>' + b + '</td></tr>';
  };
  const purchase = 'supplierInvoiceNo' in record;
  const sale = 'receiptNo' in record;
  const id = purchase ? record.supplierInvoiceNo : sale ? record.receiptNo : record.returnNo;
  const title = purchase
    ? 'Purchase details'
    : sale
      ? 'Sale details'
      : record.kind === 'refund'
        ? 'Return · cash refund'
        : 'Return · no refund';
  const total = purchase ? record.totalCostPaisa : sale ? record.totalPaisa : record.refundPaisa;
  if (!record.lines.length || record.lines.length !== record.lineCount)
    throw new Error('Incomplete document');
  let details =
    meta('Date', purchase ? record.invoiceDate : record.businessDate) +
    meta(purchase ? 'Invoice No' : sale ? 'Receipt No' : 'Return No', id);
  let lines = '',
    totals = '';
  if (purchase) {
    details += meta('Supplier', record.supplierName);
    lines = record.lines
      .map((l) =>
        item(
          l.productName,
          l.quantity,
          l.unitLabel,
          l.unitCostPaisa,
          l.lineCostPaisa,
          'Batch ' + l.batchNo + ' · Exp ' + (l.expiryDate ?? 'Unknown'),
        ),
      )
      .join('');
    if (record.notes) details += meta('Notes', record.notes);
  } else {
    details += meta('Time', timeOf(sale ? record.completedAt : record.createdAt) + ' PKT');
    if (sale) {
      if (record.cashierName) details += meta('Cashier', record.cashierName);
      if (record.payments.length)
        details += meta(
          'Payment',
          record.payments.map((p) => p.method.replace(/_/g, ' ')).join(', '),
        );
      lines = record.lines
        .map((l) =>
          item(l.productName, l.quantity, l.unitLabel, l.unitPricePaisa, l.lineTotalPaisa),
        )
        .join('');
      if (record.subtotalPaisa !== total)
        totals +=
          summary('Subtotal', record.subtotalPaisa) +
          summary('Adjustments', total - record.subtotalPaisa);
    } else {
      details +=
        meta('Original receipt', record.originalReceiptNo) +
        meta('Reason', record.reasonCode.replace(/_/g, ' '));
      lines = record.lines
        .map((l) => item(l.productName, l.quantity, l.unitLabel, l.unitPricePaisa, l.refundPaisa))
        .join('');
    }
  }
  totals += summary(purchase ? 'Total cost Rs' : sale ? 'Sale total Rs' : 'Refund Rs', total, true);

  if (sale) {
    if (record.tenderedPaisa > 0 || record.changePaisa > 0 || record.totalPaisa === 0)
      totals += summary('Tendered', record.tenderedPaisa) + summary('Change', record.changePaisa);
    if (record.refundedPaisa > 0) totals += summary('Refunded since sale', record.refundedPaisa);
  }
  const quantity = record.lines.reduce((n, l) => n + l.quantity, 0);
  if (!Number.isSafeInteger(quantity)) throw new Error('Invalid total');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>${esc(title)} ${esc(id)}</title>
<style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0 auto;max-width:180mm;color:#121212;font:14px/1.4 Arial,sans-serif;overflow-wrap:anywhere}
header{border-bottom:2px solid #111;padding:12px 0;font-weight:700;display:flex;justify-content:space-between}header span{color:#666;font-weight:400}h1{font-size:28px;letter-spacing:-1px;margin:22px 0 10px}
section{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;margin:0 0 24px}section b,small{display:block;color:#555;font-size:12px}
table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{padding:9px;border-bottom:1px solid #ddd;text-align:right;vertical-align:top}th{background:#f4f4f4}td:first-child,th:first-child{text-align:left;width:48%}th:nth-child(2){width:12%}small{margin-top:3px}
tr,aside,footer{break-inside:avoid}aside{margin:16px 0 20px auto;width:65%}aside div{display:flex;justify-content:space-between;gap:10px;padding:4px 0}aside b{text-align:right}.large{font-size:18px;font-weight:bold;border-bottom:1px solid #121212}
footer{border-top:1px solid #ddd;padding-top:10px;font-size:12px;color:#555}
</style></head><body><header>PharmaPro Owner <span>Owner reference · PKR</span></header><h1>${title}</h1><section>${details}</section><table><thead><tr><th>Description</th><th>Qty</th><th>${purchase ? 'Cost' : 'Price'}</th><th>${purchase || sale ? 'Total' : 'Refund'}</th></tr></thead><tbody>${lines}<tr><td colspan="4"><b>Items ${record.lines.length} · Quantity ${quantity}</b></td></tr></tbody></table><aside>${totals}</aside>
<footer>Software Developed by <b>Behtreen Softwares</b> (+92-325-5871059)</footer></body></html>`;
}
