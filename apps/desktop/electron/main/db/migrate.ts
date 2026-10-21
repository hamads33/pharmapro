import { createHash } from 'node:crypto';
import type { LocalDatabase } from './sqlite';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigration {
  version: number;
  name: string;
  checksum: string;
  appliedAt: string;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

/** First-line directive: run this migration with foreign keys off (see migrate()). */
const FK_OFF_DIRECTIVE = /^-- migrate:foreign-keys-off$/m;

const FILE_PATTERN = /(?:^|\/)(\d{4})_([a-z0-9_]+)\.sql$/;

/** Builds an ordered, gap-free migration list from `{ path: sql }` (e.g. import.meta.glob). */
export function loadMigrations(files: Record<string, string>): Migration[] {
  const migrations = Object.entries(files).map(([path, sql]) => {
    const match = FILE_PATTERN.exec(path);
    if (!match) throw new MigrationError(`Invalid migration file name: ${path}`);
    return {
      version: Number(match[1]),
      name: match[2] ?? '',
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    };
  });
  migrations.sort((a, b) => a.version - b.version);
  migrations.forEach((m, index) => {
    if (m.version !== index + 1) {
      throw new MigrationError(
        `Migrations must be numbered 0001.. without gaps; found ${m.version}`,
      );
    }
  });
  return migrations;
}

function ensureMigrationTable(db: LocalDatabase): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY NOT NULL,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);
}

export function listAppliedMigrations(db: LocalDatabase): AppliedMigration[] {
  ensureMigrationTable(db);
  return db
    .prepare(
      'SELECT version, name, checksum, applied_at AS appliedAt FROM schema_migrations ORDER BY version',
    )
    .all() as unknown as AppliedMigration[];
}

export interface MigrateOptions {
  now?: () => Date;
  /**
   * Called before pending migrations touch a database that already has applied migrations,
   * so a consistent pre-upgrade snapshot can be taken (OPS-04).
   */
  beforeUpgrade?: (fromVersion: number, toVersion: number) => void;
}

export interface MigrateResult {
  fromVersion: number;
  toVersion: number;
  applied: Migration[];
}

/**
 * Applies pending migrations, each in its own IMMEDIATE transaction. A failure rolls back that
 * migration completely and throws; earlier data and migrations are untouched. Refuses to run
 * against a database edited by an unknown/newer migration or with a changed checksum.
 */
export function migrate(
  db: LocalDatabase,
  migrations: Migration[],
  options: MigrateOptions = {},
): MigrateResult {
  const now = options.now ?? (() => new Date());
  const applied = listAppliedMigrations(db);
  const known = new Map(migrations.map((m) => [m.version, m]));

  for (const row of applied) {
    const migration = known.get(row.version);
    if (!migration) {
      throw new MigrationError(
        `Database has migration ${row.version} (${row.name}) that this app version does not know. ` +
          'It may have been created by a newer version; refusing to modify it.',
      );
    }
    if (migration.checksum !== row.checksum) {
      throw new MigrationError(
        `Migration ${row.version} (${row.name}) was changed after it was applied. Refusing to continue.`,
      );
    }
  }

  const fromVersion = applied.at(-1)?.version ?? 0;
  const pending = migrations.filter((m) => m.version > fromVersion);
  const toVersion = pending.at(-1)?.version ?? fromVersion;

  if (pending.length > 0 && fromVersion > 0) options.beforeUpgrade?.(fromVersion, toVersion);

  const record = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
  );
  for (const migration of pending) {
    // Table rebuilds of referenced tables follow SQLite's documented procedure: foreign keys are
    // switched off OUTSIDE the transaction (the pragma is a no-op inside one), and the migration
    // only commits if `PRAGMA foreign_key_check` finds no violation afterwards.
    const fkOff = FK_OFF_DIRECTIVE.test(migration.sql);
    if (fkOff) db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      if (fkOff) {
        const violations = db.prepare('PRAGMA foreign_key_check').all();
        if (violations.length > 0)
          throw new MigrationError(
            `foreign key check failed after the rebuild (${violations.length} violation(s))`,
          );
      }
      record.run(migration.version, migration.name, migration.checksum, now().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      const reason = error instanceof Error ? error.message : String(error);
      throw new MigrationError(
        `Migration ${migration.version} (${migration.name}) failed and was rolled back: ${reason}`,
      );
    } finally {
      if (fkOff) db.exec('PRAGMA foreign_keys = ON');
    }
  }

  return { fromVersion, toVersion, applied: pending };
}
