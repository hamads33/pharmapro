/**
 * Operator commands for the cloud side of sync (run on the server, never from the desktop):
 *   pnpm --filter @pharmapro/api sync:admin pair            one-time pairing code (15 min)
 *   pnpm --filter @pharmapro/api sync:admin devices         list paired devices
 *   pnpm --filter @pharmapro/api sync:admin revoke <id|active>
 *   pnpm --filter @pharmapro/api sync:admin status          freshness + latest reconciliation
 *   pnpm --filter @pharmapro/api sync:admin rejected        events refused by the cloud
 *   pnpm --filter @pharmapro/api sync:admin verify          check a cloud database (live or test restore)
 *   … owner-invite <email> <name> | owner-reset <email> | owner-reset-mfa <email> <reason> | owner-disable <email>   owner web accounts
 */
import { loadConfig } from './config';
import { createPool } from './db/pool';
import { freshness } from './sync/reconcile';
import { OwnerAuth } from './owner/auth';
import { SyncService } from './sync/service';
import { verifyCloud } from './sync/verify';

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
    case 'verify': {
      // Read-only. Exit code 1 when the event log or the accounting identities are broken.
      const v = await verifyCloud(pool);
      console.info(JSON.stringify(v, null, 2));
      console.info(
        v.ok
          ? 'VERIFIED: event log complete and accounts reconcile.'
          : 'PROBLEMS FOUND (see "problems").',
      );
      if (!v.ok) process.exitCode = 1;
      break;
    }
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
    case 'owner-invite': {
      const [email, ...name] = process.argv.slice(3);
      if (!email || name.length === 0)
        throw new Error('Usage: owner-invite <email> <display name>');
      const { token } = await new OwnerAuth(pool).invite(email, name.join(' '));
      console.info(
        `One-time link (30 minutes): <dashboard address>/#/set-password?token=${token}\nSend it to the owner over a trusted channel.`,
      );
      break;
    }
    case 'owner-reset': {
      if (!arg) throw new Error('Usage: owner-reset <email>');
      const token = await new OwnerAuth(pool).issueReset(arg);
      console.info(
        `One-time reset link (30 minutes): <dashboard address>/#/set-password?token=${token}`,
      );
      break;
    }
    case 'owner-reset-mfa': {
      // Phone AND recovery codes lost. Verify the owner's identity out of band first.
      const [email, ...why] = process.argv.slice(3);
      if (!email || why.length === 0)
        throw new Error(
          'Usage: owner-reset-mfa <email> <reason, e.g. "phone lost, identity checked in person">',
        );
      await new OwnerAuth(pool).operatorResetMfa(email, why.join(' '));
      console.info(
        'Two-step verification removed, recovery codes deleted and every session ended (audited). The owner should set it up again after signing in.',
      );
      break;
    }
    case 'owner-disable': {
      if (!arg) throw new Error('Usage: owner-disable <email>');
      await new OwnerAuth(pool).disable(arg);
      console.info('Account disabled and its sessions revoked.');
      break;
    }
    default:
      console.error(
        'Commands: pair | devices | revoke <id|active> | status | verify | rejected | owner-invite <email> <name> | owner-reset <email> | owner-reset-mfa <email> <reason> | owner-disable <email>',
      );
      process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
