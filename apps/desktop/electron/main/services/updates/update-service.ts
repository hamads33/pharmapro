import { one } from '../../db/query';
import type { UpdateCoordination } from './branch-maintenance';
import { acceptFreshManifest } from './update-state';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { decideOffer, verifyReleaseManifest } from '@pharmapro/licensing';
import type {
  InstalledState,
  OfferDecision,
  ReleaseChannel,
  ReleaseManifest,
  TrustedKeys,
} from '@pharmapro/licensing';
import { all, run } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';

/**
 * Packaged updates require explicit build-time release and publisher pins.
 *
 * Trust chain for one update:
 *   1. Signed release manifest (Ed25519 release key from THIS build's trust set) → which version,
 *      channel, rollout, installer SHA-512 and size.
 *   2. The downloaded installer must match that SHA-512 and size exactly.
 *   3. Windows Authenticode: the installer's publisher certificate must match this build's
 *      expected publisher (development: our self-signed DEV certificate thumbprint, never trusted
 *      by Windows; production: the future OV certificate, validated by Windows).
 *   4. Maintenance gate: never during an unfinished payment, a print in progress, or (main
 *      counter) while counters are connected without an approved maintenance window; a verified
 *      backup is made first.
 * The installer is the SAME NSIS installer (same appId and upgrade GUID), run in update mode.
 */
export type UpdateMode = 'disabled' | 'development' | 'production';

export interface PublisherCheck {
  /** 'valid': chain trusted by Windows. 'untrusted_root': signed, but root not trusted. */
  status: 'valid' | 'untrusted_root' | 'unsigned' | 'invalid' | 'unsupported';
  thumbprint: string | null;
  subject: string | null;
  productName?: string | null;
  productVersion?: string | null;
}

export interface UpdateConfig {
  mode: UpdateMode;
  packaged?: boolean;
  /** Fixed in the build; never configurable by the customer. */
  feedUrl: string | null;
  trustedReleaseKeys: TrustedKeys;
  /**
   * Expected installer publisher. Development: the DEV certificate thumbprint (status may be
   * 'untrusted_root' because it is self-signed). Production: subject + thumbprint, status 'valid'.
   */
  publisher: { thumbprints: string[]; requireTrustedRoot: boolean } | null;
  updatesDir: string;
}

export interface UpdateDeps {
  db: LocalDatabase;
  config: UpdateConfig;
  installed: () => InstalledState;
  fetch: (
    url: string,
    expectedSize?: number,
  ) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
    bytes: () => Promise<Uint8Array>;
  }>;
  checkPublisher: (file: string) => Promise<PublisherCheck>;
  maintenance: () => MaintenanceState;
  backup: (token?: string) => Promise<{ ok: boolean; detail: string }>;
  launchInstaller: (file: string) => void | Promise<void>;
  now: () => Date;
  coordination: UpdateCoordination;
  sleep?: (ms: number) => Promise<void>;
}

export interface MaintenanceState {
  /** A bill is being paid / completed right now. */
  paymentInProgress: boolean;
  /** Receipts the printer is processing right now. */
  printsInProgress: number;
  /** This computer hosts the branch service (main counter). */
  isMainCounter: boolean;
  /** LAN counters currently connected to this main counter. */
  connectedCounters: number;
  /** An administrator approved a maintenance window that is open now. */
  maintenanceApproved: boolean;
}

export type UpdateStatus =
  | { state: 'disabled'; reason: string }
  | { state: 'idle' }
  | { state: 'no_update'; reason: string }
  | { state: 'available'; manifest: ReleaseManifest }
  | { state: 'downloading'; manifest: ReleaseManifest; received: number; total: number }
  | { state: 'ready'; manifest: ReleaseManifest; file: string; publisher: PublisherCheck }
  | { state: 'failed'; detail: string };

export class UpdateError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const sha512 = (b: Uint8Array) => createHash('sha512').update(b).digest('base64');

export class UpdateService {
  private status: UpdateStatus;
  private installing = false;
  private checking = false;
  private installerStarted = false;
  /** End of the maintenance window an administrator opened (null = none). */
  private windowUntil: Date | null = null;
  private leaseToken: string | null = null;
  constructor(private readonly d: UpdateDeps) {
    this.status = this.disabledReason() ?? { state: 'idle' };
    const window = one<{ until_at: string; token: string }>(
      this.d.db,
      'SELECT * FROM update_window WHERE id=1',
    );
    if (window) {
      this.windowUntil = new Date(window.until_at);
      this.leaseToken = window.token;
    }
  }

