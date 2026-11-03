/**
 * Read-only reference bundle schema (separate file from the pharmacy's database). Customer data
 * never lives here; the link from a reference pack to a pharmacy product is stored in the
 * pharmacy database (migration 0018).
 */
export const REFERENCE_SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT;

-- Medicine identity: product/strength/form/route/release + structured ingredients (JSON).
CREATE TABLE medicines (
  id TEXT PRIMARY KEY NOT NULL,
  registration_number TEXT,          -- text: leading zeros are meaningful
  product_name TEXT, brand_name TEXT,
  manufacturer TEXT, manufacturer_as_listed TEXT, manufacturer_licence TEXT, marketing_company TEXT,
  composition_raw TEXT, country TEXT, verification_status TEXT, field_evidence TEXT,
  generic_name TEXT, active_ingredients TEXT,
  strength TEXT, dosage_form TEXT, route TEXT, release_type TEXT, coating TEXT, preparation_form TEXT,
  additional_verification_status TEXT, additional_verification_checks TEXT,
  additional_verification_sources TEXT, reviewed_enrichment_proposals TEXT, reviewed_findings TEXT
) STRICT;
CREATE INDEX medicines_registration ON medicines (registration_number);

-- Exact pack variants. Unknown counts stay NULL; nothing is derived.
CREATE TABLE packs (
  id TEXT PRIMARY KEY NOT NULL,
  medicine_id TEXT NOT NULL REFERENCES medicines (id),
  outer_packaging TEXT, inner_packaging TEXT, inner_packs_per_outer TEXT, units_per_inner TEXT,
  total_units TEXT, unit_kind TEXT, container_quantity TEXT, container_unit TEXT,
  containers_per_outer TEXT, pack_description_raw TEXT, hierarchy_confirmed TEXT,
  conversion_status TEXT, verification_status TEXT, field_evidence TEXT, sale_unit_conversion TEXT,
  -- Batch-02 multi-source checks (medicine- and pack-level), proposals and reviewed findings.
  additional_verification_status TEXT, additional_verification_checks TEXT,
  additional_verification_sources TEXT, reviewed_enrichment_proposals TEXT, reviewed_findings TEXT
) STRICT;
CREATE INDEX packs_medicine ON packs (medicine_id);

-- Dated price observations; each survives exactly once. Types stay distinct (DRAP retail, seller...).
CREATE TABLE prices (
  id TEXT PRIMARY KEY NOT NULL,
  pack_id TEXT NOT NULL REFERENCES packs (id),
  medicine_id TEXT NOT NULL REFERENCES medicines (id),
  price_type TEXT, amount_paisa INTEGER, currency TEXT, price_basis TEXT, basis_quantity TEXT,
  observed_at TEXT, effective_date TEXT, availability TEXT, minimum_order_quantity TEXT,
  stated_discount TEXT, bonus_stock TEXT, tax_conditions TEXT, shipping_conditions TEXT,
  purchase_conditions TEXT, source_ids TEXT, verification_status TEXT, supplier_id TEXT,
  documented_buying_price_paisa INTEGER
) STRICT;
CREATE INDEX prices_pack ON prices (pack_id);
CREATE INDEX prices_medicine ON prices (medicine_id);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY NOT NULL,
  business_name TEXT, website TEXT, business_type TEXT, authorized_distributor TEXT, phone TEXT,
  email TEXT, address TEXT, service_areas TEXT, authorization_scope TEXT,
  authorization_evidence_source_id TEXT, source_ids TEXT, verification_status TEXT
) STRICT;

CREATE TABLE sources (
  id TEXT PRIMARY KEY NOT NULL,
  url TEXT, retrieved_at TEXT, source_type TEXT, publisher TEXT, supporting_text TEXT, payload TEXT NOT NULL
) STRICT;

CREATE TABLE review_issues (
  id TEXT PRIMARY KEY NOT NULL,
  entity_type TEXT, entity_id TEXT, issue_code TEXT, status TEXT, payload TEXT NOT NULL
) STRICT;
CREATE INDEX review_issues_entity ON review_issues (entity_id);

-- Input rows/entities that could not be accepted, with the reason.
CREATE TABLE quarantine (ref TEXT NOT NULL, entity TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT NOT NULL) STRICT;

CREATE VIRTUAL TABLE medicine_search USING fts5 (
  product_name, brand_name, generic_name, composition_raw, registration_number, companies,
  content = 'medicines', tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
`;
