/**
 * Portable encrypted backups (.ppbak, format 1) — Q-69. Self-contained (uses only the `req` it is
 * given) so it can run in a worker thread like the snapshot job.
 *
 * Construction (standard primitives only, no custom cryptography):
 *   master key  = scrypt(passphrase, kdfSalt[16], N=2^17, r=8, p=1) → 32 bytes
 *   file key    = HKDF-SHA256(master key, fileSalt[32], "pharmapro-backup/1") → 32 bytes
 *   payload     = u32be(len(manifest JSON)) || manifest JSON || SQLite file bytes
 *   chunks      = AES-256-GCM over 1 MiB pieces; nonce = 0x00000000 || u64be(index);
 *                 AAD = SHA-256(header bytes) || u64be(index) || [1 if last chunk else 0]
 *   file        = "PPBAK\0\0\1" || u32be(len(header)) || header JSON || (u32be(len) || ct || tag)*
 *
 * Every chunk authenticates the header, its position and whether it is the last one, so changed
 * bytes, reordered/removed chunks and truncation are all detected. A key-check value (HMAC of the
 * file key) tells a wrong passphrase apart from a damaged file. Unique file keys per file make the
 * counter nonces safe. Decryption writes only to `output` (the caller's ".partial" file in the
 * protected backup folder) and nothing else; on any failure the caller deletes it.
 */
export const PPBAK_MAGIC = 'PPBAK\0\0\x01';
export const PPBAK_CHUNK = 1 << 20;
export const KDF_DEFAULT = { N: 1 << 17, r: 8, p: 1 };

export interface PortableHeader {
  format: 1;
  kdf: { alg: 'scrypt'; N: number; r: number; p: number; salt: string };
  fileSalt: string;
  keyCheck: string;
  chunkSize: number;
  createdAt: string;
  appVersion: string;
}

export interface EncryptInput {
  mode: 'encrypt';
  input: string; // SQLite backup file
  output: string; // destination (.partial)
  manifest: unknown; // backup manifest (encrypted with the data)
  masterKey: string; // base64 32 bytes (derived from the passphrase)
  kdf: PortableHeader['kdf'];
  createdAt: string;
  appVersion: string;
}
export interface DecryptInput {
  mode: 'decrypt';
  input: string; // .ppbak file
  output: string; // decrypted SQLite (.partial)
  passphrase?: string;
  masterKey?: string; // base64; alternative to the passphrase (this PC's stored key)
}
export type PortableResult =
  | { ok: true; sha256: string; sizeBytes: number; manifest: unknown; header: PortableHeader }
  | {
      ok: false;
      code: 'wrong_passphrase' | 'corrupt' | 'not_a_backup' | 'unsupported';
      message: string;
    };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = (id: string) => any;