  private disabledReason(): UpdateStatus | null {
    const c = this.d.config;
    if (
      c.mode === 'disabled' ||
      (c.mode === 'development' && c.packaged !== false) ||
      (c.mode === 'production' &&
        (c.packaged !== true ||
          !c.publisher?.requireTrustedRoot ||
          !c.publisher.thumbprints.length ||
          !c.feedUrl?.startsWith('https://') ||
          c.trustedReleaseKeys !== PRODUCTION_RELEASE_KEYS))
    )
      return { state: 'disabled', reason: 'Automatic updates are not enabled in this version.' };
    if (!c.feedUrl || Object.keys(c.trustedReleaseKeys).length === 0 || !c.publisher)
      return { state: 'disabled', reason: 'This build has no update trust configured.' };
    return null;
  }

  current(): UpdateStatus {
    return this.status;
  }

  get mode(): UpdateMode {
    return this.disabledReason() ? 'disabled' : this.d.config.mode;
  }

  windowEnd(): Date | null {
    return this.windowUntil;
  }

  windowOpen(): boolean {
    return !!this.windowUntil && this.windowUntil > this.d.now();
  }

  /**
   * An administrator opens a maintenance window (pharmacy closed or quiet; counters warned).
   * Inside it the main counter may restart with counters connected, and a protocol-breaking
   * release may be offered to the whole branch. Recorded in the update history.
   */
  async openMaintenanceWindow(minutes: number, by: string): Promise<Date> {
    if (this.mode === 'disabled') throw new UpdateError('disabled', 'Updates disabled.');
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240)
      throw new UpdateError('invalid', 'A maintenance window is 5 to 240 minutes.');
    const lease = await this.d.coordination.open(minutes, by);
    this.leaseToken = lease.token;
    this.windowUntil = new Date(lease.until);
    run(
      this.d.db,
      'INSERT OR REPLACE INTO update_window(id,until_at,token) VALUES(1,?,?)',
      lease.until,
      lease.token,
    );
    this.record('window_opened', null, `${minutes} min by ${by}`);
    return this.windowUntil;
  }

  async closeMaintenanceWindow(by: string) {
    if (!this.leaseToken) return;
    await this.d.coordination.recovered(this.d.installed().version);
    await this.d.coordination.close(this.leaseToken, by);
    run(this.d.db, 'DELETE FROM update_window WHERE id=1');
    this.leaseToken = null;
    this.windowUntil = null;
    this.record('window_closed', null, `by ${by}`);
  }

  private installedNow(): InstalledState {
    return { ...this.d.installed(), coordinatedWindowApproved: this.windowOpen() };
  }

  history(limit = 50) {
    return all<{
      at: string;
      event: string;
      version: string | null;
      channel: string | null;
      detail: string | null;
    }>(
      this.d.db,
      'SELECT at, event, version, channel, detail FROM update_history ORDER BY id DESC LIMIT ?',
      limit,
    );
  }

  private record(event: string, m: Partial<ReleaseManifest> | null, detail: string | null = null) {
    run(
      this.d.db,
      'INSERT INTO update_history (at, event, version, channel, release_id, detail) VALUES (?, ?, ?, ?, ?, ?)',
      this.d.now().toISOString(),
      event,
      m?.version ?? null,
      m?.channel ?? null,
      m?.releaseId ?? null,
      detail ? detail.slice(0, 500) : null,
    );
  }

  /** At start-up: an attempted install is only "installed" when the new version is running. */
  confirmAfterRestart(runningVersion: string) {
    const last = all<{ event: string; version: string | null }>(
      this.d.db,
      "SELECT event, version FROM update_history WHERE event IN ('install_started', 'installed', 'install_failed') ORDER BY id DESC LIMIT 1",
    )[0];
    if (!last || last.event !== 'install_started') return;
    if (last.version === runningVersion)
      this.record('installed', { version: runningVersion }, null);
    else
      this.record(
        'install_failed',
        { version: last.version ?? undefined },
        `Still running ${runningVersion} after the installer ran.`,
      );
  }

  async check(): Promise<UpdateStatus> {
    if (this.checking) throw new UpdateError('busy', 'A release check is in progress.');
    if (this.installing || this.installerStarted)
      throw new UpdateError('busy', 'An update installation is in progress.');
    this.checking = true;
    try {
      return await this.checkFeed();
    } finally {
      this.checking = false;
    }
  }

  private async checkFeed(): Promise<UpdateStatus> {
    const off = this.disabledReason();
    if (off) return (this.status = off);
    if (this.status.state === 'downloading')
      throw new UpdateError('busy', 'A download is in progress.');
    const s = this.installedNow();
    let res;
    try {
      res = await this.d.fetch(`${this.d.config.feedUrl}/updates/v1/manifest/${s.channel}`);
    } catch {
      this.record('checked', { channel: s.channel }, 'update server unreachable');
      return (this.status = { state: 'no_update', reason: 'The update server cannot be reached.' });
    }
    if (res.status === 404) {
      this.record('checked', { channel: s.channel }, 'no release on channel');
      return (this.status = { state: 'no_update', reason: 'No release on this channel.' });
    }
    if (!res.ok)
      return (this.status = { state: 'no_update', reason: `Update server error (${res.status}).` });
    const v = verifyReleaseManifest(
      await res.json().catch(() => null),
      this.d.config.trustedReleaseKeys,
    );
    if (!v.ok) {
      this.record('verify_failed', { channel: s.channel }, `manifest ${v.reason}`);
      return (this.status = {
        state: 'failed',
        detail: `The update information is not genuine (${v.reason}).`,
      });
    }
    try {
      acceptFreshManifest(this.d.db, v.manifest, this.d.now());
    } catch (e) {
      return this.fail(
        v.manifest,
        e instanceof Error ? e.message : 'Update freshness refused.',
        'verify_failed',
      );
    }
    const decision: OfferDecision = decideOffer(v.manifest, s);
    if (!decision.offer) {
      this.record('not_offered', v.manifest, decision.reason);
      return (this.status = { state: 'no_update', reason: decision.reason });
    }
    if (
      this.status.state === 'ready' &&
      this.status.manifest.sequence === v.manifest.sequence &&
      this.status.manifest.channel === v.manifest.channel
    )
      return this.status;
    this.record('offered', v.manifest);
    return (this.status = { state: 'available', manifest: v.manifest });
  }

  /** Download with retries; keeps the file only if size and SHA-512 match the signed manifest. */
  async download(onProgress?: (received: number, total: number) => void): Promise<UpdateStatus> {
    if (this.checking) throw new UpdateError('busy', 'A release check is in progress.');
    if (this.status.state !== 'available')
      throw new UpdateError('no_update', 'Check for an update first.');
    const m = this.status.manifest;
    try {
      acceptFreshManifest(this.d.db, m, this.d.now());
    } catch (e) {
      return this.fail(m, String(e), 'verify_failed');
    }
    const dir = join(this.d.config.updatesDir, m.version);
    mkdirSync(dir, { recursive: true });
    const free = (() => {
      try {
        const st = statfsSync(dir);
        return Number(st.bavail) * Number(st.bsize);
      } catch {
        return Number.POSITIVE_INFINITY;
      }
    })();
    if (free < m.artifact.size * 2)
      return this.fail(
        m,
        `Not enough free disk space (needs about ${Math.ceil((m.artifact.size * 2) / 1e6)} MB).`,
      );
    const sleep = this.d.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      this.status = { state: 'downloading', manifest: m, received: 0, total: m.artifact.size };
      try {
        const res = await this.d.fetch(m.artifact.url, m.artifact.size);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = await res.bytes();
        this.status = {
          state: 'downloading',
          manifest: m,
          received: bytes.length,
          total: m.artifact.size,
        };
        onProgress?.(bytes.length, m.artifact.size);
        if (bytes.length !== m.artifact.size)
          throw new Error(`size ${bytes.length} ≠ ${m.artifact.size}`);
        if (sha512(bytes) !== m.artifact.sha512) {
          // A wrong file is never retried into acceptance: it is a verification failure.
          return this.fail(
            m,
            'The downloaded installer does not match the signed release (SHA-512).',
            'verify_failed',
          );
        }
        const file = join(dir, m.artifact.file);
        writeFileSync(`${file}.partial`, bytes);
        renameSync(`${file}.partial`, file);
        const publisher = await this.d.checkPublisher(file);
        const pub = this.d.config.publisher!;
        const okRoot =
          publisher.status === 'valid' ||
          (!pub.requireTrustedRoot && publisher.status === 'untrusted_root');
        if (
          publisher.productName !== 'PharmaPro POS' ||
          publisher.productVersion !== m.version ||
          !okRoot ||
          !publisher.thumbprint ||
          !pub.thumbprints.includes(publisher.thumbprint.toUpperCase())
        ) {
          rmSync(file, { force: true });
          return this.fail(
            m,
            `Installer publisher check failed (${publisher.status}).`,
            'verify_failed',
          );
        }
        this.record('downloaded', m, `attempt ${attempt}`);
        return (this.status = { state: 'ready', manifest: m, file, publisher });
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        if (attempt < 3) await sleep(attempt * 2000);
      }
    }
    return this.fail(m, `Download failed after 3 attempts: ${lastError}`);
  }

  private fail(m: ReleaseManifest, detail: string, event = 'install_failed'): UpdateStatus {
    this.record(event === 'verify_failed' ? 'verify_failed' : 'install_failed', m, detail);
    return (this.status = { state: 'failed', detail });
  }

  /** Reasons the installer must NOT run now (empty = safe). */
  installBlockers(): string[] {
    const probe = this.d.maintenance();
    const s = { ...probe, maintenanceApproved: probe.maintenanceApproved || this.windowOpen() };
    const reasons: string[] = [];
    if (s.paymentInProgress) reasons.push('A sale is being completed.');
    if (s.printsInProgress > 0) reasons.push('A receipt is printing.');
    if (s.isMainCounter && s.connectedCounters > 0 && !s.maintenanceApproved)
      reasons.push(
        `${s.connectedCounters} counter(s) are connected to this main counter. Approve a maintenance window first; they pause while it restarts.`,
      );
    return reasons;
  }

  /** Explicit admin action only. Verify the backup before starting the NSIS installer. */
  async install(): Promise<{ started: boolean; reasons: string[] }> {
    if (this.mode === 'disabled')
      return { started: false, reasons: ['Automatic installation is disabled in this version.'] };
    if (this.checking || this.installing || this.installerStarted)
      return { started: false, reasons: ['An update installation is already in progress.'] };
    if (this.status.state !== 'ready')
      return { started: false, reasons: ['No verified update is ready.'] };
    const m = this.status.manifest;
    const file = this.status.file;
    const blockers = this.installBlockers();
    if (blockers.length) {
      this.record('install_refused', m, blockers.join(' '));
      return { started: false, reasons: blockers };
    }
    // Re-verify the file right before running it (it sat on disk since the download).
    if (!existsSync(file) || sha512(readFileSync(file)) !== m.artifact.sha512) {
      this.fail(m, 'The installer changed on disk after verification.', 'verify_failed');
      return { started: false, reasons: ['The installer changed on disk after verification.'] };
    }
    this.installing = true;
    try {
      // Even standalone updates require the durable branch barrier. No install before the
      // administrator opens a window; stale/disconnected/restarted coordinators fail closed.
      if (
        !this.leaseToken ||
        !this.windowOpen() ||
        !(await this.d.coordination.verify(this.leaseToken))
      )
        return { started: false, reasons: ['Open a live branch maintenance window first.'] };
      const installed = this.d.installed();
      // Breaking protocol transitions require supervised offline branch migration, not an
      // automatic restart that strands incompatible clients behind an unavailable engine.
      const peers =
        installed.role === 'client' ? [installed.mainProtocol] : (installed.counterProtocols ?? []);
      if (peers.some((p) => !p || p.min > m.protocol.max || m.protocol.min > p.max))
        return {
          started: false,
          reasons: ['Protocol-breaking branch upgrades require supervised recovery.'],
        };
      let b;
      try {
        b = await this.d.backup(this.leaseToken);
      } catch (e) {
        b = { ok: false, detail: e instanceof Error ? e.message : 'Backup failed.' };
      }
      if (!b.ok) {
        this.record('install_refused', m, `backup failed: ${b.detail}`);
        return { started: false, reasons: [`A verified backup could not be made: ${b.detail}`] };
      }
      // A provider may have paused or withdrawn this version during download or backup.
      if (this.mode === 'production' && (await this.checkFeed()).state !== 'ready')
        return {
          started: false,
          reasons: ['The provider could not confirm this release. Check for updates again.'],
        };
      // Backup is asynchronous: a payment, print, or LAN connection may have started while
      // it ran, and a maintenance window may have expired. Check again before restarting.
      const afterBackup = this.installBlockers();
      if (afterBackup.length) {
        this.record('install_refused', m, afterBackup.join(' '));
        return { started: false, reasons: afterBackup };
      }
      if (!existsSync(file) || sha512(readFileSync(file)) !== m.artifact.sha512) {
        this.fail(m, 'The installer changed on disk after verification.', 'verify_failed');
        return { started: false, reasons: ['The installer changed on disk after verification.'] };
      }
      try {
        acceptFreshManifest(this.d.db, m, this.d.now());
        const offer = decideOffer(m, this.installedNow());
        if (!offer.offer) throw new Error(offer.reason);
        const pub = await this.d.checkPublisher(file);
        const trust = this.d.config.publisher!;
        if (
          pub.productName !== 'PharmaPro POS' ||
          pub.productVersion !== m.version ||
          !pub.thumbprint ||
          !trust.thumbprints.includes(pub.thumbprint.toUpperCase()) ||
          !(
            pub.status === 'valid' ||
            (!trust.requireTrustedRoot && pub.status === 'untrusted_root')
          )
        )
          throw new Error('Installer publisher no longer verifies.');
        if (this.installBlockers().length)
          throw new Error('Maintenance state changed during publisher verification.');
        const bytes = readFileSync(file);
        if (bytes.length !== m.artifact.size || sha512(bytes) !== m.artifact.sha512)
          throw new Error('Installer changed before launch.');
      } catch (e) {
        this.fail(m, String(e), 'verify_failed');
        return { started: false, reasons: [String(e)] };
      }
      if (!this.leaseToken || !(await this.d.coordination.verify(this.leaseToken)))
        return { started: false, reasons: ['Branch maintenance lease is no longer live.'] };
      await this.d.coordination.start(this.leaseToken, m.version);
      // A coordinated start may yield to another process; bytes and expiry must still match.
      try {
        acceptFreshManifest(this.d.db, m, this.d.now());
        if (
          !this.windowOpen() ||
          this.installBlockers().length ||
          sha512(readFileSync(file)) !== m.artifact.sha512
        )
          throw new Error('Update state changed before launch.');
      } catch (e) {
        await this.d.coordination.cancel();
        return { started: false, reasons: [String(e)] };
      }
      this.record('install_started', m, b.detail);
      try {
        await this.d.launchInstaller(file);
      } catch (e) {
        await this.d.coordination.cancel();
        this.record('install_failed', m, String(e));
        return { started: false, reasons: ['Installer could not be started.'] };
      }
      this.installerStarted = true;
      return { started: true, reasons: [] };
    } finally {
      this.installing = false;
    }
  }

  /**
   * Offline package (USB): a signed manifest file + the installer. Same rules as online except
   * channel and rollout (the vendor handed this package to this pharmacy on purpose).
   */
  async verifyOfflinePackage(
    manifestJson: unknown,
    installerFile: string,
  ): Promise<{ ok: boolean; detail: string; manifest?: ReleaseManifest }> {
    if (this.mode === 'disabled') return { ok: false, detail: 'Updates disabled.' };
    const v = verifyReleaseManifest(manifestJson, this.d.config.trustedReleaseKeys);
    if (!v.ok) {
      this.record('offline_rejected', null, `manifest ${v.reason}`);
      return { ok: false, detail: `The update package is not genuine (${v.reason}).` };
    }
    const m = v.manifest;
    const s = this.installedNow();
    try {
      acceptFreshManifest(this.d.db, m, this.d.now());
    } catch (e) {
      return { ok: false, detail: String(e), manifest: m };
    }
    const decision = decideOffer(m, s);
    if (!decision.offer) {
      this.record('offline_rejected', m, decision.reason);
      return {
        ok: false,
        detail: `This package cannot be installed here (${decision.reason}).`,
        manifest: m,
      };
    }
    const bytes = existsSync(installerFile) ? readFileSync(installerFile) : null;
    if (!bytes || bytes.length !== m.artifact.size || sha512(bytes) !== m.artifact.sha512) {
      this.record('offline_rejected', m, 'installer does not match the signed manifest');
      return {
        ok: false,
        detail: 'The installer file does not match the signed release.',
        manifest: m,
      };
    }
    const publisher = await this.d.checkPublisher(installerFile);
    const pub = this.d.config.publisher;
    const okRoot =
      publisher.status === 'valid' ||
      (!!pub && !pub.requireTrustedRoot && publisher.status === 'untrusted_root');
    if (
      publisher.productName !== 'PharmaPro POS' ||
      publisher.productVersion !== m.version ||
      !pub ||
      !okRoot ||
      !publisher.thumbprint ||
      !pub.thumbprints.includes(publisher.thumbprint.toUpperCase())
    ) {
      this.record('offline_rejected', m, `publisher ${publisher.status}`);
      return {
        ok: false,
        detail: `Installer publisher check failed (${publisher.status}).`,
        manifest: m,
      };
    }
    this.record('offline_verified', m);
    return { ok: true, detail: `Verified Behtreen POS ${m.version}.`, manifest: m };
  }
}

/** Builds are compiled with this channel trust. Production: none yet (updates disabled). */
export const PRODUCTION_RELEASE_KEYS: TrustedKeys = {};
export type { ReleaseChannel };
