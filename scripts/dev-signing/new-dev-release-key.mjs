// DEVELOPMENT ONLY. Creates an Ed25519 release-signing key pair OUTSIDE the repository and prints
// the public trust file a development build reads (PHARMAPRO_UPDATE_TRUST_FILE).
//   node scripts/dev-signing/new-dev-release-key.mjs <outDir> <kid-suffix> <feedUrl> <certThumbprint>
// The private key never enters Git, the installer or the app. Production keys are separate and
// are never created by this script (kids always start with rel_dev_).
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [out, suffix, feedUrl, thumb] = process.argv.slice(2);
if (!out || !suffix || !feedUrl || !thumb) {
  console.error('usage: new-dev-release-key.mjs <outDir> <kid-suffix> <feedUrl> <certThumbprint>');
  process.exit(2);
}
const dir = resolve(out);
if (dir.startsWith(resolve(new URL('../..', import.meta.url).pathname)))
  throw new Error('Refusing to write a private key inside the repository.');
if (!/^[A-Za-z0-9_]{1,32}$/.test(suffix)) throw new Error('kid suffix: letters, digits, _ only');
const kid = `rel_dev_${suffix}`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const keyFile = join(dir, `${kid}.pem`);
if (existsSync(keyFile)) throw new Error(`${keyFile} exists; not overwriting a key.`);
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const trust = {
  feedUrl,
  releaseKeys: { [kid]: raw.toString('base64url') },
  publisherThumbprints: [thumb.toUpperCase()],
};
writeFileSync(join(dir, 'dev-update-trust.json'), `${JSON.stringify(trust, null, 2)}\n`);
console.info(`Private key: ${keyFile} (keep out of Git; licence server LICENSE_RELEASE_KEY_FILE)`);
console.info(`Kid: ${kid} (LICENSE_RELEASE_KID)`);
console.info(`Public trust file: ${join(dir, 'dev-update-trust.json')} (PHARMAPRO_UPDATE_TRUST_FILE)`);
