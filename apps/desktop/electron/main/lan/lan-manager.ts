import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { IpcResult } from '@pharmapro/contracts';
import { one, run } from '../db/query';
import { AppError } from '../errors';
import type { Backend } from '../handlers';
import { writeAudit } from '../services/audit';
import type { SecretStore } from '../services/cloud/secret-store';
import type { ActionContext } from '../services/context';
import type { LicenseService } from '../services/licensing/license-service';
import { OrganizationService } from '../services/organization';
import { generateLanIdentity } from './cert';
import type { LanIdentity } from './cert';
import { pairWithMainCounter } from './client';
import type { ClientConfig } from './client';
import type { LanControl } from './control';
import { BranchEngineServer } from './engine-server';
import { DEFAULT_LAN_PORT } from './protocol';

/**
 * LAN files under <userData>/lan/ (never in the pharmacy database, never in backups):
 *   identity.json  this PC's certificate + private key (protected by Windows DPAPI)
 *   client.json    ONLY on a LAN counter: the pinned main counter and this counter's identity
 */
interface IdentityFile {
  certPem: string;
  protectedKey: string;
  fingerprint: string;
}

export function lanDir(userData: string) {
  return join(userData, 'lan');
}

/** This PC's LAN identity, created on first use. */
export async function loadOrCreateIdentity(
  userData: string,
  secrets: SecretStore,
  name: string,
): Promise<LanIdentity> {
  if (secrets.kind === 'unavailable')
    throw new AppError(
      'UNAVAILABLE',
      'This PC cannot protect the LAN key (Windows data protection is unavailable), so counters cannot be connected.',
    );
  const dir = lanDir(userData);
  const file = join(dir, 'identity.json');
  if (existsSync(file)) {
    const f = JSON.parse(readFileSync(file, 'utf8')) as IdentityFile;
    return {
      certPem: f.certPem,
      keyPem: secrets.reveal(f.protectedKey),
      fingerprint: f.fingerprint,
    };
  }
  mkdirSync(dir, { recursive: true });
  const id = await generateLanIdentity(name);
  const record: IdentityFile = {
    certPem: id.certPem,
    protectedKey: secrets.protect(id.keyPem),
    fingerprint: id.fingerprint,
  };
  writeFileSync(file, JSON.stringify(record, null, 2), { mode: 0o600 });
  return id;
}

export function readClientConfig(userData: string): ClientConfig | null {
  const file = join(lanDir(userData), 'client.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ClientConfig) : null;
}
export function writeClientConfig(userData: string, cfg: ClientConfig) {
  mkdirSync(lanDir(userData), { recursive: true });
  writeFileSync(join(lanDir(userData), 'client.json'), JSON.stringify(cfg, null, 2), {
    mode: 0o600,
  });
}

export function localAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);
}

export interface LanManagerOptions {
  userData: string;
  secrets: SecretStore;
  getBackend: () => Backend;
  licensing: LicenseService | null;
  maintenanceEnabled?: boolean;
  /** Fixed port (development/tests may override; installed builds use 47820, Q-85). */
  port?: number;
  relaunch: () => void;
}

/** The main counter's LAN server (Option A). Off until a manager turns it on. */
export class LanManager implements LanControl {
  private server: BranchEngineServer | null = null;
  private lastError: string | null = null;

  constructor(private readonly o: LanManagerOptions) {}

  private db() {
    const db = this.o.getBackend().services.db;
    if (!db) throw new AppError('UNAVAILABLE', 'The branch records are not available on this PC.');
    return db;
  }
  private port() {
    return this.o.port ?? DEFAULT_LAN_PORT;
  }
  private enabledFlag() {
    return (
      one<{ value: string }>(this.db(), "SELECT value FROM app_meta WHERE key = 'lan_enabled'")
        ?.value === '1'
    );
  }
  private require(ctx: ActionContext) {
    if (
      !new OrganizationService(this.db())
        .access(ctx.actor.id)
        .permissions.includes('counter.manage')
    )
      throw new AppError(
        'FORBIDDEN',
        'Only an administrator or the branch manager can manage counter connections.',
      );
  }

  /** At start-up: serve again if a manager turned LAN connections on earlier. */
  async init(): Promise<void> {
    try {
      if (this.o.getBackend().services.db && this.enabledFlag()) await this.start();
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
      console.error('[lan] could not start:', e);
    }
  }

