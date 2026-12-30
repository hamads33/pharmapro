import { DatabaseSync } from 'node:sqlite';
import { REFERENCE_SCHEMA_VERSION } from './schema';

/**
 * Read-only access to a compiled reference bundle. Search returns NARROW rows (no evidence JSON);
 * the full record (ingredients, packs, prices, sources, review issues) is loaded on demand.
 */
export interface ReferenceSearchRow {
  medicineId: string;
  productName: string | null;
  strength: string | null;
  dosageForm: string | null;
  genericName: string | null;
  registrationNumber: string | null;
  manufacturer: string | null;
  packCount: number;
  latestRetailPaisa: number | null;
}
export interface ReferenceMeta {
  datasetVersion: string;
  schemaVersion: number;
  sourceSha256: string;
  counts: Record<string, number>;
}
type Row = Record<string, string | number | null>;

const selectable = `NOT EXISTS (
  SELECT 1 FROM review_issues ri WHERE ri.entity_id=m.id
  AND ri.issue_code='identity_conflict' AND ri.status='open'
)`;

const json = (v: unknown): unknown => {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
/** FTS5 query from free text: each word becomes a quoted prefix term (no operator injection). */
export function ftsQuery(text: string): string | null {
  const words = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.map((w) => `"${w.replace(/"/g, '')}"*`).join(' ');
}

export class ReferenceCatalogue {
  readonly db: DatabaseSync;
  readonly meta: ReferenceMeta;

  constructor(file: string) {
    this.db = new DatabaseSync(file, { readOnly: true });
    const m = Object.fromEntries(
      (
        this.db.prepare('SELECT key, value FROM meta').all() as Array<{
          key: string;
          value: string;
        }>
      ).map((r) => [r.key, r.value]),
    );
    if (Number(m['schema_version']) !== REFERENCE_SCHEMA_VERSION)
      throw new Error(`Unsupported reference schema ${m['schema_version']}`);
    this.meta = {
      datasetVersion: m['dataset_version'] ?? 'unknown',
      schemaVersion: Number(m['schema_version']),
      sourceSha256: m['source_sha256'] ?? '',
      counts: JSON.parse(m['counts'] ?? '{}') as Record<string, number>,
    };
  }

  close() {
    this.db.close();
  }

  selectableCount(): number {
    return (
      this.db.prepare(`SELECT count(*) n FROM medicines m WHERE ${selectable}`).get() as {
        n: number;
      }
    ).n;
  }

  /** Quick structural check (used before activating a bundle). */
  integrityOk(): boolean {
    const r = this.db.prepare('PRAGMA quick_check').get() as { quick_check: string };
    if (r.quick_check !== 'ok') return false;
    const n = (t: string) =>
      (this.db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n;
    return (
      n('medicines') === this.meta.counts['medicines'] &&
      n('packs') === this.meta.counts['packs'] &&
      n('prices') === this.meta.counts['prices']
    );
  }

  search(input: { query: string; form?: string | null; limit?: number; offset?: number }): {
    total: number;
    items: ReferenceSearchRow[];
  } {
    const limit = Math.min(Math.max(input.limit ?? 25, 1), 50);
    const offset = Math.max(input.offset ?? 0, 0);
    const q = input.query.trim();
    const form = input.form?.trim() || null;
    const reg = /^\d{3,}$/.test(q) ? q : null;
    const fts = reg ? null : ftsQuery(q);
    const where: string[] = [selectable];
    const params: Array<string | number> = [];
    let from = 'medicines m';
    if (reg) {
      where.push('m.registration_number = ?');
      params.push(reg);
    } else if (fts) {
      from = 'medicine_search s JOIN medicines m ON m.rowid = s.rowid';
      where.push('medicine_search MATCH ?');
      params.push(fts);
    }
    if (form) {
      where.push('lower(m.dosage_form) = lower(?)');
      params.push(form);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = fts && !reg ? 'ORDER BY s.rank, m.product_name' : 'ORDER BY m.product_name, m.id';
    const total = (
      this.db.prepare(`SELECT count(*) n FROM ${from} ${w}`).get(...params) as { n: number }
    ).n;
    const rows = this.db
      .prepare(
        `SELECT m.id, m.product_name, m.strength, m.dosage_form, m.generic_name, m.registration_number, m.manufacturer,
                (SELECT count(*) FROM packs p WHERE p.medicine_id = m.id) AS packs,
                CASE WHEN (SELECT count(*) FROM packs p WHERE p.medicine_id=m.id)=1 THEN
                  (SELECT CASE WHEN count(DISTINCT pr.amount_paisa)=1 AND min(pr.amount_paisa)>0
                    AND count(*)=count(pr.amount_paisa)
                    AND count(*)=sum(CASE WHEN pr.currency='PKR' AND pr.price_basis='listed_pack'
                      AND pr.basis_quantity='1' THEN 1 ELSE 0 END) THEN min(pr.amount_paisa) END
                   FROM prices pr WHERE pr.medicine_id=m.id AND pr.price_type='drap_published_retail'
                     AND pr.effective_date<=date('now','+5 hours')
                   GROUP BY pr.effective_date ORDER BY pr.effective_date DESC LIMIT 1)
                END AS retail
           FROM ${from} ${w} ${order} LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Row[];
    return {
      total,
      items: rows.map((r) => ({
        medicineId: r['id'] as string,
        productName: r['product_name'] as string | null,
        strength: r['strength'] as string | null,
        dosageForm: r['dosage_form'] as string | null,
        genericName: r['generic_name'] as string | null,
        registrationNumber: r['registration_number'] as string | null,
        manufacturer: r['manufacturer'] as string | null,
        packCount: Number(r['packs']),
        latestRetailPaisa:
          r['retail'] === null || r['retail'] === undefined ? null : Number(r['retail']),
      })),
    };
  }

  /** Distinct dosage forms (for the filter). */
  forms(): string[] {
    return (
      this.db
        .prepare(
          'SELECT DISTINCT lower(dosage_form) f FROM medicines WHERE dosage_form IS NOT NULL ORDER BY f',
        )
        .all() as Array<{ f: string }>
    ).map((r) => r.f);
  }

  details(medicineId: string) {
    const m = this.db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId) as
      Row | undefined;
    if (!m) return null;
    const packs = this.db
      .prepare('SELECT * FROM packs WHERE medicine_id = ? ORDER BY id')
      .all(medicineId) as Row[];
    const prices = this.db
      .prepare(
        'SELECT * FROM prices WHERE medicine_id = ? ORDER BY pack_id, effective_date DESC, observed_at DESC',
      )
      .all(medicineId) as Row[];
    const sourceIds = new Set<string>();
    for (const p of prices)
      for (const s of (json(p['source_ids']) as string[] | null) ?? []) sourceIds.add(s);
    const ev = json(m['field_evidence']) as Record<string, Array<{ source_id: string }>> | null;
    for (const list of Object.values(ev ?? {})) for (const e of list) sourceIds.add(e.source_id);
    const sources = sourceIds.size
      ? (this.db
          .prepare(
            `SELECT id, url, retrieved_at, source_type, publisher, supporting_text FROM sources WHERE id IN (SELECT value FROM json_each(?)) ORDER BY retrieved_at, id`,
          )
          .all(JSON.stringify([...sourceIds])) as Row[])
      : [];
    const ids = [medicineId, ...packs.map((p) => p['id'] as string)];
    const issues = this.db
      .prepare(
        'SELECT payload FROM review_issues WHERE entity_id IN (SELECT value FROM json_each(?)) ORDER BY id',
      )
      .all(JSON.stringify(ids)) as Array<{ payload: string }>;
    const supplierIds = [
      ...new Set(prices.map((p) => p['supplier_id']).filter(Boolean)),
    ] as string[];
    const suppliers = supplierIds.length
      ? (this.db
          .prepare('SELECT * FROM suppliers WHERE id IN (SELECT value FROM json_each(?))')
          .all(JSON.stringify(supplierIds)) as Row[])
      : [];
    return {
      medicine: {
        ...m,
        field_evidence: ev,
        active_ingredients: json(m['active_ingredients']),
      } as Record<string, unknown>,
      packs: packs.map((p) => ({
        ...p,
        field_evidence: json(p['field_evidence']),
        sale_unit_conversion: json(p['sale_unit_conversion']),
        additional_verification_checks: json(p['additional_verification_checks']),
        additional_verification_sources: json(p['additional_verification_sources']),
        reviewed_enrichment_proposals: json(p['reviewed_enrichment_proposals']),
        reviewed_findings: json(p['reviewed_findings']),
      })) as Array<Record<string, unknown>>,
      prices: prices.map((p) => ({ ...p, source_ids: json(p['source_ids']) })) as Array<
        Record<string, unknown>
      >,
      sources,
      reviewIssues: issues.map((i) => JSON.parse(i.payload) as Record<string, unknown>),
      suppliers,
    };
  }
}
