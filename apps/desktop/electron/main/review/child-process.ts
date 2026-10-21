import { writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/**
 * Helpers for the review tests that run the real services in a child process and kill it.
 *
 * `--import` takes a URL: a Windows path such as C:\...\index.mjs would be read as the URL scheme
 * "c:" and the child would exit before running, so the TypeScript loader is passed as file://.
 */
export const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href;

/** Written to stderr by a child just before it kills itself. */
export const SELF_KILL_MARKER = 'PHARMAPRO_TEST_SELF_KILL';

/** In a child: die at once, like a power cut or Task Manager "End task" (no cleanup, no rollback). */
export function killSelf(): never {
  writeSync(2, `${SELF_KILL_MARKER}\n`);
  process.kill(process.pid, 'SIGKILL');
  throw new Error('unreachable');
}

/**
 * In the test: did the child die by killSelf()? POSIX reports the signal. Windows has no signals
 * (the process is terminated with exit code 1 and signal null), so there the child must have
 * written the marker, exited non-zero and printed no result.
 */
export function killedBySelf(r: {
  signal: NodeJS.Signals | null;
  status?: number | null;
  stdout: string;
  stderr: string;
}): boolean {
  if (process.platform !== 'win32') return r.signal === 'SIGKILL';
  return r.stderr.includes(SELF_KILL_MARKER) && r.status !== 0 && r.stdout.trim() === '';
}
