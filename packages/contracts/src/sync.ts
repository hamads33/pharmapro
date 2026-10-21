import { z } from 'zod';

/**
 * M3A cloud sync protocol (desktop → cloud, one pharmacy, one checkout installation).
 *
 * Change capture: SQLite triggers write every change of a synced table into `sync_journal` IN THE
 * SAME TRANSACTION as the business write, with the row frozen as JSON. Migration 0006 back-fills
 * a snapshot of every existing row first, so the journal is a complete, ordered replay of the
 * installation's business records. The desktop uploads the journal in order; the cloud ingests
 * each batch in one PostgreSQL transaction and acknowledges the highest sequence it stored.
 */

export const SYNC_PROTOCOL_VERSION = 1;
/** Version of the table specification below. Bump when a synced table's columns change. */
export const SYNC_SPEC_VERSION = 1;

export const SYNC_LIMITS = {
  /** Events per upload request. */
  maxBatchEvents: 500,
  /** Serialized size of one event's row data (bytes). Larger events are held locally as errors. */
  maxEventBytes: 64 * 1024,
  /** Request body size accepted by the server (bytes). */
  maxBatchBytes: 2 * 1024 * 1024,
  /** Upload request timeout on the desktop (ms). */
  requestTimeoutMs: 30_000,
  /** Retry backoff on the desktop (ms): doubles from min to max, with ±20 % jitter. */
  retryMinMs: 5_000,
  retryMaxMs: 5 * 60_000,
  /** Backoff after the server rejected events (needs a person; slow retry). */
  rejectedRetryMs: 15 * 60_000,
  /** Acknowledged journal rows are kept locally this long, then pruned. */
  localRetentionDays: 30,
  /** Pairing codes are valid for this long and can be used once. */
  pairingCodeMinutes: 15,
} as const;

type ColumnType = 'text' | 'int' | 'text?' | 'int?';

/** Audit actions that are never sent to the cloud (they may contain mistyped credentials). */
export const AUDIT_LOCAL_ONLY_ACTIONS = [
  'auth.sign_in_failed',
  'auth.authorization_failed',
  'auth.locked_out',
] as const;

export interface SyncTableSpec {
  /** SQLite table name; the cloud projection is `store_<name>`. */
  name: string;
  /** Single-column primary key. */
  key: string;
  /** Immutable tables only ever insert; mutable tables upsert (and may delete). */
  mutable: boolean;
  deletes?: boolean;
  /** Only rows matching this SQLite condition on NEW/OLD (written with `R.`) are synced. */
  where?: string;
  columns: Record<string, ColumnType>;
}

/**
 * Every synced table, in dependency order (also the order of the initial snapshot).
 * NOT synced, on purpose:
 * - users.username, password_hash, failed_attempts, locked_until (credentials / lockout state);
 * - sale_drafts (unfinished bills, not business records);
 * - stock_balances (derived; the cloud recomputes balances from movements and compares);
 * - sequences, schema_migrations (derived/local);
 * - print_jobs, print_attempts, printer_settings (this PC's printer operations);
 * - app_meta except the receipt prefix and the returns release policy.
 */
