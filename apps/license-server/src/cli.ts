import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { b64u, publicKeyOf, rawPublicKey } from '@pharmapro/licensing';
import { mfaKey } from './auth/totp';
import { VendorAuth } from './auth/vendor-auth';
import type { VendorRole } from './auth/vendor-auth';
import { VENDOR_ROLES } from './auth/permissions';
import { loadConfig } from './config';
import { defaultMigrationsDir, loadPgMigrations, migratePostgres } from './db/migrate';
import { createPool } from './db/pool';
import { LicensingService } from './licensing/service';

/**
 * Licensing server operator CLI (needs shell access to the licensing server). The private
 * signing key is created HERE, written to a file with mode 600, and never printed.
 *
 *   keygen <kid> <file>          new Ed25519 signing key file (prints only the public key)
 *   register-key <kid> <file>    record the public half as 'retiring' (trusted, not signing)
 *   activate-key <kid>           make it the signing key (the previous active one -> retiring)
 *   retire-key <kid>             stop trusting it in new desktop builds (after re-issuing)
 *   trusted-keys                 print the desktop trusted-keys map (non-retired keys)
 *   migrate                      apply database/license/migrations
 *   bootstrap-super-admin <email> "<name>"   FIRST super admin only (refused once one exists)
 *   create-admin <email> "<name>" <role>   role: super_admin|operations_admin|support_engineer|license_manager|auditor
 *   reset-password <email>       prints a one-time reset link token
 *   reset-mfa <email> "<reason>" lost phone: enrol again at next sign-in
 *   disable-admin <email>
 *   purge                        retention: clear old address hashes, drop old refused requests
 */
const [cmd, ...args] = process.argv.slice(2);
const usage = () => {
  console.error(
    'Usage: license:admin <keygen|register-key|activate-key|retire-key|trusted-keys|migrate|bootstrap-super-admin|create-admin|reset-password|reset-mfa|disable-admin|purge> ...',
  );
  process.exit(2);
};

if (cmd === 'keygen') {
  const [kid, file] = args;
  if (!kid || !/^[A-Za-z0-9_-]{4,64}$/.test(kid) || !file) usage();
  if (existsSync(file!)) {
    console.error('Refusing to overwrite an existing key file.');
    process.exit(1);
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(file!, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
    flag: 'wx',
  });
  console.info(
    `Private key written to ${file} (mode 600). Keep it off the repository, installers and customer backups.`,
  );
  console.info(`kid: ${kid}`);
  console.info(`public key: ${b64u(rawPublicKey(publicKey))}`);
  process.exit(0);
}

