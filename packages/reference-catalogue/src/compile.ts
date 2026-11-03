import { createHash } from 'node:crypto';
import { createReadStream, existsSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createGunzip } from 'node:zlib';
import { CsvError, nullable, readCsv } from './csv.ts';
import { SCHEMA_SQL, REFERENCE_SCHEMA_VERSION } from './schema.ts';

/**
 * Compiles the joined catalogue CSV (one row per exact pack × price observation) into the
 * compact, indexed, read-only SQLite bundle shipped with every installer.
 *
 * Rules (see docs/REFERENCE_CATALOGUE.md):
 * - Entities are rebuilt by stable ID (medicine, pack, price observation, supplier, source,
 *   review issue). A repeated ID must carry the same payload; a differing payload is QUARANTINED
 *   with both versions and the first one is kept. Never "last row wins".
 * - \N is null. Money stays integer paisa. Registration numbers stay text (leading zeros).
 * - Nested JSON cells must parse; a row with an invalid JSON cell is quarantined whole.
 * - Nothing is derived: no strips, no unit prices, no barcodes, no strength from pack size.
 * - Output is deterministic: rows are inserted in id order and the file is VACUUMed.
 */
export const MEDICINE_COLS = [
  'registration_number',
  'product_name',
  'brand_name',
  'manufacturer',
  'manufacturer_as_listed',
  'manufacturer_licence',
  'marketing_company',
  'composition_raw',
  'country',
  'verification_status',
  'field_evidence',
  'generic_name',
  'active_ingredients',
  'strength',
  'dosage_form',
  'route',
  'release_type',
  'coating',
  'preparation_form',
] as const;
/** Batch-02 verification columns carry pack-level checks too, so they are stored per pack. */
export const VERIFY_COLS = [
  'additional_verification_status',
  'additional_verification_checks_json',
  'additional_verification_sources_json',
  'reviewed_enrichment_proposals_json',
  'reviewed_findings_json',
] as const;
export const PACK_COLS = [
  'pack_outer_packaging',
  'pack_inner_packaging',
  'pack_inner_packs_per_outer',
  'pack_units_per_inner',
  'pack_total_units',
  'pack_unit_kind',
  'pack_container_quantity',
  'pack_container_unit',
  'pack_containers_per_outer',
  'pack_pack_description_raw',
  'pack_hierarchy_confirmed',
  'pack_conversion_status',
  'pack_verification_status',
  'pack_field_evidence',
  'pack_sale_unit_conversion',
] as const;
export const PRICE_COLS = [
  'price_price_type',
  'price_amount_paisa',
  'price_currency',
  'price_price_basis',
  'price_basis_quantity',
  'price_observed_at',
  'price_effective_date',
  'price_availability',
  'price_minimum_order_quantity',
  'price_stated_discount',
  'price_bonus_stock',
  'price_tax_conditions',
  'price_shipping_conditions',
  'price_purchase_conditions',
  'price_source_ids',
  'price_verification_status',
  'supplier_id',
  'documented_buying_price_paisa',
] as const;
export const SUPPLIER_COLS = [
  'supplier_business_name',
  'supplier_website',
  'supplier_business_type',
  'supplier_authorized_distributor',
  'supplier_phone',
  'supplier_email',
  'supplier_address',
  'supplier_service_areas',
  'supplier_authorization_scope',
  'supplier_authorization_evidence_source_id',
  'supplier_source_ids',
  'supplier_verification_status',
] as const;
const JSON_COLS = new Set([
  'field_evidence',
  'active_ingredients',
  'additional_verification_checks_json',
  'additional_verification_sources_json',
  'reviewed_enrichment_proposals_json',
  'reviewed_findings_json',
  'pack_field_evidence',
  'pack_sale_unit_conversion',
  'price_source_ids',
  'supplier_source_ids',
  'all_linked_sources_json',
  'review_issues_json',
]);
const REQUIRED = [
  'medicine_id',
  'pack_id',
  'price_observation_id',
  'row_id',
  ...MEDICINE_COLS,
  ...PACK_COLS,
  ...VERIFY_COLS,
  ...PRICE_COLS,
  'all_linked_sources_json',
  'review_issues_json',
  'data_research_date',
];

type Rec = Record<string, string | null>;
export interface Quarantine {
  ref: string;
  entity: string;
  reason: string;
  payload: string;
}
export interface CompileResult {
  counts: Record<string, number>;
  quarantined: Quarantine[];
  sourceSha256: string;
  bundleSha256: string;
  datasetVersion: string;
}

const canon = (o: unknown) => JSON.stringify(o);
const INT = /^-?\d+$/;

async function* lines(file: string) {
  const s = createReadStream(file);
  yield* file.endsWith('.gz') ? s.pipe(createGunzip()) : s;
}

