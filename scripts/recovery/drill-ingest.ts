/**
 * Test data for the PITR drill (deploy/backup/pitr-drill.sh) — scratch databases only.
 *   tsx scripts/recovery/drill-ingest.ts <database-url> A|B <state.json>
 * Phase A pairs a device and ingests the first half of a deterministic fixture history through
 * the real ingestion path; phase B continues the same device's sequence with the second half.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { SYNC_PROTOCOL_VERSION, SYNC_SPEC_VERSION } from '../../packages/contracts/src/sync';
import { createPool } from '../../apps/api/src/db/pool';
import { buildFixture } from '../../apps/api/src/owner/fixture';
import { SyncService } from '../../apps/api/src/sync/service';

const [url, phase, stateFile] = process.argv.slice(2);
if (!url || !stateFile || (phase !== 'A' && phase !== 'B')) {
  console.error('usage: drill-ingest.ts <database-url> A|B <state.json>');
  process.exit(2);
}
const pool = createPool(url);
const service = new SyncService(pool);
const rows = buildFixture({
  products: 30,
  days: 20,
  salesPerDay: 8,
  endDate: '2026-10-21',
  seed: 9,
}).rows;
// Split where a sale header starts, so phase A ends with complete sales (like a real recovery point
// between two checkout transactions).
let half = Math.floor(rows.length / 2);
while (half < rows.length && rows[half]!.table !== 'sales') half++;
const installationId = 'd'.repeat(32);
try {
  let state: { deviceId: string; token: string };
  if (phase === 'A') {
    const { code } = await service.createPairingCode();
    const r = await service.enroll({
      pairingCode: code,
      installationId,
      deviceName: 'Drill PC',
      appVersion: 'drill',
    });
    state = { deviceId: r.deviceId, token: r.token };
    writeFileSync(stateFile, JSON.stringify(state));
  } else state = JSON.parse(readFileSync(stateFile, 'utf8')) as typeof state;
  const device = await service.authenticate(state.deviceId, state.token.split('.')[1]!);
  const [from, to] = phase === 'A' ? [0, half] : [half, rows.length];
  for (let i = from; i < to; i += 500) {
    await service.ingest(device!, {
      protocol: SYNC_PROTOCOL_VERSION,
      specVersion: SYNC_SPEC_VERSION,
      installationId,
      localSchemaVersion: 9,
      appVersion: 'drill',
      snapshotThroughSeq: 0,
      events: rows.slice(i, Math.min(i + 500, to)).map((r, j) => ({
        seq: i + j + 1,
        eventId: randomUUID().replaceAll('-', ''),
        table: r.table,
        op: r.op,
        key: r.key,
        data: r.data,
        origin: 'live' as const,
        createdAt: new Date().toISOString(),
      })),
    });
  }
  const n = await pool.query<{ sales: number; seq: number }>(
    'SELECT (SELECT count(*)::int FROM store_sales) AS sales, (SELECT accepted_through_seq::int FROM sync_installation) AS seq',
  );
  console.info(JSON.stringify({ phase, ...n.rows[0] }));
} finally {
  await pool.end();
}
