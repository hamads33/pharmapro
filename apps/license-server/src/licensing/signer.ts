import { readFileSync } from 'node:fs';
import { publicKeyOf } from '@pharmapro/licensing';
import type pg from 'pg';

/**
 * The licence-signing key. The private key is read from a file on the licensing server
 * (LICENSE_SIGNING_KEY_FILE, mode 600), never from the database, the repository or anything
 * shipped to customers. Before signing, its public half must match the database's ACTIVE
 * signing-key record, so a wrong or retired key file cannot silently sign licences.
 */
export interface Signer {
  kid: string;
  privateKeyPem: string;
  publicKey: string;
}

export class SignerError extends Error {
  override name = 'SignerError';
}

export function loadSignerFile(kid: string, file: string): Signer {
  const pem = readFileSync(file, 'utf8');
  return { kid, privateKeyPem: pem, publicKey: publicKeyOf(pem) };
}

/**
 * Checked before every signature, on the caller's own connection: inside an activation that is
 * the transaction holding the licence row lock, so the check never waits for a second pool
 * connection (which, under a burst of activations, could all be waiting on that same lock).
 */
export async function assertActiveSigner(
  db: pg.Pool | pg.PoolClient,
  signer: Signer,
): Promise<void> {
  const { rows } = await db.query<{ public_key: string; status: string }>(
    'SELECT public_key, status FROM signing_keys WHERE kid = $1',
    [signer.kid],
  );
  const row = rows[0];
  if (!row)
    throw new SignerError(
      `Signing key ${signer.kid} is not registered (license:admin register-key).`,
    );
  if (row.public_key !== signer.publicKey)
    throw new SignerError(
      `The key file does not match the registered public key of ${signer.kid}.`,
    );
  if (row.status !== 'active')
    throw new SignerError(`Signing key ${signer.kid} is ${row.status}, not active.`);
}