const config = loadConfig();
if (!config.LICENSE_DATABASE_URL) {
  console.error('LICENSE_DATABASE_URL is not set.');
  process.exit(2);
}
const pool = createPool(config.LICENSE_DATABASE_URL);
const auth = new VendorAuth(
  pool,
  mfaKey(config.LICENSE_MFA_KEY ?? `derived:${config.LICENSE_SESSION_SECRET ?? ''}`),
);
const origin = config.LICENSE_ADMIN_ORIGINS[0];
try {
  switch (cmd) {
    case 'migrate': {
      const r = await migratePostgres(pool, loadPgMigrations(defaultMigrationsDir()));
      console.info(
        `Licensing schema v${r.fromVersion} -> v${r.toVersion}; applied: ${r.applied.join(', ') || 'none'}`,
      );
      console.info('Now apply database/license/roles.sql for the runtime role.');
      break;
    }
    case 'register-key': {
      const [kid, file] = args;
      if (!kid || !file) usage();
      const { readFileSync } = await import('node:fs');
      const pub = publicKeyOf(readFileSync(file!, 'utf8'));
      await pool.query(
        "INSERT INTO signing_keys (kid, public_key, status) VALUES ($1, $2, 'retiring')",
        [kid, pub],
      );
      await pool.query(
        "INSERT INTO license_audit (actor, action, details) VALUES ('system', 'signing_key.registered', $1)",
        [JSON.stringify({ kid, publicKey: pub })],
      );
      console.info(
        `Registered ${kid} (${pub}). Add it to the desktop trusted keys and release that build BEFORE activating it.`,
      );
      break;
    }
    case 'activate-key': {
      const [kid] = args;
      if (!kid) usage();
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(
          "UPDATE signing_keys SET status = 'retiring' WHERE status = 'active' AND kid <> $1",
          [kid],
        );
        const r = await c.query(
          "UPDATE signing_keys SET status = 'active', activated_at = now() WHERE kid = $1 AND status <> 'retired'",
          [kid],
        );
        if (!r.rowCount) throw new Error(`Unknown or retired key ${kid}`);
        await c.query(
          "INSERT INTO license_audit (actor, action, details) VALUES ('system', 'signing_key.activated', $1)",
          [JSON.stringify({ kid })],
        );
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
      console.info(
        `${kid} now signs new licences. Restart the licensing server with LICENSE_SIGNING_KID=${kid} and its key file.`,
      );
      break;
    }
    case 'retire-key': {
      const [kid] = args;
      const r = await pool.query(
        "UPDATE signing_keys SET status = 'retired', retired_at = now() WHERE kid = $1 AND status = 'retiring'",
        [kid],
      );
      if (!r.rowCount) throw new Error('Only a retiring (not active) key can be retired.');
      await pool.query(
        "INSERT INTO license_audit (actor, action, details) VALUES ('system', 'signing_key.retired', $1)",
        [JSON.stringify({ kid })],
      );
      console.info(`${kid} retired. Remove it from the desktop trusted keys in the next build.`);
      break;
    }
    case 'trusted-keys': {
      const { rows } = await pool.query(
        "SELECT kid, public_key FROM signing_keys WHERE status <> 'retired' ORDER BY created_at",
      );
      console.info(
        JSON.stringify(Object.fromEntries(rows.map((r) => [r.kid, r.public_key])), null, 2),
      );
      break;
    }
    case 'bootstrap-super-admin': {
      const [email, name] = args;
      if (!email || !name) usage();
      const r = await auth.bootstrapSuperAdmin(email!, name!);
      console.info(
        `Super Admin created. Set-up link (valid 30 minutes, once): ${origin}/#/setup/${r.token}`,
      );
      console.info(
        'Two-step verification is enrolled at the first sign-in (mandatory). No default password exists.',
      );
      break;
    }
    case 'create-admin': {
      const [email, name, role] = args;
      if (!email || !name || !(VENDOR_ROLES as readonly string[]).includes(role ?? '')) usage();
      const r = await auth.createAdmin(email!, name!, role as VendorRole);
      console.info(`Created. Set-up link (valid 30 minutes, once): ${origin}/#/setup/${r.token}`);
      console.info('Two-step verification is enrolled at the first sign-in (mandatory).');
      break;
    }
    case 'reset-password': {
      const { rows } = await pool.query('SELECT id FROM vendor_admins WHERE email = $1', [
        args[0]?.toLowerCase(),
      ]);
      if (!rows[0]) throw new Error('No such vendor admin.');
      console.info(
        `Reset link (valid 30 minutes, once): ${origin}/#/setup/${await auth.issueToken(rows[0].id, 'reset')}`,
      );
      break;
    }
    case 'reset-mfa': {
      const [email, reason] = args;
      if (!email || !reason) usage();
      await auth.resetMfa(email!, reason!);
      console.info(
        'Two-step verification cleared; sessions ended. Enrolment is required at the next sign-in.',
      );
      break;
    }
    case 'disable-admin': {
      const r = await pool.query(
        "UPDATE vendor_admins SET status = 'disabled' WHERE email = $1 RETURNING id",
        [args[0]?.toLowerCase()],
      );
      if (!r.rows[0]) throw new Error('No such vendor admin.');
      await pool.query(
        'UPDATE vendor_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL',
        [r.rows[0].id],
      );
      await pool.query(
        "INSERT INTO license_audit (actor, admin_id, action) VALUES ('system', $1, 'vendor.admin.disabled')",
        [r.rows[0].id],
      );
      console.info('Disabled; sessions ended.');
      break;
    }
    case 'purge': {
      const svc = new LicensingService(
        pool,
        async () => {
          throw new Error('not needed');
        },
        { ipKey: Buffer.alloc(32) },
      );
      console.info(JSON.stringify(await svc.purge()));
      break;
    }
    default:
      usage();
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
