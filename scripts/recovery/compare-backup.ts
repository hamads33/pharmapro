/**
 * Compares a desktop backup file with a cloud database (live, or a test restore of a provider
 * backup) and says what that means for recovery, including an event-by-event dry-run report of
 * records only the cloud holds (Q-66). Read-only on both sides; nothing is activated or merged.
 *
 *   DATABASE_URL=postgres://… pnpm exec tsx scripts/recovery/compare-backup.ts <backup.sqlite>
 *
 * Exit code: 0 when they match, 2 when they legitimately differ (one is older), 1 on problems.
 */
import { DatabaseSync } from 'node:sqlite';
import { createPool } from '../../apps/api/src/db/pool';
import { compareWithBackup, recoveryReport, verifyCloud } from '../../apps/api/src/sync/verify';
import { localSummary } from '../../apps/desktop/electron/main/services/cloud/summary';

const file = process.argv[2];
const url = process.env['DATABASE_URL'];
if (!file || !url) {
  console.error(
    'Usage: DATABASE_URL=postgres://… tsx scripts/recovery/compare-backup.ts <backup.sqlite>',
  );
  process.exit(1);
}
const db = new DatabaseSync(file, { readOnly: true });
const state = db
  .prepare(
    "SELECT installation_id AS id, acked_seq AS acked, (SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal') AS latest FROM sync_state",
  )
  .get() as { id: string; acked: number; latest: number | null };
const summary = localSummary(db);
// The backup's journal: immutable event ids per sequence number (acknowledged events older than
// 30 days may already be pruned; only events present on both sides are compared).
const events = (
  db
    .prepare(
      'SELECT seq, event_id AS eventId, table_name AS "table" FROM sync_journal ORDER BY seq',
    )
    .all() as Array<{
    seq: number;
    eventId: string;
    table: string;
  }>
).map((e) => ({ seq: Number(e.seq), eventId: e.eventId, table: e.table }));
db.close();
const pool = createPool(url);
try {
  const cloud = await verifyCloud(pool);
  const result = compareWithBackup(cloud, {
    installationId: state.id,
    ackedSeq: state.acked,
    latestSeq: state.latest ?? 0,
    summary,
  });
  // Q-66: event-by-event dry-run report (never changes either side; activation stays blocked).
  const recovery = await recoveryReport(pool, state.id, events);
  console.info(
    JSON.stringify(
      { backup: { file, ...state }, cloudProblems: cloud.problems, ...result, recovery },
      null,
      2,
    ),
  );
  process.exitCode = !cloud.ok ? 1 : result.verdict === 'matches' ? 0 : 2;
} finally {
  await pool.end();
}
