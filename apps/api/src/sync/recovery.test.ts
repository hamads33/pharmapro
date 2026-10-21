import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildFixture, ingestFixture } from '../owner/fixture';
import { SyncService } from './service';
import { freshDatabase } from './test-db';
import { compareWithBackup, verifyCloud } from './verify';

const testDb = process.env['TEST_DATABASE_URL'];
const hasPgTools = spawnSync('pg_dump', ['--version']).status === 0;
const root = resolve(import.meta.dirname, '../../../..');
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

async function cloudWithHistory() {
  const db = await freshDatabase();
  cleanup.push(db.drop);
  const fx = buildFixture({
    products: 20,
    days: 10,
    salesPerDay: 5,
    endDate: '2026-10-21',
    seed: 5,
  });
  await ingestFixture(new SyncService(db.pool), fx.rows);
  return db;
}

describe.skipIf(!testDb)('M4A cloud verification and test restore (real PostgreSQL)', () => {
  it('verifies a healthy cloud database: complete event log, accounts reconcile', async () => {
    const db = await cloudWithHistory();
    const v = await verifyCloud(db.pool);
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.installations).toHaveLength(1);
    expect(v.installations[0]!.acceptedThroughSeq).toBe(v.installations[0]!.storedEvents);
    expect(Number(v.summary['sales.count'])).toBeGreaterThan(0);
  });

  it('flags a damaged restore: missing events and broken accounting identities', async () => {
    const db = await cloudWithHistory();
    // A partial provider restore (the log is immutable to the app; the test bypasses that).
    await db.pool.query('ALTER TABLE sync_events DISABLE TRIGGER USER');
    await db.pool.query('DELETE FROM sync_events WHERE seq = (SELECT max(seq) FROM sync_events)');
    await db.pool.query('ALTER TABLE sync_events ENABLE TRIGGER USER');
    await db.pool.query(
      'UPDATE store_payments SET amount_paisa = amount_paisa + 5 WHERE ctid = (SELECT ctid FROM store_payments LIMIT 1)',
    );
    const v = await verifyCloud(db.pool);
    expect(v.ok).toBe(false);
    expect(v.problems.join('\n')).toMatch(/events stored .* acknowledged/);
    expect(v.problems.join('\n')).toMatch(/payments do not equal the total/);
  });

  it.skipIf(!hasPgTools)(
    'test-restores a pg_dump into a scratch database with the operator script (migrations + verify)',
    { timeout: 120_000 },
    async () => {
      const db = await cloudWithHistory();
      const dir = mkdtempSync(join(tmpdir(), 'pharmapro-pgdump-'));
      cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
      const dump = join(dir, 'cloud.pgc');
      execFileSync('pg_dump', ['--format=custom', '--file', dump, db.url]);
      const adminUrl = Object.assign(new URL(testDb!), { pathname: '/postgres' }).toString();
      const r = spawnSync('bash', [join(root, 'scripts/recovery/cloud-restore-test.sh'), dump], {
        env: { ...process.env, ADMIN_URL: adminUrl },
        encoding: 'utf8',
      });
      const out = `${r.stdout}\n${r.stderr}`;
      expect(r.status, out).toBe(0);
      expect(out).toMatch(/VERIFIED: event log complete and accounts reconcile/);
      expect(out).toMatch(/scratch database is dropped/);
    },
  );
});

describe('comparing a cloud database with a desktop backup', () => {
  const cloud = (accepted: number, summary: Record<string, number>) => ({
    ok: true,
    checkedAt: '',
    installations: [
      {
        installationId: 'i1',
        acceptedThroughSeq: accepted,
        storedEvents: accepted,
        lastBatchAt: null,
        initialSyncComplete: true,
      },
    ],
    summary,
    problems: [],
  });
  it('explains each recovery situation without changing anything', () => {
    const backup = {
      installationId: 'i1',
      ackedSeq: 90,
      latestSeq: 100,
      summary: { 'sales.count': 10 },
    };
    expect(compareWithBackup(cloud(100, { 'sales.count': 10 }), backup).verdict).toBe('matches');
    expect(compareWithBackup(cloud(120, { 'sales.count': 12 }), backup).verdict).toBe(
      'cloud_ahead_of_backup',
    );
    expect(compareWithBackup(cloud(80, { 'sales.count': 8 }), backup).verdict).toBe(
      'cloud_behind_backup',
    );
    expect(compareWithBackup(cloud(100, { 'sales.count': 11 }), backup).verdict).toBe('differs');
    expect(compareWithBackup(cloud(100, {}), { ...backup, installationId: 'other' }).verdict).toBe(
      'different_installation',
    );
  });
});
