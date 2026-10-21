import pg from 'pg';

export type Pool = pg.Pool;

// bigint columns hold paisa, quantities and sequence numbers, all within Number.MAX_SAFE_INTEGER
// (validated on input), so they are returned as numbers instead of strings.
pg.types.setTypeParser(20, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`bigint ${v} is outside the safe integer range`);
  return n;
});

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