  private async start() {
    if (this.server?.listening) return;
    const backend = this.o.getBackend();
    const identity = await loadOrCreateIdentity(
      this.o.userData,
      this.o.secrets,
      'PharmaPro main counter',
    );
    this.server = new BranchEngineServer({
      db: this.db(),
      services: backend.services,
      auth: backend.auth!,
      licensing: this.o.licensing,
      maintenanceEnabled: this.o.maintenanceEnabled,
      maintenanceBackup: async (ctx) =>
        this.o.getBackend().handlers.runBackupNow(undefined, { session: ctx.actor, now: ctx.now }),
      identity,
    });
    try {
      await this.server.start(this.port());
      this.lastError = null;
    } catch (e) {
      this.server = null;
      const busy = (e as NodeJS.ErrnoException).code === 'EADDRINUSE';
      this.lastError = busy
        ? `Port ${this.port()} is already used by another program on this PC.`
        : 'Counter connections could not be started.';
      throw new AppError('UNAVAILABLE', this.lastError);
    }
  }

  /** Update maintenance probe: does this PC host counters, and how many are connected now. */
  topology(): { isMainCounter: boolean; connectedCounters: number } {
    return {
      isMainCounter: !!this.server?.listening,
      connectedCounters: this.server?.connectedCounters ?? 0,
    };
  }

  async stop(): Promise<void> {
    await this.server?.stop();
    this.server = null;
  }

  status(ctx: ActionContext): IpcResult<'getLanStatus'> {
    this.require(ctx);
    return {
      role: 'main',
      enabled: this.enabledFlag(),
      listening: !!this.server?.listening,
      port: this.port(),
      addresses: localAddresses(),
      fingerprint: this.server?.fingerprint ?? null,
      error: this.lastError,
    };
  }

  async setEnabled(ctx: ActionContext, enabled: boolean): Promise<IpcResult<'setLanEnabled'>> {
    this.require(ctx);
    if (enabled) await this.start();
    else await this.stop();
    const db = this.db();
    run(
      db,
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('lan_enabled', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      enabled ? '1' : '0',
      ctx.now.toISOString(),
    );
    writeAudit(db, {
      userId: ctx.actor.id,
      action: enabled ? 'lan.enabled' : 'lan.disabled',
      summary: enabled
        ? `Counter connections turned on (port ${this.port()})`
        : 'Counter connections turned off',
      at: ctx.now,
    });
    return this.status(ctx);
  }

  async pairingCode(
    ctx: ActionContext,
    counterId: string,
  ): Promise<IpcResult<'createPairingCode'>> {
    this.require(ctx);
    if (!this.server?.listening)
      throw new AppError('CONFLICT', 'Turn on counter connections first.');
    const { code, expiresAt } = await this.server.createPairingCode(ctx, counterId);
    return {
      counterId,
      code: `${code.slice(0, 5)}-${code.slice(5)}`,
      expiresAt,
      addresses: localAddresses(),
      port: this.port(),
      fingerprint: this.server.fingerprint,
    };
  }

  /**
   * A NEW PC (no users, no records) joins a branch as an extra counter: it pairs with the main
   * counter, stores the pinned connection and restarts as a LAN counter. Its own empty database is
   * left untouched and unused; it never becomes a second ledger.
   */
  async join(input: { address: string; code: string }): Promise<IpcResult<'joinBranch'>> {
    const db = this.db();
    const users = (one<{ n: number }>(db, 'SELECT count(*) AS n FROM users')?.n ?? 0) > 0;
    const records =
      (one<{ n: number }>(
        db,
        'SELECT (SELECT count(*) FROM sales) + (SELECT count(*) FROM products) AS n',
      )?.n ?? 0) > 0;
    if (users || records)
      throw new AppError(
        'CONFLICT',
        'This PC already keeps a pharmacy’s records, so it cannot become an extra counter. Use a new PC.',
      );
    const identity = await loadOrCreateIdentity(
      this.o.userData,
      this.o.secrets,
      'PharmaPro counter',
    );
    let paired;
    try {
      paired = await pairWithMainCounter(input.address, input.code, identity);
    } catch (e) {
      throw new AppError('FORBIDDEN', e instanceof Error ? e.message : 'Pairing failed.');
    }
    writeClientConfig(this.o.userData, { ...paired, printerName: null });
    setTimeout(() => this.o.relaunch(), 1500);
    return {
      mode: 'client',
      state: 'connected',
      mainAddress: `${paired.address}:${paired.port}`,
      counterCode: paired.counterCode,
      counterName: paired.counterName,
      branchName: paired.branchName,
      lastContactAt: new Date().toISOString(),
      roundTripMs: null,
      message: 'Connected. Behtreen POS restarts as this branch’s counter.',
    };
  }
}
