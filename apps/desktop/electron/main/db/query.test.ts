import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { all, run, transaction } from './query';
import { openLocalDatabase } from './sqlite';
import type { LocalDatabase } from './sqlite';

const dirs: string[] = [];
const open: LocalDatabase[] = [];
afterEach(() => {
  // Windows cannot delete a database file that is still open.
  for (const c of open.splice(0)) if (c.isOpen) c.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function db() {
  const d = mkdtempSync(join(tmpdir(), 'pharmapro-query-'));
  dirs.push(d);
  const conn = openLocalDatabase(join(d, 'test.sqlite'));
  open.push(conn);
  conn.exec('CREATE TABLE t (v INTEGER NOT NULL)');
  return { conn, path: join(d, 'test.sqlite') };
}

describe('transaction()', () => {
  it('a nested failure undoes only its own part; the outer transaction commits the rest', () => {
    const { conn } = db();
    transaction(conn, () => {
      run(conn, 'INSERT INTO t (v) VALUES (1)');
      expect(() =>
        transaction(conn, () => {
          run(conn, 'INSERT INTO t (v) VALUES (2)');
          throw new Error('rejected');
        }),
      ).toThrow('rejected');
      transaction(conn, () => run(conn, 'INSERT INTO t (v) VALUES (3)'));
    });
    expect(all(conn, 'SELECT v FROM t ORDER BY v')).toEqual([{ v: 1 }, { v: 3 }]);
  });

  it('an outer failure rolls back everything, including committed-looking inner parts', () => {
    const { conn } = db();
    expect(() =>
      transaction(conn, () => {
        transaction(conn, () => run(conn, 'INSERT INTO t (v) VALUES (1)'));
        throw new Error('outer');
      }),
    ).toThrow('outer');
    expect(all(conn, 'SELECT v FROM t')).toEqual([]);
    // The connection is usable for a fresh transaction afterwards.
    transaction(conn, () => run(conn, 'INSERT INTO t (v) VALUES (5)'));
    expect(all(conn, 'SELECT v FROM t')).toEqual([{ v: 5 }]);
  });

  it('a second connection opening while the first one writes waits instead of failing', () => {
    const { conn, path } = db();
    conn.exec('BEGIN IMMEDIATE');
    run(conn, 'INSERT INTO t (v) VALUES (1)');
    // Opening applies WAL and other pragmas; it must not throw "database is locked".
    const second = openLocalDatabase(path);
    open.push(second);
    conn.exec('COMMIT');
    expect(all(second, 'SELECT v FROM t')).toEqual([{ v: 1 }]);
  });
});