export const SYNC_TABLES: readonly SyncTableSpec[] = [
  {
    name: 'users',
    key: 'id',
    mutable: true,
    columns: {
      id: 'text',
      display_name: 'text',
      role: 'text',
      is_active: 'int',
      created_at: 'text',
      created_by: 'text?',
      updated_at: 'text',
    },
  },
  {
    name: 'products',
    key: 'id',
    mutable: true,
    columns: {
      id: 'text',
      brand_name: 'text',
      strength: 'text',
      dosage_form: 'text',
      generic_name: 'text?',
      manufacturer: 'text?',
      sku: 'text?',
      base_unit_plural: 'text',
      default_unit_id: 'text',
      low_stock_threshold_base: 'int?',
      is_active: 'int',
      created_at: 'text',
      created_by: 'text',
      updated_at: 'text',
      updated_by: 'text',
    },
  },
  {
    name: 'product_units',
    key: 'id',
    mutable: true,
    columns: {
      id: 'text',
      product_id: 'text',
      label: 'text',
      base_units_per_unit: 'int',
      price_paisa: 'int?',
      is_sellable: 'int',
      is_active: 'int',
      sort_order: 'int',
    },
  },
  {
    name: 'product_barcodes',
    key: 'code',
    mutable: true,
    deletes: true,
    columns: {
      code: 'text',
      product_id: 'text',
      unit_id: 'text',
      created_at: 'text',
      created_by: 'text',
    },
  },
  {
    name: 'product_price_history',
    key: 'id',
    mutable: false,
    columns: {
      id: 'int',
      product_id: 'text',
      unit_id: 'text',
      old_price_paisa: 'int?',
      new_price_paisa: 'int?',
      changed_at: 'text',
      changed_by: 'text',
    },
  },
  {
    name: 'suppliers',
    key: 'id',
    mutable: true,
    columns: {
      id: 'text',
      name: 'text',
      contact_person: 'text?',
      phone: 'text?',
      address: 'text?',
      notes: 'text?',
      is_active: 'int',
      created_at: 'text',
      created_by: 'text',
      updated_at: 'text',
      updated_by: 'text',
    },
  },
  {
    name: 'stock_batches',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      product_id: 'text',
      batch_no: 'text',
      expiry_date: 'text',
      created_at: 'text',
    },
  },
  {
    name: 'purchases',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      supplier_id: 'text',
      supplier_invoice_no: 'text',
      invoice_date: 'text',
      total_cost_paisa: 'int',
      notes: 'text?',
      posted_at: 'text',
      posted_by: 'text',
    },
  },
  {
    name: 'purchase_items',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      purchase_id: 'text',
      line_no: 'int',
      product_id: 'text',
      unit_id: 'text',
      quantity: 'int',
      base_quantity: 'int',
      unit_cost_paisa: 'int',
      line_cost_paisa: 'int',
      batch_id: 'text',
    },
  },
  {
    name: 'opening_stock_entries',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      product_id: 'text',
      unit_id: 'text',
      quantity: 'int',
      base_quantity: 'int',
      batch_id: 'text',
      unit_cost_paisa: 'int?',
      source_note: 'text',
      created_at: 'text',
      created_by: 'text',
    },
  },
  {
    name: 'stock_adjustments',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      product_id: 'text',
      batch_id: 'text',
      unit_id: 'text',
      unit_quantity: 'int',
      quantity_base: 'int',
      reason_code: 'text',
      note: 'text',
      created_at: 'text',
      created_by: 'text',
    },
  },
  {
    name: 'stock_movements',
    key: 'id',
    mutable: false,
    columns: {
      id: 'int',
      product_id: 'text',
      batch_id: 'text',
      kind: 'text',
      quantity_base: 'int',
      balance_after_base: 'int',
      source_id: 'text',
      unit_id: 'text',
      unit_quantity: 'int',
      reason: 'text?',
      user_id: 'text',
      occurred_at: 'text',
    },
  },
  {
    name: 'sales',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      receipt_seq: 'int',
      receipt_no: 'text',
      business_date: 'text',
      cashier_id: 'text',
      line_count: 'int',
      subtotal_paisa: 'int',
      discount_paisa: 'int',
      tax_paisa: 'int',
      total_paisa: 'int',
      payment_method: 'text',
      tendered_paisa: 'int',
      change_paisa: 'int',
      completed_at: 'text',
    },
  },
  {
    name: 'sale_items',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      sale_id: 'text',
      line_no: 'int',
      product_id: 'text',
      unit_id: 'text',
      brand_name: 'text',
      strength: 'text',
      dosage_form: 'text',
      generic_name: 'text?',
      unit_label: 'text',
      base_units_per_unit: 'int',
      base_unit_plural: 'text',
      quantity: 'int',
      base_quantity: 'int',
      unit_price_paisa: 'int',
      line_total_paisa: 'int',
      pinned_batch_id: 'text?',
    },
  },
  {
    name: 'sale_allocations',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      sale_id: 'text',
      sale_item_id: 'text',
      product_id: 'text',
      batch_id: 'text',
      batch_no: 'text',
      expiry_date: 'text',
      quantity_base: 'int',
      movement_id: 'int',
    },
  },
  {
    name: 'sale_item_codes',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      sale_id: 'text',
      sale_item_id: 'text',
      gtin: 'text',
      serial: 'text',
      batch_no: 'text?',
      expiry_date: 'text?',
    },
  },
  {
    name: 'payments',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      sale_id: 'text',
      method: 'text',
      amount_paisa: 'int',
      tendered_paisa: 'int',
      change_paisa: 'int',
      received_at: 'text',
      received_by: 'text',
    },
  },
  {
    name: 'returns',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_seq: 'int',
      return_no: 'text',
      sale_id: 'text',
      business_date: 'text',
      kind: 'text',
      reason_code: 'text',
      reason_note: 'text',
      line_count: 'int',
      refund_paisa: 'int',
      recorded_by: 'text',
      authorized_by: 'text',
      created_at: 'text',
    },
  },
  {
    name: 'return_items',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_id: 'text',
      line_no: 'int',
      sale_item_id: 'text',
      product_id: 'text',
      unit_id: 'text',
      brand_name: 'text',
      strength: 'text',
      dosage_form: 'text',
      unit_label: 'text',
      base_units_per_unit: 'int',
      base_unit_plural: 'text',
      unit_price_paisa: 'int',
      quantity: 'int',
      base_quantity: 'int',
      refund_paisa: 'int',
      condition: 'text',
      stock_action: 'text',
    },
  },
  {
    name: 'return_allocations',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_id: 'text',
      return_item_id: 'text',
      sale_allocation_id: 'text',
      product_id: 'text',
      batch_id: 'text',
      batch_no: 'text',
      expiry_date: 'text',
      quantity_base: 'int',
    },
  },
  {
    name: 'return_item_codes',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_id: 'text',
      return_item_id: 'text',
      sale_item_code_id: 'text',
      gtin: 'text',
      serial: 'text',
    },
  },
  {
    name: 'refunds',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_id: 'text',
      method: 'text',
      amount_paisa: 'int',
      paid_at: 'text',
      paid_by: 'text',
      authorized_by: 'text',
    },
  },
  {
    name: 'quarantine_lots',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      return_id: 'text',
      return_allocation_id: 'text',
      product_id: 'text',
      batch_id: 'text',
      quantity_base: 'int',
      condition: 'text',
      serialized: 'int',
      created_at: 'text',
    },
  },
  {
    name: 'quarantine_dispositions',
    key: 'id',
    mutable: false,
    columns: {
      id: 'text',
      lot_id: 'text',
      decision: 'text',
      quantity_base: 'int',
      inspection: 'text?',
      note: 'text',
      decided_by: 'text',
      decided_at: 'text',
      movement_id: 'int?',
    },
  },
  {
    name: 'audit_log',
    key: 'id',
    mutable: false,
    // Failed sign-in entries quote what was typed as the user name (sometimes a password typed in
    // the wrong box): they stay in this computer's Activity log only (DECISIONS Q-50).
    where: `R.action NOT IN (${AUDIT_LOCAL_ONLY_ACTIONS.map((a) => `'${a}'`).join(', ')})`,
    columns: {
      id: 'int',
      occurred_at: 'text',
      user_id: 'text?',
      action: 'text',
      entity_type: 'text?',
      entity_id: 'text?',
      summary: 'text',
      details: 'text?',
    },
  },
  {
    // Domain events written by M2A/M2B-2 (sale.completed, return.completed). Content only:
    // the local delivery status is not synced.
    name: 'outbox_events',
    key: 'seq',
    mutable: false,
    columns: {
      seq: 'int',
      event_id: 'text',
      event_type: 'text',
      aggregate_type: 'text',
      aggregate_id: 'text',
      payload: 'text',
      created_at: 'text',
    },
  },
  {
    name: 'pharmacy_profile',
    key: 'id',
    mutable: true,
    columns: {
      id: 'int',
      name: 'text',
      address1: 'text',
      address2: 'text',
      phone: 'text',
      licence_no: 'text',
      footer: 'text',
      updated_at: 'text',
      updated_by: 'text',
    },
  },
  {
    name: 'app_meta',
    key: 'key',
    mutable: true,
    where: "R.key IN ('receipt_prefix', 'returns_release_enabled')",
    columns: { key: 'text', value: 'text', updated_at: 'text' },
  },
];

