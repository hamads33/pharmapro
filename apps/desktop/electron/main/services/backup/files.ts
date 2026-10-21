import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  writeFileSync,
} from 'node:fs';

/** SHA-256 of a file, read in 1 MiB chunks. */
export function sha256File(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Flushes a file's contents to the disk (a rename alone does not). */
export function fsyncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Writes JSON so a crash leaves either the old or the new file, never half of one. */
export function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fsyncFile(tmp);
  renameSync(tmp, path);
}

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Turns file-system errors into what the person at the PC can do about them. */
export function explainFsError(error: unknown, where: string): { code: string; message: string } {
  const code = (error as { code?: string }).code ?? '';
  if (code === 'ENOSPC')
    return {
      code: 'disk_full',
      message: `The disk holding ${where} is full. Free some space (or lower "Keep" in Settings › Backup), then back up again.`,
    };
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
    return {
      code: 'no_permission',
      message: `PharmaPro is not allowed to write to ${where}. Choose another folder or ask whoever manages this PC to allow it.`,
    };
  if (code === 'ENOENT' || code === 'ENOTDIR')
    return {
      code: 'missing_folder',
      message: `${where} is not available (is the USB drive or network folder connected?).`,
    };
  return {
    code: 'failed',
    message: `The backup could not be written to ${where}. Nothing on this computer was changed.`,
  };
}
