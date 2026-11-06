// One-time encrypted private-stage logical backup, not an off-site/PITR or production backup service.
import fs from 'node:fs';
import crypto from 'node:crypto';
import cp from 'node:child_process';
const root = '/opt/pharmapro-staging/runtime/postgres';
const directory = '/var/backups/pharmapro-staging/encrypted';
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const keyFile = '/etc/pharmapro-staging/backup.key';
if (!fs.existsSync(keyFile))
  fs.writeFileSync(keyFile, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
const key = fs.readFileSync(keyFile);
const results = [];
for (const name of ['cloud', 'vendor']) {
  const database = `pharma_stage_${name}`;
  const dump = cp.execFileSync(
    'runuser',
    [
      '-u',
      'pharma-stage-pg',
      '--',
      `${root}/usr/lib/postgresql/16/bin/pg_dump`,
      '-h',
      '/run/pharmapro-staging-postgres',
      '-p',
      '55432',
      '-U',
      'pharma-stage-pg',
      '-Fc',
      database,
    ],
    {
      env: { ...process.env, LD_LIBRARY_PATH: `${root}/usr/lib/x86_64-linux-gnu` },
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const data = Buffer.concat([
    Buffer.from('PPSTAGE1'),
    nonce,
    cipher.update(dump),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const file = `${directory}/${database}-${Date.now()}.aesgcm`;
  fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' });
  const restored = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(8, 20));
  restored.setAuthTag(data.subarray(-16));
  const decoded = Buffer.concat([restored.update(data.subarray(20, -16)), restored.final()]);
  if (!decoded.equals(dump)) throw Error('Encrypted backup verification failed');
  const list = cp
    .execFileSync(`${root}/usr/lib/postgresql/16/bin/pg_restore`, ['--list'], {
      input: decoded,
      env: { ...process.env, LD_LIBRARY_PATH: `${root}/usr/lib/x86_64-linux-gnu` },
      maxBuffer: 2 * 1024 * 1024,
    })
    .toString();
  if (!list.includes('TABLE')) throw Error('Backup archive inventory missing tables');
  results.push({
    database,
    encryptedBytes: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
    decryptAndArchiveListVerified: true,
  });
}
console.info(
  JSON.stringify(
    {
      results,
      limitations: [
        'Local one-time logical backup only',
        'Key remains server-root-only; off-host custody pending',
        'No off-site/PITR, recurring schedule or restore-to-database rehearsal claimed',
        '16 MiB initial-dump ceiling; replace with reviewed streaming automation before real data',
      ],
    },
    null,
    2,
  ),
);