export const SYNC_TABLE_BY_NAME: ReadonlyMap<string, SyncTableSpec> = new Map(
  SYNC_TABLES.map((t) => [t.name, t]),
);

// ---------------------------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------------------------

export const SyncEvent = z.object({
  /** Contiguous per installation, starting at 1. */
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  eventId: z.string().regex(/^[0-9a-f]{32}$/),
  table: z.string().min(1).max(64),
  op: z.enum(['insert', 'upsert', 'delete']),
  key: z.string().min(1).max(200),
  /** The row's synced columns; null for a delete. Validated per table by the server. */
  data: z.record(z.string(), z.unknown()).nullable(),
  origin: z.enum(['snapshot', 'live']),
  createdAt: z.string().max(40),
});
export type SyncEvent = z.infer<typeof SyncEvent>;

export const SyncBatchRequest = z.object({
  protocol: z.literal(SYNC_PROTOCOL_VERSION),
  specVersion: z.number().int(),
  installationId: z.string().regex(/^[0-9a-f]{32}$/),
  /** Local SQLite schema version (diagnostics). */
  localSchemaVersion: z.number().int().min(0),
  appVersion: z.string().max(40),
  /** Highest journal seq of the initial snapshot (progress display in the cloud). */
  snapshotThroughSeq: z.number().int().min(0),
  events: z.array(SyncEvent).min(1).max(SYNC_LIMITS.maxBatchEvents),
});
export type SyncBatchRequest = z.infer<typeof SyncBatchRequest>;

