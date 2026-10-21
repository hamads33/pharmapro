import type { FastifyInstance } from 'fastify';
import type { ApiHealth, DatabaseHealth } from '@pharmapro/contracts';
import type { Pool } from '../db/pool';
import { freshness } from '../sync/reconcile';

export interface HealthDeps {
  version: string;
  pool: Pool | null;
  dbTimeoutMs: number;
  startedAt: number;
  now?: () => Date;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Measures the database for real on every call; never reports "up" without a successful query. */
export async function checkDatabase(pool: Pool | null, timeoutMs: number): Promise<DatabaseHealth> {
  if (!pool) return { status: 'not_configured', detail: 'DATABASE_URL is not set' };
  const started = performance.now();
  try {
    const version = await withTimeout(
      (async () => {
        const exists = await pool.query<{ t: string | null }>(
          "SELECT to_regclass('schema_migrations')::text AS t",
        );
        if (!exists.rows[0]?.t) return null; // reachable but never migrated
        const { rows } = await pool.query<{ version: number | null }>(
          'SELECT max(version) AS version FROM schema_migrations',
        );
        return rows[0]?.version ?? null;
      })(),
      timeoutMs,
    );
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - started),
      schemaVersion: version,
    };
  } catch (error) {
    // Plain message only: connection strings and stack traces are never returned.
    const message = error instanceof Error ? error.message : 'query failed';
    const safe = /timed out/.test(message)
      ? 'Database did not respond in time'
      : 'Database connection failed';
    return { status: 'down', detail: safe };
  }
}

export function registerHealthRoutes(app: FastifyInstance, deps: HealthDeps): void {
  const now = deps.now ?? (() => new Date());

  // Liveness: the process is running. Does not touch dependencies.
  app.get('/health/live', async () => ({ status: 'alive' }));

  // Readiness/health: truthful dependency report. 503 unless every required dependency is up.
  app.get('/health', async (_request, reply) => {
    const database = await checkDatabase(deps.pool, deps.dbTimeoutMs);
    const body: ApiHealth = {
      service: 'pharmapro-api',
      version: deps.version,
      status: database.status === 'up' ? 'ok' : 'degraded',
      time: now().toISOString(),
      uptimeSeconds: Math.round((Date.now() - deps.startedAt) / 1000),
      checks: {
        database,
        sync:
          database.status === 'up' && (database.schemaVersion ?? 0) >= 2 && deps.pool
            ? await freshness(deps.pool).catch(() => ({
                status: 'not_configured' as const,
                detail: 'Sync status could not be read',
              }))
            : {
                status: 'not_configured',
                detail: 'The cloud database is not available or not migrated',
              },
      },
    };
    reply.header('cache-control', 'no-store');
    return reply.code(body.status === 'ok' ? 200 : 503).send(body);
  });
}
