import { createHash } from 'node:crypto';
import type { Pool } from '../db/pool';

/**
 * Fixed-window limit on FAILED attempts per key (a client address, or '*' for everyone).
 * Kept in PostgreSQL (`api_attempt_limits`, migration 0005) so restarting the API does not reset
 * it; keys are stored only as SHA-256 hashes. The window starts at the first failure; each failure
 * is one atomic upsert, so concurrent requests and several API processes count correctly.
 * Without a database (local development) it falls back to process memory.
 */
export class AttemptLimiter {
  private readonly memory = new Map<string, { n: number; until: number }>();
  private failures = 0;
  constructor(
    private readonly pool: Pool | null,
    private readonly bucket: string,
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  private hash(key: string): Buffer {
    return createHash('sha256').update(key).digest();
  }

  async blocked(key: string): Promise<boolean> {
    if (!this.pool) {
      const h = this.memory.get(key);
      return !!h && h.until > Date.now() && h.n >= this.max;
    }
    const r = await this.pool.query(
      `SELECT 1 FROM api_attempt_limits
        WHERE bucket = $1 AND key_hash = $2 AND until > now() AND hits >= $3`,
      [this.bucket, this.hash(key), this.max],
    );
    return r.rowCount === 1;
  }

  async fail(key: string): Promise<void> {
    if (!this.pool) {
      const h = this.memory.get(key);
      if (!h || h.until <= Date.now())
        this.memory.set(key, { n: 1, until: Date.now() + this.windowMs });
      else h.n++;
      return;
    }
    await this.pool.query(
      `INSERT INTO api_attempt_limits AS t (bucket, key_hash, hits, until)
       VALUES ($1, $2, 1, now() + make_interval(secs => $3))
       ON CONFLICT (bucket, key_hash) DO UPDATE SET
         hits  = CASE WHEN t.until <= now() THEN 1 ELSE t.hits + 1 END,
         until = CASE WHEN t.until <= now() THEN EXCLUDED.until ELSE t.until END`,
      [this.bucket, this.hash(key), this.windowMs / 1000],
    );
    // Expired windows are useless; remove them now and then (indexed, small).
    if (++this.failures % 100 === 0)
      await this.pool.query(
        "DELETE FROM api_attempt_limits WHERE until < now() - interval '1 day'",
      );
  }
}
