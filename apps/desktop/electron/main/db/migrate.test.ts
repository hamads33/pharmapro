import { describe, expect, it } from 'vitest';
import { listAppliedMigrations, loadMigrations, migrate, MigrationError } from './migrate';
import { SQLITE_MIGRATIONS } from './migrations';
import { openLocalDatabase } from './sqlite';

const fixedNow = () => new Date('2026-10-20T10:00:00Z');

describe('loadMigrations', () => {
  it('orders migrations and computes checksums', () => {
    const list = loadMigrations({
      '/m/0002_second.sql': 'SELECT 2;',
      '/m/0001_first.sql': 'SELECT 1;',
    });
    expect(list.map((m) => m.name)).toEqual(['first', 'second']);
    expect(list[0]?.checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects gaps and bad names', () => {
    expect(() => loadMigrations({ '/m/0002_x.sql': '' })).toThrow(MigrationError);
    expect(() => loadMigrations({ '/m/first.sql': '' })).toThrow(/Invalid migration file name/);
  });
});

describe('migrate', () => {
  it('applies the real bundled migrations to a fresh database', () => {
    const db = openLocalDatabase(':memory:');
    const result = migrate(db, SQLITE_MIGRATIONS, { now: fixedNow });
    expect(result.fromVersion).toBe(0);
    expect(result.toVersion).toBe(SQLITE_MIGRATIONS.length);
    const meta = db.prepare("SELECT value FROM app_meta WHERE key = 'installation_id'").get() as {
      value: string;
    };
    expect(meta.value).toMatch(/^[a-f0-9]{32}$/);
  });

  it('is repeatable: a second run applies nothing and changes nothing', () => {
    const db = openLocalDatabase(':memory:');
    migrate(db, SQLITE_MIGRATIONS, { now: fixedNow });
    const before = listAppliedMigrations(db);
    const second = migrate(db, SQLITE_MIGRATIONS);
    expect(second.applied).toHaveLength(0);
    expect(listAppliedMigrations(db)).toEqual(before);
  });

  it('rolls back a failing migration and keeps earlier data intact', () => {
    const db = openLocalDatabase(':memory:');
    const good = loadMigrations({
      '/m/0001_one.sql': 'CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1);',
    });
    migrate(db, good);
    const withBad = loadMigrations({
      '/m/0001_one.sql': 'CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1);',
      '/m/0002_bad.sql':
        'INSERT INTO t VALUES (2); CREATE TABLE t2 (y INTEGER); SELECT * FROM missing_table;',
    });
    let upgradeHook: [number, number] | null = null;
    expect(() =>
      migrate(db, withBad, { beforeUpgrade: (from, to) => (upgradeHook = [from, to]) }),
    ).toThrow(/Migration 2 \(bad\) failed and was rolled back/);
    expect(upgradeHook).toEqual([1, 2]);
    expect(db.prepare('SELECT x FROM t').all()).toEqual([{ x: 1 }]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 't2'").get()).toBeUndefined();
    expect(listAppliedMigrations(db).map((m) => m.version)).toEqual([1]);
  });

  it('refuses a database migrated by an unknown (newer) version', () => {
    const db = openLocalDatabase(':memory:');
    migrate(db, loadMigrations({ '/m/0001_a.sql': 'SELECT 1;', '/m/0002_b.sql': 'SELECT 2;' }));
    expect(() => migrate(db, loadMigrations({ '/m/0001_a.sql': 'SELECT 1;' }))).toThrow(
      /does not know/,
    );
  });

  it('refuses when an applied migration was edited', () => {
    const db = openLocalDatabase(':memory:');
    migrate(db, loadMigrations({ '/m/0001_a.sql': 'SELECT 1;' }));
    expect(() => migrate(db, loadMigrations({ '/m/0001_a.sql': 'SELECT 42;' }))).toThrow(
      /changed after it was applied/,
    );
  });

  it('enforces foreign keys on every connection', () => {
    const db = openLocalDatabase(':memory:');
    db.exec(
      'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p_id INTEGER REFERENCES p(id));',
    );
    expect(() => db.exec('INSERT INTO c VALUES (99)')).toThrow(/FOREIGN KEY/);
  });
});

describe('table rebuilds with foreign keys off (-- migrate:foreign-keys-off)', () => {
  const parentChild = loadMigrations({
    '/m/0001_base.sql': `CREATE TABLE parent (id INTEGER PRIMARY KEY, v TEXT) STRICT;
      CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent (id)) STRICT;
      INSERT INTO parent VALUES (1, 'a'), (2, 'b'); INSERT INTO child VALUES (10, 1), (11, 2);`,
  });
  const fkOn = (db: ReturnType<typeof openLocalDatabase>) =>
    (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;

  it('rebuilds a referenced table keeping ids, then re-enables foreign keys', () => {
    const db = openLocalDatabase(':memory:');
    const good = loadMigrations({
      ...{ '/m/0001_base.sql': parentChild[0]!.sql },
      '/m/0002_rebuild.sql': `-- migrate:foreign-keys-off
        CREATE TABLE parent_new (id INTEGER PRIMARY KEY, v TEXT NOT NULL CHECK (v <> '')) STRICT;
        INSERT INTO parent_new SELECT * FROM parent; DROP TABLE parent; ALTER TABLE parent_new RENAME TO parent;`,
    });
    migrate(db, good);
    expect(fkOn(db)).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => db.exec('INSERT INTO child VALUES (12, 99)')).toThrow(/FOREIGN KEY/);
  });

  it('rolls back a rebuild that would orphan referencing rows, and re-enables foreign keys', () => {
    const db = openLocalDatabase(':memory:');
    migrate(db, parentChild);
    const bad = loadMigrations({
      '/m/0001_base.sql': parentChild[0]!.sql,
      '/m/0002_lossy.sql': `-- migrate:foreign-keys-off
        CREATE TABLE parent_new (id INTEGER PRIMARY KEY, v TEXT) STRICT;
        INSERT INTO parent_new SELECT * FROM parent WHERE id = 1; DROP TABLE parent; ALTER TABLE parent_new RENAME TO parent;`,
    });
    expect(() => migrate(db, bad)).toThrow(/foreign key check failed/);
    expect(fkOn(db)).toBe(1);
    expect(db.prepare('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 2 });
    expect(listAppliedMigrations(db).map((m) => m.version)).toEqual([1]);
  });
});
