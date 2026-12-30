import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createActivationRequest,
  deviceSign,
  deviceVerify,
  encodeRequestText,
  evaluateLicense,
  generateDeviceKeyPair,
  normalizeLicenseKey,
  publicKeyOf,
  trustedNow,
  verifyLicense,
} from '@pharmapro/licensing';
import type {
  EntitlementPayload,
  LicenseEvaluation,
  SignedLicense,
  TrustedKeys,
} from '@pharmapro/licensing';
import { SignInBanner } from '@pharmapro/contracts';
import type { LicenseStatus } from '@pharmapro/contracts';
import { AppError } from '../../errors';
import type { SecretStore } from '../cloud/secret-store';
import { SHIFT_CONTINUITY_MS, SUPPORT_CONTACT } from './policy';

/**
 * Desktop side of commercial licensing (M5).
 *
 * Everything lives in <userData>/license/, NOT in the pharmacy database:
 *  - device.json  this installation's Ed25519 key pair; the private key protected by Windows
 *                 (DPAPI via safeStorage), so a copy of the app data on another computer or
 *                 Windows user cannot use it;
 *  - license.json the latest signed entitlement (verified on every read; bound to the device);
 *  - state.json   clock high-water mark, licence sequences seen, last refresh; signed with the
 *                 device key, so editing it is detected (and ignored).
 * Deleting or restoring the pharmacy database never touches these files, and pharmacy backups
 * never contain them, so a restore can neither create nor move a licence.
 *
 * Licensing never modifies or deletes business data and never blocks backups, exports,
 * recovery, sign-in, returns, reports or cloud sync. In 'enforce' mode only first-time setup,
 * new sales and new purchases need commercial use (and an open shift may finish).
 */
export interface LicenseServiceOptions {
  dir: string;
  secrets: SecretStore;
  trustedKeys: TrustedKeys;
  mode: 'enforce' | 'advisory';
  serverUrl: string;
  allowInsecureHttp?: boolean;
  appVersion: string;
  now?: () => Date;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** The business records' clock guard (latest time the pharmacy database has recorded). */
  dbHighWater?: () => Date | null;
  /** Support contact for this build (defaults to the build-time SUPPORT_CONTACT). */
  support?: { phone: string; email: string; hours: string };
  chooseFile?: () => Promise<string | null>;
  saveFile?: (suggestedName: string, contents: string) => Promise<string | null>;
}

interface DeviceFile {
  version: 1;
  deviceId: string;
  publicKey: string;
  protectedPrivateKey: string;
  protection: SecretStore['kind'];
  createdAt: string;
}
interface StateBody {
  highWater: string | null;
  sequences: Record<string, number>;
  blockedSince: string | null;
  lastRefreshAt: string | null;
  lastRefreshError: string | null;
}

const EMPTY_STATE: StateBody = {
  highWater: null,
  sequences: {},
  blockedSince: null,
  lastRefreshAt: null,
  lastRefreshError: null,
};

