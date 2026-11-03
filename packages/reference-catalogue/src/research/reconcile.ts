import { DatabaseSync } from 'node:sqlite';
import type { DrapRow } from './drap.ts';

/**
 * Reconciles a fresh DRAP pass with the compiled bundle. Conservative matching: registration +
 * normalised product name + normalised pack text must all agree; anything else is "new" or
 * "ambiguous" for review. Produces PROPOSALS only — nothing is applied to the bundle silently.
 * Old observations are never deleted: a changed price becomes an additional dated observation.
 */
export const norm = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .replace(/&#039;|’/g, "'")
    .replace(/[^a-z0-9.'/]+/g, ' ')
    .trim();

export interface Reconciliation {
  freshRows: number;
  unchanged: number;
  newPriceObservations: Array<{
    medicineId: string;
    packId: string;
    registration: string | null;
    product: string;
    pack: string | null;
    oldPaisa: number | null;
    oldEffective: string | null;
    newPaisa: number | null;
    newEffective: string | null;
    source: string;
  }>;
  newRecords: Array<DrapRow & { source: string }>;
  ambiguous: Array<DrapRow & { source: string; candidates: number }>;
  notSeen: Array<{
    medicineId: string;
    packId: string;
    registration: string | null;
    product: string | null;
    pack: string | null;
  }>;
  duplicateFreshRows: number;
}

export function reconcile(
  bundle: string,
  fresh: Array<DrapRow & { source: string }>,
): Reconciliation {
  const db = new DatabaseSync(bundle, { readOnly: true });
  const rows = db
    .prepare(
      `SELECT m.id mid, p.id pid, m.registration_number reg, m.product_name name, p.pack_description_raw pack,
              (SELECT amount_paisa FROM prices x WHERE x.pack_id = p.id AND x.price_type = 'drap_published_retail'
                 ORDER BY effective_date DESC, observed_at DESC LIMIT 1) amount,
              (SELECT effective_date FROM prices x WHERE x.pack_id = p.id AND x.price_type = 'drap_published_retail'
                 ORDER BY effective_date DESC, observed_at DESC LIMIT 1) eff
         FROM packs p JOIN medicines m ON m.id = p.medicine_id
        WHERE EXISTS (SELECT 1 FROM prices x WHERE x.pack_id = p.id AND x.price_type = 'drap_published_retail')`,
    )
    .all() as Array<{
    mid: string;
    pid: string;
    reg: string | null;
    name: string | null;
    pack: string | null;
    amount: number | null;
    eff: string | null;
  }>;
  db.close();
  const index = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.reg ?? ''}|${norm(r.name)}|${norm(r.pack)}`;
    index.set(k, [...(index.get(k) ?? []), r]);
  }
  const seen = new Set<string>();
  const freshKeys = new Set<string>();
  const out: Reconciliation = {
    freshRows: fresh.length,
    unchanged: 0,
    newPriceObservations: [],
    newRecords: [],
    ambiguous: [],
    notSeen: [],
    duplicateFreshRows: 0,
  };
  for (const f of fresh) {
    const k = `${f.registrationNumber ?? ''}|${norm(f.productName)}|${norm(f.packSize)}`;
    const dedupe = `${k}|${f.pricePaisa}|${f.effectiveDate}`;
    if (freshKeys.has(dedupe)) {
      out.duplicateFreshRows++;
      continue;
    }
    freshKeys.add(dedupe);
    const hits = index.get(k) ?? [];
    if (hits.length === 0) out.newRecords.push(f);
    else if (hits.length > 1) out.ambiguous.push({ ...f, candidates: hits.length });
    else {
      const h = hits[0]!;
      seen.add(h.pid);
      if (h.amount === f.pricePaisa && h.eff === f.effectiveDate) out.unchanged++;
      else
        out.newPriceObservations.push({
          medicineId: h.mid,
          packId: h.pid,
          registration: h.reg,
          product: f.productName,
          pack: f.packSize,
          oldPaisa: h.amount,
          oldEffective: h.eff,
          newPaisa: f.pricePaisa,
          newEffective: f.effectiveDate,
          source: f.source,
        });
    }
  }
  for (const r of rows)
    if (!seen.has(r.pid))
      out.notSeen.push({
        medicineId: r.mid,
        packId: r.pid,
        registration: r.reg,
        product: r.name,
        pack: r.pack,
      });
  return out;
}
