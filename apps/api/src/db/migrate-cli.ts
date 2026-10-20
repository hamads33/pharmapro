import { loadConfig } from '../config';
import { defaultMigrationsDir, loadPgMigrations, migratePostgres } from './migrate';
import { createPool } from './pool';

const config = loadConfig();
if (!config.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Nothing to migrate.');
  process.exit(1);
}
const pool = createPool(config.DATABASE_URL);
try {
  const dir = defaultMigrationsDir();
  const result = await migratePostgres(pool, loadPgMigrations(dir));
  console.info(
    result.applied.length
      ? `Applied ${result.applied.join(', ')} (schema v${result.fromVersion} -> v${result.toVersion})`
      : `Database already at schema v${result.toVersion}; nothing to apply`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
