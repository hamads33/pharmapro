import { z } from 'zod';
import { SYNC_LIMITS, SYNC_TABLE_BY_NAME } from '@pharmapro/contracts';
import type { SyncEvent, SyncTableSpec } from '@pharmapro/contracts';

const TEXT_MAX = SYNC_LIMITS.maxEventBytes;

const schemas = new Map<string, z.ZodType<Record<string, unknown>>>();
function rowSchema(spec: SyncTableSpec) {
  let s = schemas.get(spec.name);
  if (!s) {
    const shape: Record<string, z.ZodType> = {};
    for (const [col, type] of Object.entries(spec.columns)) {
      const base = type.startsWith('int') ? z.number().int().safe() : z.string().max(TEXT_MAX);
      shape[col] = type.endsWith('?') ? base.nullable() : base;
    }
    s = z.strictObject(shape) as unknown as z.ZodType<Record<string, unknown>>;
    schemas.set(spec.name, s);
  }
  return s;
}

/**
 * Validates one event against the table specification. Identifiers used in SQL come only from
 * the specification, never from the payload, so a payload cannot name another table or column.
 */
export function validateEvent(
  e: SyncEvent,
): { ok: true; spec: SyncTableSpec } | { ok: false; reason: string } {
  const spec = SYNC_TABLE_BY_NAME.get(e.table);
  if (!spec) return { ok: false, reason: `table "${e.table.slice(0, 64)}" is not synchronized` };
  if (!spec.mutable && e.op !== 'insert')
    return { ok: false, reason: `${spec.name} records are immutable; only "insert" is allowed` };
  if (spec.mutable && e.op === 'insert')
    return { ok: false, reason: `${spec.name} changes must be "upsert"` };
  if (e.op === 'delete' && !spec.deletes)
    return { ok: false, reason: `${spec.name} rows are never deleted` };
  if ((e.op === 'delete') !== (e.data === null))
    return { ok: false, reason: 'data must be null exactly for deletes' };
  if (e.data !== null) {
    if (JSON.stringify(e.data).length > SYNC_LIMITS.maxEventBytes)
      return { ok: false, reason: `event larger than ${SYNC_LIMITS.maxEventBytes} bytes` };
    const parsed = rowSchema(spec).safeParse(e.data);
    if (!parsed.success)
      return {
        ok: false,
        reason: `invalid ${spec.name} row: ${parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || 'row'} ${i.message}`)
          .join('; ')}`,
      };
    if (String(e.data[spec.key]) !== e.key)
      return { ok: false, reason: `row key does not match the event key` };
  }
  return { ok: true, spec };
}
