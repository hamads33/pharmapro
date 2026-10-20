import { loadMigrations } from './migrate';

// SQL files are bundled into the main-process build at compile time.
const files = import.meta.glob('../../../../../database/sqlite/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const SQLITE_MIGRATIONS = loadMigrations(files);
