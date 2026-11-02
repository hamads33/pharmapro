/**
 * LOCAL TEST SERVER for the owner companion app (never deployed, never run in production).
 * Creates a fresh, throw-away PostgreSQL database, fills it with 60 days of generated
 * pharmacy records through the real sync ingestion, creates one demo owner account and
 * serves the real owner API on http://0.0.0.0:<PORT> (default 8787) over plain HTTP.
 *
 *   TEST_DATABASE_URL=postgres://... pnpm --filter @pharmapro/api demo:owner
 *
 * Demo sign-in: owner@demo.pharmapro.test / Shifa-Demo-2026! (no two-step verification).
 */
import { buildApp } from './app';
import { loadConfig } from './config';
import { buildFixture, ingestFixture } from './owner/fixture';
import { OwnerAuth } from './owner/auth';
import { SyncService } from './sync/service';
import { freshDatabase } from './sync/test-db';

export const DEMO_EMAIL = 'owner@demo.pharmapro.test';
export const DEMO_PASSWORD = 'Shifa-Demo-2026!';
const FAST = { N: 1024, r: 8, p: 1 };

export async function startDemoOwnerServer(port = 8787, host = '0.0.0.0') {
  if (process.env['NODE_ENV'] === 'production')
    throw new Error('The demo owner server must never run in production.');
  const db = await freshDatabase();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const fx = buildFixture({ products: 40, days: 60, salesPerDay: 14, endDate: today, seed: 7 });
  await ingestFixture(new SyncService(db.pool), fx.rows);
  const auth = new OwnerAuth(db.pool, FAST);
  const { token } = await auth.invite(DEMO_EMAIL, 'Demo Owner');
  await auth.usePasswordToken(token, DEMO_PASSWORD, null);
  const app = await buildApp({
    config: loadConfig({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:8081',
      OWNER_COOKIE_SECURE: '0',
    }),
    pool: db.pool,
    ownerScrypt: FAST,
  });
  const url = await app.listen({ port, host });
  return {
    url,
    close: async () => {
      await app.close();
      await db.drop();
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = await startDemoOwnerServer(Number(process.env['PORT'] ?? 8787));
  console.log(`Demo owner API on ${s.url} — sign in as ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  const stop = () => void s.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
