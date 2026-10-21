/**
 * Operator commands for the cloud side of sync (run on the server, never from the desktop):
 *   pnpm --filter @pharmapro/api sync:admin pair            one-time pairing code (15 min)
 *   pnpm --filter @pharmapro/api sync:admin devices         list paired devices
 *   pnpm --filter @pharmapro/api sync:admin revoke <id|active>
 *   pnpm --filter @pharmapro/api sync:admin status          freshness + latest reconciliation
 *   pnpm --filter @pharmapro/api sync:admin rejected        events refused by the cloud
 */
import { loadConfig } from './config';
import { createPool } from './db/pool';
import { freshness } from './sync/reconcile';
import { SyncService } from './sync/service';

const config = loadConfig();
if (!config.DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const pool = createPool(config.DATABASE_URL);
const service = new SyncService(pool);
const [command, arg] = process.argv.slice(2);
try {
  switch (command) {
    case 'pair': {
      const { code, expiresAt } = await service.createPairingCode();
      console.info(
        `Pairing code: ${code}\nValid until ${expiresAt.toISOString()} (one use). Enter it in the desktop Sync Center.`,
      );
      break;
    }
    case 'devices':
      // eslint-disable-next-line no-console -- operator CLI output
      console.table(await service.listDevices());
      break;
    case 'revoke': {
      if (!arg) throw new Error('Usage: revoke <device-id | active>');
      const n = await service.revoke(arg as 'active');
      console.info(
        n
          ? `Revoked ${n} device(s). Its credential stops working immediately.`
          : 'No active device matched.',
      );
      break;
    }
    case 'status':
      console.info(JSON.stringify(await freshness(pool), null, 2));
      break;
    case 'rejected':
      // eslint-disable-next-line no-console -- operator CLI output
      console.table(
        (
          await pool.query(
            'SELECT id, received_at, seq, code, reason FROM sync_rejected_events ORDER BY id DESC LIMIT 50',
          )
        ).rows,
      );
      break;
    default:
      console.error('Commands: pair | devices | revoke <id|active> | status | rejected');
      process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