export async function compileCatalogue(
  input: string,
  output: string,
  opts: { datasetVersion?: string } = {},
): Promise<CompileResult> {
  const hash = createHash('sha256');
  async function* hashed() {
    for await (const c of lines(input)) {
      hash.update(c as Buffer);
      yield c as Buffer;
    }
  }

  const medicines = new Map<string, { key: string; rec: Rec }>();
  const packs = new Map<string, { key: string; medicine: string; rec: Rec }>();
  const prices = new Map<string, { key: string; pack: string; medicine: string; rec: Rec }>();
  const suppliers = new Map<string, { key: string; rec: Rec }>();
  const sources = new Map<string, { key: string; obj: Record<string, unknown> }>();
  const issues = new Map<string, { key: string; obj: Record<string, unknown> }>();
  const quarantined: Quarantine[] = [];
  let header: string[] | null = null;
  let rows = 0;
  let researchDate: string | null = null;

  const keep = <T extends { key: string }>(
    map: Map<string, T>,
    id: string,
    value: T,
    entity: string,
    ref: string,
  ) => {
    const prev = map.get(id);
    if (!prev) map.set(id, value);
    else if (prev.key !== value.key)
      quarantined.push({
        ref,
        entity: `${entity}:${id}`,
        reason: 'conflicting repeated payload (first kept)',
        payload: canon({ kept: JSON.parse(prev.key), rejected: JSON.parse(value.key) }),
      });
  };

  try {
    for await (const { n, fields } of readCsv(hashed())) {
      if (!header) {
        header = fields;
        const missing = REQUIRED.filter((c) => !header!.includes(c));
        if (missing.length) throw new Error(`Input is missing columns: ${missing.join(', ')}`);
        continue;
      }
      if (fields.length === 1 && fields[0] === '') continue; // trailing blank line
      const ref = `record ${n}`;
      if (fields.length !== header.length) {
        quarantined.push({
          ref,
          entity: 'row',
          reason: `expected ${header.length} fields, found ${fields.length}`,
          payload: fields.slice(0, 4).join(','),
        });
        continue;
      }
      const r: Rec = {};
      header.forEach((h, i) => (r[h] = nullable(fields[i])));
      // Validate nested JSON and integer money/ids before accepting any part of the row.
      let bad: string | null = null;
      const parsed: Record<string, unknown> = {};
      for (const c of JSON_COLS) {
        const v = r[c];
        if (v === null || v === undefined) continue;
        try {
          parsed[c] = JSON.parse(v);
        } catch {
          bad = `invalid JSON in ${c}`;
          break;
        }
      }
      for (const c of ['price_amount_paisa', 'documented_buying_price_paisa'])
        if (!bad && r[c] !== null && r[c] !== undefined && !INT.test(r[c]!))
          bad = `${c} is not integer paisa`;
      if (!bad && (!r['medicine_id'] || !r['pack_id'] || !r['price_observation_id']))
        bad = 'missing a stable id';
      if (bad) {
        quarantined.push({
          ref: `${ref} ${r['row_id'] ?? ''}`.trim(),
          entity: 'row',
          reason: bad,
          payload: fields.slice(0, 4).join(','),
        });
        continue;
      }
      rows++;
      researchDate ??= r['data_research_date'] ?? null;
      const med = r['medicine_id']!;
      const pack = r['pack_id']!;
      const price = r['price_observation_id']!;
      const pick = (cols: readonly string[]) =>
        Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));
      const mRec = pick(MEDICINE_COLS);
      keep(medicines, med, { key: canon(mRec), rec: mRec }, 'medicine', ref);
      const pRec = pick([...PACK_COLS, ...VERIFY_COLS]);
      keep(
        packs,
        pack,
        { key: canon({ medicine: med, ...pRec }), medicine: med, rec: pRec },
        'pack',
        ref,
      );
      const prRec = pick(PRICE_COLS);
      keep(
        prices,
        price,
        { key: canon({ pack, med, ...prRec }), pack, medicine: med, rec: prRec },
        'price',
        ref,
      );
      if (r['supplier_id']) {
        const sRec = pick(SUPPLIER_COLS);
        keep(suppliers, r['supplier_id'], { key: canon(sRec), rec: sRec }, 'supplier', ref);
      }
      for (const col of ['all_linked_sources_json', 'additional_verification_sources_json']) {
        const list = parsed[col];
        if (Array.isArray(list))
          for (const s of list as Array<Record<string, unknown>>) {
            const id = typeof s['source_id'] === 'string' ? (s['source_id'] as string) : null;
            if (id) keep(sources, id, { key: canon(s), obj: s }, 'source', ref);
          }
      }
      const iss = parsed['review_issues_json'];
      if (Array.isArray(iss))
        for (const o of iss as Array<Record<string, unknown>>) {
          const id = typeof o['review_id'] === 'string' ? (o['review_id'] as string) : null;
          if (id) keep(issues, id, { key: canon(o), obj: o }, 'review_issue', ref);
        }
    }
  } catch (e) {
    if (e instanceof CsvError)
      throw new Error(`Malformed CSV at ${e.message}; nothing was compiled.`);
    throw e;
  }
  if (!header) throw new Error('Input is empty.');

  const sourceSha256 = hash.digest('hex');
  const datasetVersion = opts.datasetVersion ?? researchDate ?? 'unknown';
  const tmp = `${output}.partial`;
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
  db.exec(SCHEMA_SQL);
  db.exec('BEGIN');
  const sorted = <T>(m: Map<string, T>) =>
    [...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const ins = (table: string, cols: string[]) =>
    db.prepare(
      `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    );
  const strip = (c: string) => c.replace(/^(pack_|price_|supplier_)/, '').replace(/_json$/, '');

  const mCols = ['id', ...MEDICINE_COLS.map(strip)];
  const mIns = ins('medicines', mCols);
  for (const [id, { rec }] of sorted(medicines))
    mIns.run(id, ...MEDICINE_COLS.map((c) => rec[c] ?? null));

  const pCols = ['id', 'medicine_id', ...PACK_COLS.map(strip), ...VERIFY_COLS.map(strip)];
  const pIns = ins('packs', pCols);
  for (const [id, { medicine, rec }] of sorted(packs))
    pIns.run(id, medicine, ...[...PACK_COLS, ...VERIFY_COLS].map((c) => rec[c] ?? null));

  const prCols = [
    'id',
    'pack_id',
    'medicine_id',
    ...PRICE_COLS.map((c) =>
      c === 'price_price_type'
        ? 'price_type'
        : c === 'price_price_basis'
          ? 'price_basis'
          : strip(c),
    ),
  ];
  const prIns = ins('prices', prCols);
  for (const [id, { pack, medicine, rec }] of sorted(prices))
    prIns.run(
      id,
      pack,
      medicine,
      ...PRICE_COLS.map((c) => {
        const v = rec[c] ?? null;
        return v !== null &&
          v !== undefined &&
          (c === 'price_amount_paisa' || c === 'documented_buying_price_paisa')
          ? Number(v)
          : v;
      }),
    );

  const sCols = ['id', ...SUPPLIER_COLS.map(strip)];
  const sIns = ins('suppliers', sCols);
  for (const [id, { rec }] of sorted(suppliers))
    sIns.run(id, ...SUPPLIER_COLS.map((c) => rec[c] ?? null));

  const srcIns = ins('sources', [
    'id',
    'url',
    'retrieved_at',
    'source_type',
    'publisher',
    'supporting_text',
    'payload',
  ]);
  const str = (v: unknown) =>
    typeof v === 'string' ? v : v === null || v === undefined ? null : JSON.stringify(v);
  for (const [id, { obj }] of sorted(sources)) {
    let host: string | null = null;
    try {
      host = typeof obj['url'] === 'string' ? new URL(obj['url'] as string).hostname : null;
    } catch {
      host = null;
    }
    srcIns.run(
      id,
      str(obj['url']),
      str(obj['retrieved_at']),
      str(obj['source_type']),
      host,
      str(obj['supporting_text']),
      JSON.stringify(obj),
    );
  }
  const iIns = ins('review_issues', [
    'id',
    'entity_type',
    'entity_id',
    'issue_code',
    'status',
    'payload',
  ]);
  for (const [id, { obj }] of sorted(issues))
    iIns.run(
      id,
      str(obj['entity_type']),
      str(obj['entity_id']),
      str(obj['issue_code']),
      str(obj['status']),
      JSON.stringify(obj),
    );
  const qIns = ins('quarantine', ['ref', 'entity', 'reason', 'payload']);
  for (const q of quarantined) qIns.run(q.ref, q.entity, q.reason, q.payload);

  db.exec(`INSERT INTO medicine_search (rowid, product_name, brand_name, generic_name, composition_raw, registration_number, companies)
           SELECT rowid, coalesce(product_name,''), coalesce(brand_name,''), coalesce(generic_name,''), coalesce(composition_raw,''),
                  coalesce(registration_number,''), trim(coalesce(manufacturer,'') || ' ' || coalesce(marketing_company,''))
             FROM medicines`);
  const counts = {
    rows,
    medicines: medicines.size,
    packs: packs.size,
    prices: prices.size,
    suppliers: suppliers.size,
    sources: sources.size,
    review_issues: issues.size,
    quarantined: quarantined.length,
  };
  const meta = ins('meta', ['key', 'value']);
  meta.run('schema_version', String(REFERENCE_SCHEMA_VERSION));
  meta.run('dataset_version', datasetVersion);
  meta.run('source_sha256', sourceSha256);
  meta.run('counts', JSON.stringify(counts));
  db.exec('COMMIT');
  db.exec("INSERT INTO medicine_search(medicine_search) VALUES ('optimize')");
  db.exec('VACUUM');
  db.close();

  // Content hash of the bundle (deterministic for the same input).
  const bh = createHash('sha256');
  for await (const c of createReadStream(tmp)) bh.update(c as Buffer);
  const bundleSha256 = bh.digest('hex');
  if (existsSync(output)) rmSync(output);
  renameSync(tmp, output);
  return { counts, quarantined, sourceSha256, bundleSha256, datasetVersion };
}
