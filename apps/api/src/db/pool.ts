import pg from 'pg';

export type Pool = pg.Pool;

export function createPool(connectionString: string): Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30_000,
  });
  // An idle client error must not crash the process; health checks will report the outage.
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  return pool;
}