export const SyncBatchAccepted = z.object({
  /** Every event with seq ≤ this is durably stored in the cloud. */
  acceptedThroughSeq: z.number().int().min(0),
  /** Events in this request that had already been stored (retries). */
  duplicates: z.number().int().min(0),
  stored: z.number().int().min(0),
});
export type SyncBatchAccepted = z.infer<typeof SyncBatchAccepted>;

export const SyncErrorCode = z.enum([
  'unauthorized',
  'revoked',
  'invalid_request',
  'unsupported_version',
  'sequence_gap',
  'event_conflict',
  'rejected_event',
  'installation_mismatch',
  'pairing_failed',
  'already_enrolled',
  'rate_limited',
  'unavailable',
]);
export type SyncErrorCode = z.infer<typeof SyncErrorCode>;

export const SyncErrorBody = z.object({
  error: SyncErrorCode,
  message: z.string(),
  /** sequence_gap: the next seq the cloud expects. */
  expectedSeq: z.number().int().optional(),
  /** rejected_event / event_conflict: the offending event. */
  seq: z.number().int().optional(),
});
export type SyncErrorBody = z.infer<typeof SyncErrorBody>;

export const EnrollRequest = z.object({
  pairingCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/),
  installationId: z.string().regex(/^[0-9a-f]{32}$/),
  deviceName: z.string().trim().min(1).max(80),
  appVersion: z.string().max(40),
});
export const EnrollResponse = z.object({
  deviceId: z.string().uuid(),
  /** `<deviceId>.<secret>`; shown once, stored encrypted on the desktop. */
  token: z.string(),
  /** Next seq the cloud expects from this installation (1 for a new installation). */
  expectedSeq: z.number().int().min(1),
});
export const RotateResponse = z.object({ token: z.string() });
export const DeviceStateResponse = z.object({
  deviceId: z.string().uuid(),
  status: z.enum(['active', 'revoked']),
  acceptedThroughSeq: z.number().int().min(0),
});

// ---------------------------------------------------------------------------------------------
// Reconciliation (same metrics computed independently from SQLite and from PostgreSQL)
// ---------------------------------------------------------------------------------------------

export const RECONCILIATION_METRICS = [
  'sales.count',
  'sales.total_paisa',
  'sale_items.line_total_paisa',
  'payments.amount_paisa',
  'returns.count',
  'returns.refund_paisa',
  'refunds.amount_paisa',
  'stock_movements.count',
  'stock_movements.quantity_base',
  'stock.batch_balances_digest',
  'stock.on_hand_base',
  'quarantine.held_base',
  'purchases.count',
  'purchases.total_cost_paisa',
  'products.count',
  'stock_batches.count',
  'audit_log.count',
] as const;
export type ReconciliationMetric = (typeof RECONCILIATION_METRICS)[number];
export const ReconciliationSummary = z.record(z.string(), z.union([z.number(), z.string()]));

export const ReconcileRequest = z.object({
  installationId: z.string().regex(/^[0-9a-f]{32}$/),
  /** Local summary is valid as of this acknowledged seq (no pending events). */
  throughSeq: z.number().int().min(0),
  summary: ReconciliationSummary,
});
export const ReconcileResponse = z.object({
  matched: z.boolean(),
  throughSeq: z.number().int(),
  differences: z.array(
    z.object({
      metric: z.string(),
      local: z.union([z.number(), z.string()]).nullable(),
      cloud: z.union([z.number(), z.string()]).nullable(),
    }),
  ),
  /** Identities checked inside the cloud only (e.g. sales = payments). Empty = all hold. */
  cloudProblems: z.array(z.string()),
  checkedAt: z.string(),
});
export type ReconcileResponse = z.infer<typeof ReconcileResponse>;

/** Public freshness for the read-only dashboard (no business data). */
export const CloudSyncFreshness = z.object({
  status: z.enum(['not_enrolled', 'receiving', 'stale', 'revoked', 'inconsistent']),
  lastBatchAt: z.string().nullable(),
  acceptedThroughSeq: z.number().int(),
  initialSyncComplete: z.boolean(),
  lastReconciliation: z
    .object({ checkedAt: z.string(), matched: z.boolean(), throughSeq: z.number().int() })
    .nullable(),
  detail: z.string(),
});
export type CloudSyncFreshness = z.infer<typeof CloudSyncFreshness>;
