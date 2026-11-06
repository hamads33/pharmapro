import { AppError } from '../errors';
import type { SQLInputValue } from 'node:sqlite';
import type { LocalDatabase } from './sqlite';

export type Param = SQLInputValue | boolean;

const norm = (params: Param[]): SQLInputValue[] =>
  params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

/**
 * Prepared-statement cache per connection. Preparing is the expensive step in SQLite (an INSERT
 * into a table with sync triggers compiles those triggers too); the same SQL text is reused for
 * every sale, lookup and import row. Bounded (least recently used) so dynamic SQL cannot grow
 * it without limit. SQLite re-prepares a cached statement by itself after a schema change.
 */
const CACHE_LIMIT = 500;
const caches = new WeakMap<LocalDatabase, Map<string, ReturnType<LocalDatabase['prepare']>>>();
function prepared(db: LocalDatabase, sql: string) {
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  let st = cache.get(sql);
  if (st) {
    cache.delete(sql); // move to the most recently used end
  } else {
    st = db.prepare(sql);
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  }
  cache.set(sql, st);
  return st;
}

/** Thin typed helpers over node:sqlite. Callers declare the row shape they select. */
export function one<T>(db: LocalDatabase, sql: string, ...params: Param[]): T | undefined {
  return prepared(db, sql).get(...norm(params)) as T | undefined;
}

export function all<T>(db: LocalDatabase, sql: string, ...params: Param[]): T[] {
  return prepared(db, sql).all(...norm(params)) as T[];
}

export function run(
  db: LocalDatabase,
  sql: string,
  ...params: Param[]
): { changes: number; lastInsertRowid: number } {
  try {
    const r = prepared(db, sql).run(...norm(params));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  } catch (e) {
    if (e instanceof Error && e.message.includes('Branch paused for update maintenance'))
      throw new AppError(
        'BLOCKED',
        'Branch paused for update maintenance. Ask an administrator to resume.',
      );
    throw e;
  }
}

/** Open transaction depth per connection (nested calls use savepoints). */
const depth = new WeakMap<LocalDatabase, number>();

/**
 * Runs `fn` inside BEGIN IMMEDIATE … COMMIT. Any throw rolls back everything, so a document
 * (purchase, adjustment) is either completely recorded or not at all.
 *
 * Called inside another transaction it uses a SAVEPOINT instead: a throw undoes only this inner
 * part and propagates, and nothing is durable until the outermost COMMIT. Bulk work (the
 * test-data catalogue import) uses this to commit many documents at once.
 */
export function transaction<T>(db: LocalDatabase, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  if (level > 0) {
    const name = `sp${level}`;
    db.exec(`SAVEPOINT ${name}`);
    depth.set(db, level + 1);
    try {
      const result = fn();
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
      throw error;
    } finally {
      depth.set(db, level);
    }
  }
  db.exec('BEGIN IMMEDIATE');
  depth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite may already have rolled back (e.g. after some constraint errors).
    }
    throw error;
  } finally {
    depth.set(db, 0);
  }
}

/** Escapes LIKE wildcards; use with `ESCAPE '\\'`. */
export function likeTerm(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
