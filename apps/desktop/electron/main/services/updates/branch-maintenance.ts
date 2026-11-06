import { randomUUID } from 'node:crypto';
import { one, run, transaction } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';
import { AppError } from '../../errors';

// No automatic unlock on timeout or process restart. An expired lease cannot install, but
// remains a write barrier until an administrator explicitly resumes the branch.
export class BranchMaintenance {
  constructor(
    private readonly db: LocalDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}
  acquire(minutes: number, by: string) {
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240)
      throw new AppError('VALIDATION', 'Choose 5–240 minutes.');
    return transaction(this.db, () => {
      if (
        one(this.db, "SELECT id FROM print_jobs WHERE status IN ('processing','uncertain') LIMIT 1")
      )
        throw new AppError(
          'CONFLICT',
          'Resolve printing and uncertain receipts before maintenance.',
        );
      const old = one<{ token: string; until_at: string }>(
        this.db,
        'SELECT * FROM branch_update_lock WHERE id=1',
      );
      if (old) {
        if (Date.parse(old.until_at) <= this.now().getTime())
          throw new AppError(
            'CONFLICT',
            'Expired maintenance requires explicit administrator recovery.',
          );
        return { token: old.token, until: old.until_at };
      }
      const token = randomUUID(),
        until = new Date(this.now().getTime() + minutes * 60_000).toISOString();
      run(
        this.db,
        'INSERT INTO branch_update_lock(id,token,until_at,opened_by) VALUES(1,?,?,?)',
        token,
        until,
        by,
      );
      run(
        this.db,
        'INSERT INTO update_history(at,event,detail) VALUES(?,?,?)',
        this.now().toISOString(),
        'window_opened',
        `Branch writes paused by ${by}`,
      );
      return { token, until };
    });
  }
  valid(token: string) {
    const r = one<{ token: string; until_at: string }>(
      this.db,
      'SELECT * FROM branch_update_lock WHERE id=1',
    );
    return !!r && r.token === token && Date.parse(r.until_at) > this.now().getTime();
  }
  startInstall(token: string, counterId: string, version: string) {
    if (!/^\d+\.\d+\.\d+$/.test(version) || !this.valid(token))
      throw new AppError('CONFLICT', 'A live branch maintenance lease is required.');
    const old = one<{ target_version: string }>(
      this.db,
      'SELECT target_version FROM branch_update_installs WHERE counter_id=?',
      counterId,
    );
    if (old && old.target_version !== version)
      throw new AppError('CONFLICT', 'This counter already has an unresolved update.');
    run(
      this.db,
      'INSERT OR IGNORE INTO branch_update_installs(counter_id,target_version) VALUES(?,?)',
      counterId,
      version,
    );
  }
  cancel(counterId: string) {
    run(this.db, 'DELETE FROM branch_update_installs WHERE counter_id=?', counterId);
  }
  recovered(counterId: string, runningVersion: string) {
    // Replaced/failed PCs require supervised recovery, not a silent unlock.
    run(
      this.db,
      'DELETE FROM branch_update_installs WHERE counter_id=? AND target_version=?',
      counterId,
      runningVersion,
    );
  }
  release(token: string, by: string) {
    transaction(this.db, () => {
      if (one(this.db, 'SELECT counter_id FROM branch_update_installs LIMIT 1'))
        throw new AppError(
          'CONFLICT',
          'An update has not reported its target version. Keep the branch paused and use supervised recovery.',
        );
      run(this.db, 'DELETE FROM branch_update_lock WHERE id=1 AND token=?', token);
      run(
        this.db,
        'INSERT INTO update_history(at,event,detail) VALUES(?,?,?)',
        this.now().toISOString(),
        'window_closed',
        `Branch resumed by ${by}`,
      );
    });
  }
}

export interface UpdateCoordination {
  open(minutes: number, by: string): Promise<{ token: string; until: string }>;
  verify(token: string): Promise<boolean>;
  start(token: string, version: string): Promise<void>;
  recovered(version: string): Promise<void>;
  cancel(): Promise<void>;
  close(token: string, by: string): Promise<void>;
}
