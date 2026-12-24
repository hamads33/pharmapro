import { karachiToday } from './format';

export type Window = 'today' | '7d' | '30d' | '90d' | 'month' | 'year';
export function businessRange(period: Window, today = karachiToday()) {
  const days = period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 90;
  const from =
    period === 'year'
      ? today.slice(0, 4) + '-01-01'
      : period === 'month'
        ? today.slice(0, 7) + '-01'
        : new Date(Date.parse(today + 'T00:00:00Z') - (days - 1) * 86400000)
            .toISOString()
            .slice(0, 10);
  return { from, to: today };
}
export interface Invoice {
  id: string;
  supplierName: string;
  supplierInvoiceNo: string;
  invoiceDate: string;
  postedAt: string;
  totalCostPaisa: number;
  lineCount: number;
}
export interface InvoiceDetail extends Invoice {
  notes: string | null;
  lines: Array<{
    lineNo: number;
    productName: string;
    unitLabel: string | null;
    quantity: number;
    baseQuantity: number;
    baseUnitPlural: string;
    unitCostPaisa: number;
    lineCostPaisa: number;
    batchNo: string;
    expiryDate: string | null;
  }>;
}
export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  purchaseCount: number;
  totalCostPaisa: number;
  lastPurchaseAt: string | null;
}
export interface Cashier {
  cashierId: string;
  cashierName: string;
  grossPaisa: number;
  salesCount: number;
}
export function sortedSuppliers(list: Supplier[], q: string, bySpend: boolean) {
  const needle = q.trim().toLowerCase();
  return list
    .filter((r) => [r.name, r.phone ?? ''].some((v) => v.toLowerCase().includes(needle)))
    .sort((a, b) => (bySpend ? b.totalCostPaisa - a.totalCostPaisa : a.name.localeCompare(b.name)));
}