export function portableJob(req: Req, job: EncryptInput | DecryptInput): PortableResult {
  const crypto = req('node:crypto');
  const fs = req('node:fs');
  const MAGIC = Buffer.from('PPBAK\0\0\x01', 'latin1');
  const CHUNK = 1 << 20;
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const u64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64BE(BigInt(n));
    return b;
  };
  const fileKeyOf = (master: Buffer, fileSalt: Buffer): Buffer =>
    Buffer.from(crypto.hkdfSync('sha256', master, fileSalt, 'pharmapro-backup/1', 32));
  const keyCheckOf = (fileKey: Buffer) =>
    crypto
      .createHmac('sha256', fileKey)
      .update('pharmapro-backup-key-check')
      .digest()
      .subarray(0, 16);

  if (job.mode === 'encrypt') {
    const master = Buffer.from(job.masterKey, 'base64');
    const fileSalt = crypto.randomBytes(32);
    const fileKey = fileKeyOf(master, fileSalt);
    const header: PortableHeader = {
      format: 1,
      kdf: job.kdf,
      fileSalt: fileSalt.toString('base64'),
      keyCheck: keyCheckOf(fileKey).toString('base64'),
      chunkSize: CHUNK,
      createdAt: job.createdAt,
      appVersion: job.appVersion,
    };
    const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
    const headerHash = crypto.createHash('sha256').update(headerBytes).digest();
    const manifest = Buffer.from(JSON.stringify(job.manifest), 'utf8');
    const total = 4 + manifest.length + fs.statSync(job.input).size;
    const out = fs.openSync(job.output, 'w', 0o600);
    const inp = fs.openSync(job.input, 'r');
    try {
      fs.writeSync(out, Buffer.concat([MAGIC, u32(headerBytes.length), headerBytes]));
      // Plaintext stream: prefix (length + manifest) then the database bytes.
      let prefix: Buffer = Buffer.concat([u32(manifest.length), manifest]);
      let produced = 0;
      let index = 0;
      const buf = Buffer.alloc(CHUNK);
      for (;;) {
        const p = prefix.subarray(0, CHUNK);
        p.copy(buf, 0);
        let fill = p.length;
        prefix = prefix.subarray(p.length);
        while (fill < CHUNK) {
          const n = fs.readSync(inp, buf, fill, CHUNK - fill, null);
          if (n === 0) break;
          fill += n;
        }
        const plain = buf.subarray(0, fill);
        produced += fill;
        const last = produced >= total;
        const nonce = Buffer.concat([Buffer.alloc(4), u64(index)]);
        const cipher = crypto.createCipheriv('aes-256-gcm', fileKey, nonce);
        cipher.setAAD(Buffer.concat([headerHash, u64(index), Buffer.from([last ? 1 : 0])]));
        const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
        fs.writeSync(out, Buffer.concat([u32(ct.length), ct, cipher.getAuthTag()]));
        index++;
        if (last) break;
      }
      fs.fsyncSync(out);
    } finally {
      fs.closeSync(inp);
      fs.closeSync(out);
    }
    const fileHash = crypto.createHash('sha256');
    const fd = fs.openSync(job.output, 'r');
    try {
      const b = Buffer.alloc(CHUNK);
      for (;;) {
        const n = fs.readSync(fd, b, 0, b.length, null);
        if (n === 0) break;
        fileHash.update(b.subarray(0, n));
      }
    } finally {
      fs.closeSync(fd);
    }
    const fileSha: string = fileHash.digest('hex');
    return {
      ok: true,
      sha256: fileSha,
      sizeBytes: fs.statSync(job.output).size,
      manifest: job.manifest,
      header,
    };
  }

  // ---- decrypt ----
  const inp = fs.openSync(job.input, 'r');
  let out: number | null = null;
  try {
    const size: number = fs.fstatSync(inp).size;
    const readAt = (pos: number, n: number): Buffer => {
      const b = Buffer.alloc(Math.max(0, Math.min(n, size - pos)));
      let got = 0;
      while (got < b.length) {
        const r = fs.readSync(inp, b, got, b.length - got, pos + got);
        if (r === 0) break;
        got += r;
      }
      return b.subarray(0, got);
    };
    const magic = readAt(0, 8);
    if (!magic.equals(MAGIC))
      return magic.subarray(0, 5).toString('latin1') === 'PPBAK'
        ? {
            ok: false,
            code: 'unsupported',
            message: 'This backup was made by a newer Behtreen POS version.',
          }
        : {
            ok: false,
            code: 'not_a_backup',
            message: 'This file is not an encrypted Behtreen POS backup.',
          };
    const hl = readAt(8, 4);
    if (hl.length < 4 || hl.readUInt32BE() > 65536)
      return { ok: false, code: 'corrupt', message: 'The backup file is damaged (header).' };
    const headerBytes = readAt(12, hl.readUInt32BE());
    let header: PortableHeader;
    try {
      header = JSON.parse(headerBytes.toString('utf8'));
    } catch {
      return { ok: false, code: 'corrupt', message: 'The backup file is damaged (header).' };
    }
    if (header.format !== 1 || header.kdf?.alg !== 'scrypt')
      return { ok: false, code: 'unsupported', message: 'Unsupported backup format.' };
    const { N, r, p } = header.kdf;
    // Bound the work a crafted file can demand.
    if (!(
      N >= 1 << 14 &&
      N <= 1 << 20 &&
      (N & (N - 1)) === 0 &&
      r >= 1 &&
      r <= 16 &&
      p >= 1 &&
      p <= 4
    ))
      return { ok: false, code: 'corrupt', message: 'The backup file is damaged (key settings).' };
    const master = job.masterKey
      ? Buffer.from(job.masterKey, 'base64')
      : Buffer.from(
          crypto.scryptSync(
            String(job.passphrase ?? '').normalize('NFKC'),
            Buffer.from(header.kdf.salt, 'base64'),
            32,
            { N, r, p, maxmem: 256 * N * r + (1 << 20) },
          ),
        );
    const fileKey = fileKeyOf(master, Buffer.from(header.fileSalt, 'base64'));
    const check = Buffer.from(header.keyCheck, 'base64');
    const mine = keyCheckOf(fileKey);
    if (check.length !== mine.length || !crypto.timingSafeEqual(check, mine))
      return {
        ok: false,
        code: 'wrong_passphrase',
        message: 'The recovery passphrase is not correct for this backup.',
      };
    const headerHash = crypto.createHash('sha256').update(headerBytes).digest();
    // An empty output = verify only (nothing is written anywhere).
    out = job.output ? fs.openSync(job.output, 'w', 0o600) : null;
    const sha = crypto.createHash('sha256');
    let head: Buffer = Buffer.alloc(0); // plaintext until the manifest is complete
    let manifest: unknown = undefined;
    let written = 0;
    let index = 0;
    let pos = 12 + headerBytes.length;
    if (pos >= size)
      return { ok: false, code: 'corrupt', message: 'The backup file is incomplete (cut short).' };
    while (pos < size) {
      const lenBuf = readAt(pos, 4);
      const len = lenBuf.length === 4 ? lenBuf.readUInt32BE() : -1;
      if (len < 0 || len > CHUNK + 16 || pos + 4 + len + 16 > size)
        return {
          ok: false,
          code: 'corrupt',
          message: 'The backup file is damaged or incomplete (cut short).',
        };
      const ct = readAt(pos + 4, len);
      const tag = readAt(pos + 4 + len, 16);
      const next = pos + 4 + len + 16;
      const last = next === size;
      let plain: Buffer;
      try {
        const d = crypto.createDecipheriv(
          'aes-256-gcm',
          fileKey,
          Buffer.concat([Buffer.alloc(4), u64(index)]),
        );
        d.setAAD(Buffer.concat([headerHash, u64(index), Buffer.from([last ? 1 : 0])]));
        d.setAuthTag(tag);
        plain = Buffer.concat([d.update(ct), d.final()]);
      } catch {
        return {
          ok: false,
          code: 'corrupt',
          message: last
            ? 'The backup file is damaged or incomplete (it does not end where it should).'
            : 'The backup file is damaged or was changed.',
        };
      }
      if (manifest === undefined) {
        head = Buffer.concat([head, plain]);
        if (head.length >= 4) {
          const ml = head.readUInt32BE();
          if (ml > 16 * CHUNK)
            return { ok: false, code: 'corrupt', message: 'The backup file is damaged.' };
          if (head.length >= 4 + ml) {
            manifest = JSON.parse(head.subarray(4, 4 + ml).toString('utf8'));
            plain = head.subarray(4 + ml);
            head = Buffer.alloc(0);
          } else plain = Buffer.alloc(0);
        } else plain = Buffer.alloc(0);
      }
      if (plain.length > 0) {
        if (out !== null) fs.writeSync(out, plain);
        sha.update(plain);
        written += plain.length;
      }
      index++;
      pos = next;
    }
    if (manifest === undefined)
      return { ok: false, code: 'corrupt', message: 'The backup file is damaged.' };
    if (out !== null) fs.fsyncSync(out);
    return { ok: true, sha256: sha.digest('hex'), sizeBytes: written, manifest, header };
  } finally {
    fs.closeSync(inp);
    if (out !== null) fs.closeSync(out);
  }
}
