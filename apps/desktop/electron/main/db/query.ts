import type { SQLInputValue } from 'node:sqlite';
import type { LocalDatabase } from './sqlite';

export type Param = SQLInputValue | boolean;

const norm = (params: Param[]): SQLInputValue[] =>
  params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

/** Thin typed helpers over node:sqlite. Callers declare the row shape they select. */
export function one<T>(db: LocalDatabase, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...norm(params)) as T | undefined;
}

export function all<T>(db: LocalDatabase, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...norm(params)) as T[];
}

export function run(
  db: LocalDatabase,
  sql: string,
  ...params: Param[]
): { changes: number; lastInsertRowid: number } {
  const r = db.prepare(sql).run(...norm(params));
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

/**
 * Runs `fn` inside BEGIN IMMEDIATE … COMMIT. Any throw rolls back everything, so a document
 * (purchase, adjustment) is either completely recorded or not at all.
 */
export function transaction<T>(db: LocalDatabase, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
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
  }
}

/** Escapes LIKE wildcards; use with `ESCAPE '\\'`. */
export function likeTerm(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