function writeAtomic(path: string, data: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

export class LicenseService {
  private device: { deviceId: string; publicKey: string; privateKeyPem: string } | null = null;
  private deviceKeyReplaced = false;
  private sessionStartedAt: Date | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;

  constructor(private readonly o: LicenseServiceOptions) {
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  }

  // Public, anonymous request. No branch identifiers, session or user input.
  private bannerRequest?: Promise<SignInBanner | null>;
  private bannerAfter = 0;
  signInBanner(): Promise<SignInBanner | null> {
    if (this.bannerRequest && Date.now() < this.bannerAfter) return this.bannerRequest;
    this.bannerAfter = Date.now() + 60000;
    this.bannerRequest = this.readBanner();
    return this.bannerRequest;
  }
  private async readBanner(): Promise<SignInBanner | null> {
    if (!this.o.serverUrl) return null;
    try {
      const base = new URL(this.o.serverUrl);
      const local =
        this.o.allowInsecureHttp &&
        base.protocol === 'http:' &&
        ['127.0.0.1', 'localhost'].includes(base.hostname);
      if ((base.protocol !== 'https:' && !local) || base.username || base.password) return null;
      const f = this.o.fetch ?? fetch;
      const result = await f(new URL('/vendor/v1/banner', base).href, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!result.ok || !result.body) return null;
      const reader = result.body.getReader();
      const pieces: Uint8Array[] = [];
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((bytes += value.length) > 280000) {
          await reader.cancel();
          return null;
        }
        pieces.push(value);
      }
      const parsed = SignInBanner.safeParse(JSON.parse(Buffer.concat(pieces).toString('utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private now() {
    return this.o.now ? this.o.now() : new Date();
  }
  private path(name: string) {
    return join(this.o.dir, name);
  }

  // --- device identity -------------------------------------------------------------------------

  /**
   * Loads this installation's key pair, creating it on first use. If the stored private key
   * cannot be decrypted (app data copied from another computer or Windows user), it is set
   * aside and a NEW identity is created: the copied licence then belongs to another device and
   * this computer must be activated itself.
   */
  private ensureDevice() {
    if (this.device) return this.device;
    const file = this.path('device.json');
    if (existsSync(file)) {
      try {
        const d = JSON.parse(readFileSync(file, 'utf8')) as DeviceFile;
        const pem = this.o.secrets.reveal(d.protectedPrivateKey);
        if (publicKeyOf(pem) !== d.publicKey) throw new Error('key pair mismatch');
        this.device = { deviceId: d.deviceId, publicKey: d.publicKey, privateKeyPem: pem };
        return this.device;
      } catch {
        renameSync(file, this.path(`device-unreadable-${Date.now()}.json`));
        this.deviceKeyReplaced = true;
      }
    }
    if (this.o.secrets.kind === 'unavailable')
      throw new AppError(
        'UNAVAILABLE',
        'This computer cannot protect the licence key (Windows data protection is unavailable). Contact Behtreen POS support.',
      );
    const pair = generateDeviceKeyPair();
    const record: DeviceFile = {
      version: 1,
      deviceId: pair.deviceId,
      publicKey: pair.publicKey,
      protectedPrivateKey: this.o.secrets.protect(pair.privateKeyPem),
      protection: this.o.secrets.kind,
      createdAt: this.now().toISOString(),
    };
    writeAtomic(file, JSON.stringify(record, null, 2));
    this.device = {
      deviceId: pair.deviceId,
      publicKey: pair.publicKey,
      privateKeyPem: pair.privateKeyPem,
    };
    return this.device;
  }

  // --- local state (signed by the device key) -------------------------------------------------

  private readState(): { body: StateBody; valid: boolean } {
    const file = this.path('state.json');
    if (!existsSync(file)) return { body: { ...EMPTY_STATE }, valid: true };
    try {
      const { body, signature } = JSON.parse(readFileSync(file, 'utf8')) as {
        body: string;
        signature: string;
      };
      const d = this.ensureDevice();
      if (!deviceVerify(d.publicKey, 'license-state', body, signature))
        return { body: { ...EMPTY_STATE }, valid: false };
      return { body: { ...EMPTY_STATE, ...(JSON.parse(body) as StateBody) }, valid: true };
    } catch {
      return { body: { ...EMPTY_STATE }, valid: false };
    }
  }
  private writeState(body: StateBody) {
    const d = this.ensureDevice();
    const json = JSON.stringify(body);
    writeAtomic(
      this.path('state.json'),
      JSON.stringify({ body: json, signature: deviceSign(d.privateKeyPem, 'license-state', json) }),
    );
  }

  private readLicense(): { payload: EntitlementPayload | null; damaged: boolean } {
    const file = this.path('license.json');
    if (!existsSync(file)) return { payload: null, damaged: false };
    try {
      const r = verifyLicense(JSON.parse(readFileSync(file, 'utf8')), this.o.trustedKeys);
      return r.ok ? { payload: r.payload, damaged: false } : { payload: null, damaged: true };
    } catch {
      return { payload: null, damaged: true };
    }
  }

  // --- evaluation --------------------------------------------------------------------------

  private evaluate(): {
    evaluation: LicenseEvaluation;
    payload: EntitlementPayload | null;
    rollback: boolean;
    state: StateBody;
    stateValid: boolean;
    trustedAt: Date;
  } {
    const d = this.ensureDevice();
    const { payload, damaged } = this.readLicense();
    const { body: state, valid: stateValid } = this.readState();
    // The latest time ever seen: this PC's clock, our own high-water mark (only if untampered),
    // the server's signed issue time and the pharmacy database's clock guard.
    const candidates = [
      state.highWater,
      payload?.issuedAt ?? null,
      this.o.dbHighWater?.()?.toISOString() ?? null,
    ]
      .filter((x): x is string => !!x)
      .map((x) => Date.parse(x));
    const high = candidates.length ? new Date(Math.max(...candidates)) : null;
    const t = trustedNow(this.now(), high);
    // A licence whose sequence is lower than one already seen for that licence is an old file.
    const stale = payload && (state.sequences[payload.licenseId] ?? 0) > payload.sequence;
    const evaluation = evaluateLicense(stale ? null : payload, {
      deviceId: d.deviceId,
      now: t.now,
      damaged: damaged || !!stale,
    });
    const blocked = !evaluation.commercialUse;
    const next: StateBody = {
      ...state,
      highWater: t.now.toISOString(),
      sequences:
        payload && !stale
          ? {
              ...state.sequences,
              [payload.licenseId]: Math.max(
                state.sequences[payload.licenseId] ?? 0,
                payload.sequence,
              ),
            }
          : state.sequences,
      blockedSince: blocked ? (state.blockedSince ?? t.now.toISOString()) : null,
    };
    if (JSON.stringify(next) !== JSON.stringify(state) || !stateValid) this.writeState(next);
    return {
      evaluation,
      payload: stale ? null : payload,
      rollback: t.rollbackDetected,
      state: next,
      stateValid,
      trustedAt: t.now,
    };
  }

  /** This computer's stable device id (also used for staged-rollout buckets). */
  deviceId(): string {
    return this.ensureDevice().deviceId;
  }

  status(): LicenseStatus {
    const { evaluation, payload, rollback, state, trustedAt } = this.evaluate();
    const restricted = !!payload?.installationRestriction;
    return {
      mode: restricted ? 'enforce' : this.o.mode,
      state: restricted ? 'suspended' : evaluation.state,
      reason: restricted ? 'installation_restricted' : evaluation.reason,
      commercialUse: !restricted && evaluation.commercialUse,
      shiftContinuity:
        !restricted &&
        !evaluation.commercialUse &&
        this.shiftMayContinue(state, trustedAt, rollback),
      customerName: payload?.customerName ?? null,
      licenseId: payload?.licenseId ?? null,
      type: payload?.type ?? null,
      maxDevices: payload?.maxDevices ?? null,
      expiresAt: evaluation.expiresAt,
      graceEndsAt: evaluation.graceEndsAt,
      emergencyEndsAt: evaluation.emergencyEndsAt,
      daysLeft: evaluation.daysLeft,
      deviceId: this.ensureDevice().deviceId,
      keyProtection: this.o.secrets.kind,
      deviceKeyReplaced: this.deviceKeyReplaced,
      clockRollbackDetected: rollback,
      lastRefreshAt: state.lastRefreshAt,
      lastRefreshError: state.lastRefreshError,
      onlineActivationAvailable: !!this.o.serverUrl,
      trustedKeysConfigured: Object.keys(this.o.trustedKeys).length > 0,
      support: (() => {
        const c = this.o.support ?? SUPPORT_CONTACT;
        return { ...c, configured: !!(c.phone.trim() && c.email.trim() && c.hours.trim()) };
      })(),
    };
  }

  /**
   * The shift that was already open when the licence stopped allowing new work may finish.
   * Measured in TRUSTED time, and never while the clock has been turned back: otherwise a clock
   * held behind the high-water mark would freeze the 12 hours and keep the "open shift" forever.
   */
  private shiftMayContinue(state: StateBody, trustedAt: Date, rollback: boolean) {
    if (rollback || !this.sessionStartedAt || !state.blockedSince) return false;
    const blockedAt = Date.parse(state.blockedSince);
    return (
      this.sessionStartedAt.getTime() < blockedAt &&
      trustedAt.getTime() - blockedAt < SHIFT_CONTINUITY_MS
    );
  }

  /**
   * Records when the signed-in session began, in trusted time: signing in with the clock turned
   * back cannot pretend the shift started before the licence stopped allowing new work.
   * Signing in itself is never blocked (a licensing failure here is ignored).
   */
  sessionStarted(at: Date | null) {
    if (!at) {
      this.sessionStartedAt = null;
      return;
    }
    try {
      this.sessionStartedAt = new Date(Math.max(at.getTime(), this.evaluate().trustedAt.getTime()));
    } catch {
      this.sessionStartedAt = at;
    }
  }

  /**
   * The gate for first-time setup, new sales and new purchases. General commercial policy is
   * advisory unless enabled; explicit signed installation restrictions are always respected.
   * Never consulted for existing records, returns, reports or recovery.
   */
  assertCommercialUse(what: string) {
    // An explicit signed, device-bound remote restriction applies even while general
    // commercial licensing is advisory. Existing records, returns and backups remain open.
    if (this.readLicense().payload?.installationRestriction) {
      const restriction = this.evaluate().payload?.installationRestriction;
      if (restriction)
        throw new AppError(
          'LICENSE_REQUIRED',
          `${restriction.reason} ${what} is paused. Records, backups, reports and returns remain available.`,
        );
    }
    if (this.o.mode !== 'enforce') return;
    const s = this.status();
    if (s.commercialUse || s.shiftContinuity) return;
    const why: Record<string, string> = {
      activation_required: 'Behtreen POS is not activated on this computer',
      expired: 'The Behtreen POS licence has expired',
      suspended: 'The Behtreen POS licence is suspended',
      revoked: 'The Behtreen POS licence has been cancelled',
    };
    throw new AppError(
      'LICENSE_REQUIRED',
      `${why[s.state] ?? 'The Behtreen POS licence does not allow this'}, so ${what} is not possible. Your records, backups, reports and returns are not affected. An administrator can activate or renew the licence in Settings › Licence.`,
    );
  }

  // --- activation ----------------------------------------------------------------------------

  /** Accepts a signed licence file for THIS computer (never an older one than already seen). */
  accept(input: unknown): LicenseStatus {
    const d = this.ensureDevice();
    const r = verifyLicense(input, this.o.trustedKeys);
    if (!r.ok)
      throw new AppError(
        'VALIDATION',
        r.reason === 'untrusted_key'
          ? 'This licence file was not issued for this version of Behtreen POS. Contact Behtreen POS support.'
          : 'This is not a valid Behtreen POS licence file (it may be damaged or edited).',
      );
    if (r.payload.deviceId !== d.deviceId || r.payload.devicePublicKey !== d.publicKey)
      throw new AppError(
        'VALIDATION',
        'This licence file belongs to another computer. Create an activation request on THIS computer and send it to Behtreen POS support.',
      );
    const state = this.readState().body;
    if ((state.sequences[r.payload.licenseId] ?? 0) > r.payload.sequence)
      throw new AppError(
        'CONFLICT',
        'This licence file is older than the one already on this computer, so it was not used.',
      );
    writeAtomic(this.path('license.json'), JSON.stringify(r.license as SignedLicense, null, 2));
    // A NEWER signed licence carries the server's own time. It corrects a high-water mark that a
    // wrongly future-dated PC clock pushed ahead (an older file can never do this: refused above).
    if ((state.sequences[r.payload.licenseId] ?? 0) < r.payload.sequence) {
      const fresh = this.readState().body;
      this.writeState({
        // Preserve blockedSince so repeated refreshes cannot restart the 12-hour allowance.
        ...fresh,
        highWater: r.payload.issuedAt,
        sequences: { ...fresh.sequences, [r.payload.licenseId]: r.payload.sequence },
      });
    }
    return this.status();
  }

  createRequestText(licenseKey: string, label: string) {
    const key = licenseKey ? normalizeLicenseKey(licenseKey) : null;
    if (licenseKey && !key)
      throw new AppError('VALIDATION', 'Check the licence key.', {
        licenseKey: 'This is not a valid licence key (check for typing mistakes).',
      });
    return encodeRequestText(
      createActivationRequest(this.ensureDevice(), {
        licenseKey: key,
        appVersion: this.o.appVersion,
        label,
        now: this.now(),
      }),
    );
  }

  async createRequest(licenseKey: string, label: string, save: boolean) {
    const text = this.createRequestText(licenseKey, label);
    const savedTo =
      save && this.o.saveFile
        ? await this.o.saveFile(
            `PharmaPro-activation-request-${this.ensureDevice().deviceId.slice(4, 12)}.txt`,
            `${text}\n`,
          )
        : null;
    return { text, savedTo };
  }

  async importFromDialogOrText(content: string): Promise<LicenseStatus> {
    let text = content;
    if (!text) {
      const path = this.o.chooseFile ? await this.o.chooseFile() : null;
      if (!path) return this.status();
      text = readFileSync(path, 'utf8');
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AppError('VALIDATION', 'This is not a valid Behtreen POS licence file.');
    }
    return this.accept(json);
  }

  private async post(
    path: string,
    body: unknown,
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const base = this.o.serverUrl.replace(/\/+$/, '');
    if (!base)
      throw new AppError(
        'UNAVAILABLE',
        'Online activation is not available in this version. Use “Activate with a file” instead.',
      );
    const url = new URL(`${base}${path}`);
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (url.protocol !== 'https:' && !(this.o.allowInsecureHttp && local))
      throw new AppError('UNAVAILABLE', 'The licensing server address must use https.');
    const f = this.o.fetch ?? fetch;
    let res: Response;
    try {
      res = await f(url.toString(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new AppError(
        'UNAVAILABLE',
        'The licensing server cannot be reached. Check the internet connection, or use “Activate with a file”. Your current licence keeps working.',
      );
    }
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      // keep empty
    }
    return { status: res.status, json };
  }

  /** Server messages are the vendor's plain-language texts; anything else is replaced. */
  private serverError(r: { status: number; json: Record<string, unknown> }): never {
    const msg =
      typeof r.json['message'] === 'string' && (r.json['message'] as string).length < 300
        ? (r.json['message'] as string)
        : null;
    if (r.status >= 500 || r.status === 429)
      throw new AppError(
        r.status === 429 ? 'RATE_LIMITED' : 'UNAVAILABLE',
        msg ?? 'The licensing server is temporarily unavailable. Try again later.',
      );
    throw new AppError(
      'CONFLICT',
      msg ?? 'The licence could not be activated. Contact Behtreen POS support.',
    );
  }

  async activateOnline(licenseKey: string, label: string): Promise<LicenseStatus> {
    const req = createActivationRequest(this.ensureDevice(), {
      licenseKey:
        normalizeLicenseKey(licenseKey) ??
        (() => {
          throw new AppError('VALIDATION', 'Check the licence key.', {
            licenseKey: 'This is not a valid licence key (check for typing mistakes).',
          });
        })(),
      appVersion: this.o.appVersion,
      label,
      now: this.now(),
    });
    const r = await this.post('/license/v1/activate', { request: req });
    if (r.status !== 200) this.serverError(r);
    return this.accept(r.json['license']);
  }

  async requestTransfer(licenseKey: string, reason: string, label: string) {
    const key = normalizeLicenseKey(licenseKey);
    if (!key)
      throw new AppError('VALIDATION', 'Check the licence key.', {
        licenseKey: 'This is not a valid licence key.',
      });
    const req = createActivationRequest(this.ensureDevice(), {
      licenseKey: key,
      appVersion: this.o.appVersion,
      label,
      now: this.now(),
    });
    const r = await this.post('/license/v1/transfer-request', { request: req, reason });
    if (r.status !== 200) this.serverError(r);
    return { transferId: String(r.json['id']), status: String(r.json['status']) };
  }

  /** Online status refresh (renewal, suspension, revocation, transfer). Never throws in the background. */
  async refresh(): Promise<LicenseStatus> {
    const { payload } = this.readLicense();
    if (!payload)
      throw new AppError('BLOCKED', 'This computer has no licence to refresh. Activate it first.');
    const d = this.ensureDevice();
    const at = this.now().toISOString();
    const state = this.readState().body;
    try {
      const r = await this.post('/license/v1/refresh', {
        licenseId: payload.licenseId,
        deviceId: d.deviceId,
        at,
        appVersion: this.o.appVersion,
        signature: deviceSign(
          d.privateKeyPem,
          'refresh',
          `${payload.licenseId}:${d.deviceId}:${at}:${this.o.appVersion}`,
        ),
      });
      if (r.status !== 200) this.serverError(r);
      this.accept(r.json['license']);
      this.writeState({
        ...this.readState().body,
        lastRefreshAt: this.now().toISOString(),
        lastRefreshError: null,
      });
    } catch (e) {
      this.writeState({
        ...state,
        ...this.readState().body,
        lastRefreshError: e instanceof AppError ? e.message : 'Refresh failed.',
      });
      throw e;
    }
    return this.status();
  }

  start(intervalMs: number) {
    if (!this.o.serverUrl || this.refreshTimer) return;
    const run = () => void this.refresh().catch(() => undefined);
    setTimeout(run, 60_000).unref();
    this.refreshTimer = setInterval(run, intervalMs);
    this.refreshTimer.unref();
  }
  stop() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }
}
