import { karachiToday, timeOf } from '../format';

export type DemandLine = { name: string; unit: string; quantity: string };
export type Demand = {
  id: string;
  version: number;
  supplier: string;
  notes: string;
  updated: string;
  lines: DemandLine[];
};
export type Paper = 'A4' | '58' | '80';
export const emptyLine = (): DemandLine => ({ name: '', unit: '', quantity: '1' });
export function newDemand(): Demand {
  return { id: '', version: 0, supplier: '', notes: '', updated: '', lines: [] };
}

export function lineProblem(l: DemandLine) {
  if (!l.name.trim() || l.name.length > 480) return 'Enter an item name.';
  if (l.unit.length > 96) return 'Shorten the pack description.';
  if (!/^[0-9]{1,6}$/.test(l.quantity) || Number(l.quantity) < 1)
    return 'Use a whole quantity from 1 to 999,999.';
  return '';
}
export function demandProblem(d: Demand) {
  if (!d.supplier.trim() || d.supplier.length > 200) return 'Enter a supplier.';
  if (!d.lines.length || d.lines.length > 200) return 'Add between 1 and 200 items.';
  if (d.notes.length > 400) return 'Shorten the supplier notes.';
  return d.lines.map(lineProblem).find(Boolean) ?? '';
}
export function revise(history: Demand[], draft: Demand, now = new Date()) {
  const error = demandProblem(draft);
  if (error) throw Error(error);
  if (draft.id && history.find((d) => d.id === draft.id)?.version !== draft.version)
    throw Error('This demand was changed. Open the latest copy from history.');
  const record = {
    ...draft,
    id: draft.id || now.getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    supplier: draft.supplier.trim(),
    notes: draft.notes.trim(),
    version: draft.version + 1,
    updated: now.toISOString(),
    lines: draft.lines.map((l) => ({
      name: l.name.trim(),
      unit: l.unit.trim() || 'Piece',
      quantity: String(Number(l.quantity)),
    })),
  };
  return [record, ...history.filter((d) => d.id !== record.id)];
}
export function matching(history: Demand[], supplier: string, query: string) {
  const q = query.trim().toLowerCase();
  return history.filter(
    (d) =>
      (!supplier || d.supplier === supplier) &&
      (!q ||
        [d.supplier, d.notes, ...d.lines.map((l) => l.name)].some((v) =>
          v.toLowerCase().includes(q),
        )),
  );
}
export function dateLabel(d: Demand) {
  return karachiToday(new Date(d.updated)) + ' · ' + timeOf(d.updated) + ' PKT';
}
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
export function demandHtml(d: Demand, paper: Paper) {
  const error = demandProblem(d);
  if (error) throw Error(error);
  const thermal = paper !== 'A4';
  const width = paper === '58' ? 48 : 70;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Supplier demand</title><style>
 @page{size:${thermal ? 'auto' : 'A4'};margin:${thermal ? '0' : '14mm'}}
 body{font:${thermal ? '10' : '11'}pt Arial,sans-serif;color:#111;overflow-wrap:anywhere;${thermal ? 'margin:2mm;width:' + width + 'mm' : 'margin:0'}}
 header{border-bottom:2px solid;padding-bottom:10px}h1{font-size:${thermal ? '15' : '24'}pt;margin-bottom:6px}
 h2{font-size:13pt}p{white-space:pre-wrap}small{font-size:9pt}table{border-collapse:collapse;width:100%;table-layout:fixed}
 th,td{text-align:left;border-bottom:1px solid #aaa;padding:9px 4px}td:last-child,th:last-child{text-align:right;width:16%}th:first-child{width:56%}
 tr,section{break-inside:avoid}section{padding:7px 0;border-bottom:1px dashed}footer{margin-top:12px}
 </style></head><body>
 <header><h1>Supplier demand</h1><small>${esc(dateLabel(d))}<br>Ref ${esc(d.id)} · v${d.version}</small></header>
 <h2>To ${esc(d.supplier)}</h2>
 ${thermal ? d.lines.map((l, i) => `<section>${i + 1}. ${esc(l.name)}<br><b>${esc(l.quantity)} × ${esc(l.unit || 'Piece')}</b></section>`).join('') : `<table><thead><tr><th>Item</th><th>Pack or unit</th><th>Quantity</th></tr></thead><tbody>${d.lines.map((l, i) => `<tr><td>${i + 1}. ${esc(l.name)}</td><td>${esc(l.unit || 'Piece')}</td><td><b>${esc(l.quantity)}</b></td></tr>`).join('')}</tbody></table>`}
 <footer>${d.lines.length} ${d.lines.length === 1 ? 'item' : 'items'}${d.notes ? '<p><b>Notes</b><br>' + esc(d.notes) + '</p>' : ''}</footer></body></html>`;
}

// Store only account-scoped data. SecureStore has small per-value limits on some phones.
// Publish a new pointer last, so a failed write cannot replace a complete history.
export interface StorageAdapter {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}
export function storageScope(server: string, account: string) {
  const encode = (s: string) => Array.from(s, (c) => c.codePointAt(0)!.toString(16)).join('-');
  return 'demands.1.' + encode(server) + '.' + encode(account);
}
function keys(scope: string, head: string | null) {
  if (head === null) return [];
  const [key, count, extra] = head.split(':');
  if (
    extra !== undefined ||
    !key ||
    !/^[a-z0-9]+$/.test(key) ||
    !count ||
    !/^\d+$/.test(count) ||
    Number(count) < 1 ||
    Number(count) > 100000
  )
    throw Error('Saved demand index is damaged.');
  return Array.from({ length: Number(count) }, (_, i) => scope + '.' + key + '.' + i);
}
export async function readHistory(storage: StorageAdapter, scope: string) {
  const head = await storage.get(scope);
  if (head === null) return [] as Demand[];
  const pieces: string[] = [];
  for (const k of keys(scope, head)) {
    const part = await storage.get(k);
    if (!part) throw Error('Saved demand history is incomplete.');
    pieces.push(part);
  }
  const history: Demand[] = JSON.parse(pieces.join(''));
  if (
    !Array.isArray(history) ||
    new Set(history.map((d) => d.id)).size !== history.length ||
    history.some(
      (d) =>
        !d.id ||
        !Number.isSafeInteger(d.version) ||
        d.version < 1 ||
        !Number.isFinite(Date.parse(d.updated)) ||
        demandProblem(d),
    )
  )
    throw Error('Saved demand history is invalid.');
  return history;
}
const writing = new Set<string>();
export async function saveDemand(storage: StorageAdapter, scope: string, draft: Demand) {
  if (writing.has(scope)) throw Error('Please wait for the previous save to finish.');
  writing.add(scope);
  let pending: string[] = [];
  try {
    const old = await storage.get(scope);
    const history = revise(await readHistory(storage, scope), draft);
    const data = Array.from(JSON.stringify(history));
    const count = Math.ceil(data.length / 440);
    const head = Date.now().toString(36) + Math.random().toString(36).slice(2) + ':' + count;
    pending = keys(scope, head);
    for (const [i, k] of pending.entries())
      await storage.put(k, data.slice(i * 440, i * 440 + 440).join(''));
    await storage.put(scope, head);
    pending = [];
    for (const k of keys(scope, old)) await storage.remove(k).catch(() => undefined);
    return history;
  } finally {
    for (const k of pending) await storage.remove(k).catch(() => undefined);
    writing.delete(scope);
  }
}
import type { ProductStock } from '../api';

// The API labels stock low at or below the threshold. Recommend the smallest order
// that lifts sellable stock above that threshold, rounded up to a whole pack.
export function restockQuantity(
  stock: Pick<ProductStock, 'status' | 'sellableBase' | 'lowStockThresholdBase'>,
  pack = 1,
) {
  const target = stock.lowStockThresholdBase;
  if (
    !['out', 'low', 'expired_only'].includes(stock.status) ||
    target === null ||
    target < 0 ||
    !Number.isSafeInteger(target) ||
    target >= Number.MAX_SAFE_INTEGER ||
    !Number.isSafeInteger(pack) ||
    pack < 1 ||
    !Number.isSafeInteger(stock.sellableBase) ||
    stock.sellableBase < 0 ||
    stock.sellableBase > target
  )
    return '';
  const qty = Math.ceil((target + 1 - stock.sellableBase) / pack);
  return qty > 999999 ? '' : String(qty);
}
