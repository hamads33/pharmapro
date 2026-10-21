import { createHash, randomUUID } from 'node:crypto';
import { one, run } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';

/**
 * The only code path that changes stock. Appends an immutable movement; the database trigger
 * updates stock_balances and its CHECK refuses negative stock. Must run inside a transaction.
 */
export interface MovementInput {
  productId: string;
  batchId: string;
  kind: 'opening' | 'purchase' | 'adjustment' | 'sale' | 'return_release';
  quantityBase: number;
  sourceId: string;
  unitId: string;
  unitQuantity: number;
  reason: string | null;
  userId: string;
  at: Date;
}

export function batchBalance(db: LocalDatabase, batchId: string): number {
  return (
    one<{ q: number }>(
      db,
      'SELECT quantity_base AS q FROM stock_balances WHERE batch_id = ?',
      batchId,
    )?.q ?? 0
  );
}

export function appendMovement(
  db: LocalDatabase,
  m: MovementInput,
): { balanceAfterBase: number; movementId: number } {
  if (!Number.isSafeInteger(m.quantityBase) || m.quantityBase === 0)
    throw new AppError('VALIDATION', 'Quantity must be a non-zero whole number.');
  const balanceAfterBase = batchBalance(db, m.batchId) + m.quantityBase;
  if (balanceAfterBase < 0) throw new AppError('VALIDATION', 'Stock cannot go below zero.');
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO stock_movements (product_id, batch_id, kind, quantity_base, balance_after_base, source_id, unit_id, unit_quantity, reason, user_id, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.productId,
    m.batchId,
    m.kind,
    m.quantityBase,
    balanceAfterBase,
    m.sourceId,
    m.unitId,
    m.unitQuantity,
    m.reason,
    m.userId,
    m.at.toISOString(),
  );
  return { balanceAfterBase, movementId: lastInsertRowid };
}

export interface BatchRow {
  id: string;
  product_id: string;
  batch_no: string;
  expiry_date: string;
}

/**
 * Finds the batch by product + batch number, or creates it. A batch number may have only one
 * expiry date per product; a mismatch is returned so the caller can report it on the field.
 */
export function findOrCreateBatch(
  db: LocalDatabase,
  productId: string,
  batchNo: string,
  expiryDate: string,
  at: Date,
): { batch: BatchRow } | { conflict: BatchRow } {
  const existing = one<BatchRow>(
    db,
    'SELECT * FROM stock_batches WHERE product_id = ? AND batch_no = ?',
    productId,
    batchNo.trim(),
  );
  if (existing)
    return existing.expiry_date === expiryDate ? { batch: existing } : { conflict: existing };
  const id = randomUUID();
  run(
    db,
    'INSERT INTO stock_batches (id, product_id, batch_no, expiry_date, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    productId,
    batchNo.trim(),
    expiryDate,
    at.toISOString(),
  );
  return {
    batch: { id, product_id: productId, batch_no: batchNo.trim(), expiry_date: expiryDate },
  };
}

/** Stable hash of a request payload (without its request id) for idempotent replays. */
export function payloadHash(payload: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, stable(x)]),
          )
        : v;
  const rest = { ...(payload as Record<string, unknown>) };
  delete rest['requestId'];
  return createHash('sha256')
    .update(JSON.stringify(stable(rest)))
    .digest('hex');
}
