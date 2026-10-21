import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

export interface PgMigration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export class PgMigrationError extends Error {
  override name = 'PgMigrationError';
}

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;
// Arbitrary constant: serialises concurrent migrators (e.g. two deploys starting at once).
const ADVISORY_LOCK_KEY = 4_172_026_005; // different from the pharmacy cloud API's

/**
 * Finds database/license/migrations by walking up from this file (works from src and dist). The
 * licensing database is separate from the pharmacy cloud database (database/postgres).
 */
export function defaultMigrationsDir(): string {
  if (process.env['LICENSE_MIGRATIONS_DIR']) return resolve(process.env['LICENSE_MIGRATIONS_DIR']);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    const candidate = join(dir, 'database', 'license', 'migrations');
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new PgMigrationError(
    'Could not locate database/license/migrations; set LICENSE_MIGRATIONS_DIR',
  );
}

export function loadPgMigrations(dir: string): PgMigration[] {
  const migrations = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((file) => {
      const match = FILE_PATTERN.exec(file);
      if (!match) throw new PgMigrationError(`Invalid migration file name: ${file}`);
      const sql = readFileSync(join(dir, file), 'utf8');
      return {
        version: Number(match[1]),
        name: match[2] ?? '',
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    })
    .sort((a, b) => a.version - b.version);
  migrations.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new PgMigrationError(
        `Migrations must be numbered 0001.. without gaps; found ${m.version}`,
      );
  });
  return migrations;
}

interface AppliedRow {
  version: number;
  name: string;
  checksum: string;
}

/**
 * Applies pending migrations, each in its own transaction, under an advisory lock. Refuses to
 * continue if the database has unknown migrations or an applied migration was edited.
 */
export async function migratePostgres(
  pool: pg.Pool,
  migrations: PgMigration[],
): Promise<{ fromVersion: number; toVersion: number; applied: string[] }> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    integer PRIMARY KEY,
      name       text NOT NULL,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<AppliedRow>(
      'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
    );
    const known = new Map(migrations.map((m) => [m.version, m]));
    for (const row of rows) {
      const m = known.get(row.version);
      if (!m)
        throw new PgMigrationError(
          `Database has unknown migration ${row.version} (${row.name}); refusing to continue`,
        );
      if (m.checksum !== row.checksum)
        throw new PgMigrationError(
          `Migration ${row.version} (${row.name}) was changed after it was applied`,
        );
    }
    const fromVersion = rows.at(-1)?.version ?? 0;
    const applied: string[] = [];
    for (const m of migrations.filter((x) => x.version > fromVersion)) {
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [m.version, m.name, m.checksum],
        );
        await client.query('COMMIT');
        applied.push(`${String(m.version).padStart(4, '0')}_${m.name}`);
      } catch (error) {
        await client.query('ROLLBACK');
        const reason = error instanceof Error ? error.message : String(error);
        throw new PgMigrationError(
          `Migration ${m.version} (${m.name}) failed and was rolled back: ${reason}`,
        );
      }
    }
    return { fromVersion, toVersion: migrations.at(-1)?.version ?? fromVersion, applied };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
