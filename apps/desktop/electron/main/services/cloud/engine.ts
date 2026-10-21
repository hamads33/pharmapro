import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import type {
  ReconcileResponse,
  SyncBatchAccepted,
  SyncErrorBody,
  SyncEvent,
  SyncStatus,
} from '@pharmapro/contracts';
import {
  EnrollResponse,
  ReconcileResponse as ReconcileResponseSchema,
  RotateResponse,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SYNC_SPEC_VERSION,
  SyncBatchAccepted as SyncBatchAcceptedSchema,
  SyncErrorBody as SyncErrorBodySchema,
  DeviceStateResponse,
} from '@pharmapro/contracts';
import { all, one, run, transaction } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';
import { AppError } from '../../errors';
import { writeAudit } from '../audit';
import type { ActionContext } from '../context';
import type { SecretStore } from './secret-store';
import { localSummary } from './summary';

interface StateRow {
  installation_id: string;
  snapshot_through_seq: number;
  acked_seq: number;
  api_url: string | null;
  device_id: string | null;
  credential: string | null;
  pending_credential: string | null;
  enrolled_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_code: string | null;
  consecutive_failures: number;
  last_reconciliation: string | null;
}

interface JournalRow {
  seq: number;
  event_id: string;
  table_name: string;
  op: SyncEvent['op'];
  row_key: string;
  data: string | null;
  origin: SyncEvent['origin'];
  created_at: string;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface SyncEngineOptions {
  secrets: SecretStore;
  fetch?: Fetch;
  now?: () => Date;
  appVersion: string;
  /** http:// to a loopback address is allowed only in development/tests. */
  allowInsecureHttp?: boolean;
  log?: (message: string, error?: unknown) => void;
  /** Pause between automatic checks while everything is sent. */
  idleIntervalMs?: number;
  /** Stop after this many batches per run so a backlog never monopolises the main process. */
  maxBatchesPerRun?: number;
}

type Phase = SyncStatus['phase'];

class RemoteError extends Error {
  constructor(
    readonly status: number,
    readonly body: SyncErrorBody | null,
    message: string,
  ) {
    super(message);
  }
}

/** Codes that need a person: no automatic retry until the situation changes. */
const STOP_CODES = new Set(['revoked', 'unauthorized', 'installation_mismatch', 'cloud_behind']);
const SLOW_CODES = new Set([
  'rejected_event',
  'event_conflict',
  'unsupported_version',
  'event_too_large',
]);

/**
 * Uploads the local sync journal to the cloud, in order, in the background. Checkout never waits
 * for it: every network call is asynchronous, each SQLite step is a few small statements, and a
 * failure only changes the status shown in the Sync Center.
 *
 * Delivery guarantee: an event is marked acknowledged ONLY after the cloud answered that it is
 * durably stored (its transaction committed). A crash or lost answer just means the same events
 * are sent again; the cloud recognises them and stores nothing twice.
 */
export class SyncEngine {
  private readonly fetch: Fetch;
  private readonly now: () => Date;
  private readonly log: (message: string, error?: unknown) => void;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private phase: Phase = 'idle';
  private nextAttemptAt: Date | null = null;

  constructor(
    private readonly db: LocalDatabase,
    private readonly options: SyncEngineOptions,
  ) {
    this.fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((m, e) => console.warn(`[sync] ${m}`, e ?? ''));
  }

  private state(): StateRow {
    return one<StateRow>(this.db, 'SELECT * FROM sync_state WHERE id = 1')!;
  }

  private latestSeq(): number {
    return (
      one<{ seq: number }>(this.db, "SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal'")
        ?.seq ?? 0
    );
  }

  private localSchemaVersion(): number {
    return one<{ v: number }>(this.db, 'SELECT max(version) AS v FROM schema_migrations')?.v ?? 0;
  }

  // -------------------------------------------------------------------------------------------
  // Status
  // -------------------------------------------------------------------------------------------

  status(): SyncStatus {
    const s = this.state();
    const latest = this.latestSeq();
    const pending = Math.max(0, latest - s.acked_seq);
    const enrolled = !!(s.api_url && s.device_id && s.credential);
    const code = s.last_error_code;
    const phase: Phase = !enrolled
      ? 'not_configured'
      : this.phase === 'syncing'
        ? 'syncing'
        : code === 'revoked'
          ? 'revoked'
          : code === 'offline'
            ? 'offline'
            : code
              ? 'error'
              : 'idle';
    const snapshotDone = Math.min(s.acked_seq, s.snapshot_through_seq);
    const rec = s.last_reconciliation
      ? (JSON.parse(s.last_reconciliation) as ReconcileResponse)
      : null;
    const detail = !enrolled
      ? `Cloud sync is not set up. ${pending.toLocaleString('en-US')} change${pending === 1 ? '' : 's'} on this computer will be sent after an administrator pairs it with the cloud.`
      : phase === 'revoked'
        ? 'This computer was disconnected from the cloud. Sales continue; changes are kept here until it is paired again.'
        : phase === 'offline'
          ? `The cloud cannot be reached. Sales continue normally; ${pending.toLocaleString('en-US')} change${pending === 1 ? ' is' : 's are'} kept safely here and will be sent automatically.`
          : phase === 'error'
            ? (s.last_error ?? 'Sync stopped because of an error.')
            : pending === 0
              ? 'Everything recorded on this computer has been stored in the cloud.'
              : `Sending ${pending.toLocaleString('en-US')} change${pending === 1 ? '' : 's'} in the background.`;
    return {
      state: !enrolled
        ? 'not_configured'
        : phase === 'idle' || phase === 'syncing'
          ? 'ready'
          : 'error',
      phase,
      pendingEvents: pending,
      lastSuccessAt: s.last_success_at,
      lastAttemptAt: s.last_attempt_at,
      nextAttemptAt: enrolled && pending > 0 ? (this.nextAttemptAt?.toISOString() ?? null) : null,
      lastError: s.last_error,
      lastErrorCode: code,
      detail,
      ackedSeq: s.acked_seq,
      latestSeq: latest,
      initialSync: {
        total: s.snapshot_through_seq,
        done: snapshotDone,
        complete: s.acked_seq >= s.snapshot_through_seq,
      },
      connection: enrolled
        ? { apiUrl: s.api_url!, deviceId: s.device_id!, enrolledAt: s.enrolled_at }
        : null,
      credentialProtection: this.options.secrets.kind,
      lastReconciliation: rec
        ? {
            matched: rec.matched,
            throughSeq: rec.throughSeq,
            checkedAt: rec.checkedAt,
            differences: rec.differences.map(
              (d) => `${d.metric}: this computer ${String(d.local)}, cloud ${String(d.cloud)}`,
            ),
            cloudProblems: rec.cloudProblems,
          }
        : null,
    };
  }

  // -------------------------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------------------------

  private checkUrl(raw: string): string {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new AppError('VALIDATION', 'Enter a full address, e.g. https://cloud.example.com', {
        apiUrl: 'Not a valid address',
      });
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && loopback && this.options.allowInsecureHttp)
    )
      throw new AppError('VALIDATION', 'The cloud address must start with https://', {
        apiUrl: 'Use https:// (encrypted connection)',
      });
    if (url.username || url.password || url.search || url.hash)
      throw new AppError(
        'VALIDATION',
        'The cloud address must not contain a user name, query or fragment.',
        {
          apiUrl: 'Remove everything after the host name and path',
        },
      );
    return url.toString().replace(/\/+$/, '');
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    token: string | null,
    parse: { parse(v: unknown): T },
  ): Promise<T> {
    const s = this.state();
    const base = s.api_url;
    if (!base) throw new RemoteError(0, null, 'Not paired');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_LIMITS.requestTimeoutMs);
    let res: Response;
    try {
      res = await this.fetch(`${base}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error) {
      throw new RemoteError(
        0,
        null,
        error instanceof Error && error.name === 'AbortError'
          ? 'The cloud did not answer in time.'
          : 'The cloud cannot be reached.',
      );
    } finally {
      clearTimeout(timer);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      const parsed = SyncErrorBodySchema.safeParse(json);
      throw new RemoteError(
        res.status,
        parsed.success ? parsed.data : null,
        parsed.success ? parsed.data.message : `The cloud answered ${res.status}.`,
      );
    }
    return parse.parse(json);
  }

  private token(): string {
    const s = this.state();
    if (!s.credential) throw new RemoteError(0, null, 'Not paired');
    return this.options.secrets.reveal(s.credential);
  }

  // -------------------------------------------------------------------------------------------
  // Pairing, rotation, disconnect (administrator actions)
  // -------------------------------------------------------------------------------------------

  async enroll(
    ctx: ActionContext,
    input: { apiUrl: string; pairingCode: string; deviceName: string },
  ): Promise<SyncStatus> {
    if (this.options.secrets.kind === 'unavailable')
      throw new AppError(
        'BLOCKED',
        'Windows cannot protect the sync credential on this computer, so pairing is not allowed. See Sync Center help.',
      );
    const apiUrl = this.checkUrl(input.apiUrl);
    const s = this.state();
    if (s.credential)
      throw new AppError('CONFLICT', 'This computer is already paired. Disconnect it first.');
    run(
      this.db,
      'UPDATE sync_state SET api_url = ?, updated_at = ? WHERE id = 1',
      apiUrl,
      this.now().toISOString(),
    );
    let result;
    try {
      result = await this.request(
        'POST',
        '/sync/v1/enroll',
        {
          pairingCode: input.pairingCode,
          installationId: s.installation_id,
          deviceName: input.deviceName || hostname(),
          appVersion: this.options.appVersion,
        },
        null,
        EnrollResponse,
      );
    } catch (error) {
      run(this.db, 'UPDATE sync_state SET api_url = NULL WHERE id = 1 AND credential IS NULL');
      if (error instanceof RemoteError)
        throw new AppError(
          error.status === 0 ? 'UNAVAILABLE' : 'VALIDATION',
          error.message,
          error.body?.error === 'pairing_failed' ? { pairingCode: error.message } : undefined,
        );
      throw error;
    }
    const at = this.now().toISOString();
    transaction(this.db, () => {
      // The cloud may already hold part of this installation's history (re-pairing after a
      // revocation): it tells us where to continue. It can never be ahead of this computer.
      const continueFrom = result.expectedSeq - 1;
      if (continueFrom > this.latestSeq())
        throw new AppError(
          'CONFLICT',
          'The cloud holds more changes than this computer has. This database may have been restored from an old copy. Contact support; nothing was changed.',
        );
      run(
        this.db,
        `UPDATE sync_state SET device_id = ?, credential = ?, pending_credential = NULL, enrolled_at = ?, enrolled_by = ?,
           last_error = NULL, last_error_code = NULL, consecutive_failures = 0, updated_at = ?,
           acked_seq = max(acked_seq, ?) WHERE id = 1`,
        result.deviceId,
        this.options.secrets.protect(result.token),
        at,
        ctx.actor.id,
        at,
        continueFrom,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'sync.paired',
        entityType: 'sync',
        entityId: result.deviceId,
        summary: `Paired this computer with the cloud at ${new URL(apiUrl).host}`,
        details: { apiUrl, deviceId: result.deviceId },
        at: ctx.now,
      });
    });
    this.phase = 'idle';
    this.schedule(0);
    return this.status();
  }

  /** New credential; the old one keeps working until the cloud has seen the new one. */
  async rotate(ctx: ActionContext): Promise<SyncStatus> {
    const old = this.token();
    const { token } = await this.request('POST', '/sync/v1/rotate', {}, old, RotateResponse).catch(
      (e: unknown) => {
        throw new AppError('UNAVAILABLE', e instanceof Error ? e.message : 'Rotation failed.');
      },
    );
    run(
      this.db,
      'UPDATE sync_state SET pending_credential = ? WHERE id = 1',
      this.options.secrets.protect(token),
    );
    await this.promotePending();
    writeAudit(this.db, {
      userId: ctx.actor.id,
      action: 'sync.credential_rotated',
      entityType: 'sync',
      entityId: this.state().device_id ?? undefined,
      summary: 'Replaced the cloud sync credential of this computer',
      at: ctx.now,
    });
    return this.status();
  }

  /**
   * Recovery after the cloud database was restored to an earlier point ("cloud behind"): sends
   * again, unchanged, the events the cloud lost. Only possible while this computer still holds
   * every one of them (acknowledged events are kept 30 days); the database itself refuses a rewind
   * over a gap. Administrator-only, re-authenticated by the caller, audited.
   */
  async resendLost(ctx: ActionContext): Promise<SyncStatus> {
    const s = this.state();
    if (!s.credential) throw new AppError('BLOCKED', 'Pair this computer with the cloud first.');
    let cloudHas: number;
    try {
      cloudHas = (
        await this.request('GET', '/sync/v1/device', null, this.token(), DeviceStateResponse)
      ).acceptedThroughSeq;
    } catch (error) {
      if (error instanceof RemoteError)
        throw new AppError(
          error.status === 0 ? 'UNAVAILABLE' : 'BLOCKED',
          error.status === 401
            ? 'The cloud did not accept this computer’s credential. Pair it again first (Sync Center), then retry.'
            : error.message,
        );
      throw error;
    }
    if (cloudHas >= s.acked_seq)
      throw new AppError(
        'CONFLICT',
        `The cloud has every change this computer sent (up to ${s.acked_seq}). Nothing needs to be sent again.`,
      );
    const kept =
      one<{ n: number }>(
        this.db,
        'SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND seq <= ?',
        cloudHas,
        s.acked_seq,
      )?.n ?? 0;
    const lost = s.acked_seq - cloudHas;
    let fromArchive = 0;
    if (kept !== lost) {
      // Older than 30 days: bring the original events back from the archive (Q-67), atomically.
      try {
        transaction(this.db, () => {
          fromArchive = this.restoreFromArchive(cloudHas, s.acked_seq);
          const now =
            one<{ n: number }>(
              this.db,
              'SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND seq <= ?',
              cloudHas,
              s.acked_seq,
            )?.n ?? 0;
          if (now !== lost) throw new AppError('BLOCKED', 'gap');
        });
      } catch (error) {
        if (!(error instanceof AppError) || error.message !== 'gap') throw error;
        fromArchive = -1;
      }
    }
    const keptNow =
      one<{ n: number }>(
        this.db,
        'SELECT count(*) AS n FROM sync_journal WHERE seq > ? AND seq <= ?',
        cloudHas,
        s.acked_seq,
      )?.n ?? 0;
    if (keptNow !== lost)
      throw new AppError(
        'BLOCKED',
        `The cloud is missing changes ${cloudHas + 1}–${s.acked_seq}, but ${lost - keptNow} of them were already removed from this computer and are not in its archive (kept ${SYNC_LIMITS.localRetentionDays} days after the cloud confirmed them). They cannot be sent again safely. Nothing was changed; contact support (Disaster recovery › cloud history missing events).`,
      );
    transaction(this.db, () => {
      run(this.db, 'UPDATE sync_state SET rewind_to = ? WHERE id = 1', cloudHas);
      run(
        this.db,
        `UPDATE sync_state SET acked_seq = ?, rewind_to = NULL, last_error = NULL, last_error_code = NULL,
           consecutive_failures = 0, updated_at = ? WHERE id = 1`,
        cloudHas,
        this.now().toISOString(),
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'sync.resend_authorised',
        entityType: 'sync',
        entityId: s.device_id ?? undefined,
        summary: `Authorised sending changes ${cloudHas + 1}–${s.acked_seq} to the cloud again (the cloud lost them)${fromArchive > 0 ? `; ${fromArchive} restored from the local archive` : ''}`,
        details: { cloudHas, previousAcked: s.acked_seq, fromArchive: Math.max(0, fromArchive) },
        at: ctx.now,
      });
    });
    this.schedule(0);
    return this.status();
  }

  /** After a crash during rotation: use the pending credential once, then keep it. */
  private async promotePending(): Promise<void> {
    const s = this.state();
    if (!s.pending_credential) return;
    try {
      await this.request(
        'GET',
        '/sync/v1/device',
        null,
        this.options.secrets.reveal(s.pending_credential),
        DeviceStateResponse,
      );
      run(
        this.db,
        'UPDATE sync_state SET credential = pending_credential, pending_credential = NULL WHERE id = 1',
      );
    } catch (error) {
      if (error instanceof RemoteError && error.status === 401)
        run(this.db, 'UPDATE sync_state SET pending_credential = NULL WHERE id = 1');
      else throw error;
    }
  }

  /** Forgets the credential on this computer (the cloud operator revokes it on the server). */
  disconnect(ctx: ActionContext): SyncStatus {
    transaction(this.db, () => {
      const s = this.state();
      run(
        this.db,
        `UPDATE sync_state SET api_url = NULL, device_id = NULL, credential = NULL, pending_credential = NULL,
           enrolled_at = NULL, enrolled_by = NULL, last_error = NULL, last_error_code = NULL, updated_at = ? WHERE id = 1`,
        this.now().toISOString(),
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'sync.disconnected',
        entityType: 'sync',
        entityId: s.device_id ?? undefined,
        summary: 'Disconnected this computer from cloud sync (local records unchanged)',
        at: ctx.now,
      });
    });
    return this.status();
  }

  // -------------------------------------------------------------------------------------------
  // Upload loop
  // -------------------------------------------------------------------------------------------

  start(): void {
    this.started = true;
    this.schedule(1_000);
  }

  stop(): void {
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (!this.started) return;
    if (this.timer) clearTimeout(this.timer);
    this.nextAttemptAt = new Date(this.now().getTime() + ms);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow().catch((e: unknown) => this.log('sync run failed', e));
    }, ms);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private backoffMs(failures: number, code: string | null): number | null {
    if (code && STOP_CODES.has(code)) return null;
    if (code && SLOW_CODES.has(code)) return SYNC_LIMITS.rejectedRetryMs;
    const base = Math.min(
      SYNC_LIMITS.retryMaxMs,
      SYNC_LIMITS.retryMinMs * 2 ** Math.max(0, failures - 1),
    );
    return Math.round(base * (0.8 + Math.random() * 0.4));
  }

  /** Reads the next batch: ≤ 500 events and ≤ ~1.5 MB, in sequence order. */
  private nextBatch(acked: number): JournalRow[] {
    const rows = all<JournalRow>(
      this.db,
      'SELECT * FROM sync_journal WHERE seq > ? ORDER BY seq LIMIT ?',
      acked,
      SYNC_LIMITS.maxBatchEvents,
    );
    let out: JournalRow[] = [];
    let bytes = 0;
    for (const r of rows) {
      const size = (r.data?.length ?? 0) + 300;
      if (out.length > 0 && bytes + size > SYNC_LIMITS.maxBatchBytes * 0.75) break;
      bytes += size;
      out.push(r);
    }
    // A full batch ends just before the last sale/return header it contains, so that header goes
    // with its lines, payments and refunds in the next batch. Otherwise the cloud could briefly
    // hold half a sale between two batches and report the data as inconsistent.
    const cutShort = out.length < rows.length || rows.length === SYNC_LIMITS.maxBatchEvents;
    if (cutShort) {
      let k = out.length - 1;
      while (k > 0 && out[k]!.table_name !== 'sales' && out[k]!.table_name !== 'returns') k--;
      if (k > 0 && out[k]!.origin === 'live') out = out.slice(0, k);
    }
    return out;
  }

  /** One manual or scheduled run (single-flight: concurrent calls share the same run). */
  syncNow(): Promise<void> {
    if (!this.running)
      this.running = this.run().finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private recordFailure(code: string, message: string) {
    run(
      this.db,
      `UPDATE sync_state SET last_error = ?, last_error_code = ?, consecutive_failures = consecutive_failures + 1,
         last_attempt_at = ?, updated_at = ? WHERE id = 1`,
      message,
      code,
      this.now().toISOString(),
      this.now().toISOString(),
    );
  }

  private async run(): Promise<void> {
    const initial = this.state();
    if (!initial.credential || !initial.api_url) return;
    try {
      this.token();
    } catch {
      // E.g. the database was copied to another Windows user or PC: DPAPI cannot decrypt it.
      this.recordFailure(
        'unauthorized',
        'This computer cannot read the stored sync credential (it was protected for another Windows user or PC).',
      );
      return;
    }
    this.phase = 'syncing';
    let nextDelay: number | null = this.options.idleIntervalMs ?? 15_000;
    try {
      await this.promotePending();
      const maxBatches = this.options.maxBatchesPerRun ?? 40;
      for (let i = 0; i < maxBatches; i++) {
        const s = this.state();
        const batch = this.nextBatch(s.acked_seq);
        if (batch.length === 0) break;
        if (batch[0]!.seq !== s.acked_seq + 1) {
          this.recordFailure(
            'cloud_behind',
            `Change ${s.acked_seq + 1} is missing on this computer; sync stopped. Contact support.`,
          );
          nextDelay = null;
          return;
        }
        const tooBig = batch.find((r) => (r.data?.length ?? 0) > SYNC_LIMITS.maxEventBytes);
        if (tooBig) {
          this.recordFailure(
            'event_too_large',
            `Change ${tooBig.seq} (${tooBig.table_name}) is too large to send. It is kept here; contact support.`,
          );
          nextDelay = this.backoffMs(1, 'event_too_large');
          return;
        }
        const events: SyncEvent[] = batch.map((r) => ({
          seq: r.seq,
          eventId: r.event_id,
          table: r.table_name,
          op: r.op,
          key: r.row_key,
          data: r.data === null ? null : (JSON.parse(r.data) as Record<string, unknown>),
          origin: r.origin,
          createdAt: r.created_at,
        }));
        let accepted: SyncBatchAccepted;
        try {
          accepted = await this.request(
            'POST',
            '/sync/v1/batches',
            {
              protocol: SYNC_PROTOCOL_VERSION,
              specVersion: SYNC_SPEC_VERSION,
              installationId: s.installation_id,
              localSchemaVersion: this.localSchemaVersion(),
              appVersion: this.options.appVersion,
              snapshotThroughSeq: s.snapshot_through_seq,
              events,
            },
            this.token(),
            SyncBatchAcceptedSchema,
          );
        } catch (error) {
          if (!(error instanceof RemoteError)) throw error;
          const code =
            error.body?.error ??
            (error.status === 0
              ? 'offline'
              : error.status >= 500
                ? 'unavailable'
                : 'invalid_request');
          if (code === 'sequence_gap' && error.body?.expectedSeq !== undefined) {
            const cloudHas = error.body.expectedSeq - 1;
            if (cloudHas > s.acked_seq && cloudHas <= this.latestSeq()) {
              // The cloud stored more than we knew (an answer was lost): continue from there.
              this.acknowledge(cloudHas);
              continue;
            }
            this.recordFailure(
              'cloud_behind',
              `The cloud expects change ${error.body.expectedSeq}, but this computer already sent up to ${s.acked_seq}: the cloud database was probably restored to an earlier point. Sync stopped. An administrator can use Sync Center › Send lost changes again.`,
            );
            nextDelay = null;
            return;
          }
          const message =
            code === 'offline' || code === 'unavailable'
              ? error.message
              : code === 'revoked'
                ? 'The cloud revoked this computer’s access. An administrator must pair it again.'
                : code === 'unauthorized'
                  ? 'The cloud did not accept this computer’s credential. An administrator must pair it again.'
                  : `${error.message}${error.body?.seq ? ` (change ${error.body.seq})` : ''}`;
          this.recordFailure(code === 'unavailable' ? 'offline' : code, message);
          nextDelay = this.backoffMs(
            this.state().consecutive_failures,
            code === 'unavailable' ? 'offline' : code,
          );
          return;
        }
        const last = batch.at(-1)!.seq;
        if (accepted.acceptedThroughSeq < s.acked_seq || accepted.acceptedThroughSeq > last) {
          this.recordFailure(
            'invalid_request',
            'The cloud gave an unexpected answer. Sync paused.',
          );
          nextDelay = this.backoffMs(this.state().consecutive_failures, 'invalid_request');
          return;
        }
        this.acknowledge(accepted.acceptedThroughSeq);
        // Let checkout and other IPC work run between batches.
        await new Promise((r) => setImmediate(r));
      }
      if (this.latestSeq() > this.state().acked_seq) nextDelay = 0;
      this.prune();
    } finally {
      this.phase = 'idle';
      if (nextDelay !== null) this.schedule(nextDelay);
      else this.nextAttemptAt = null;
    }
  }

  /** Records durable acceptance by the cloud (the only place acked_seq moves). */
  private acknowledge(through: number) {
    const at = this.now().toISOString();
    transaction(this.db, () => {
      const previous = this.state().acked_seq;
      run(
        this.db,
        `UPDATE sync_state SET acked_seq = max(acked_seq, ?), last_success_at = ?, last_attempt_at = ?, last_error = NULL,
           last_error_code = NULL, consecutive_failures = 0, updated_at = ? WHERE id = 1`,
        through,
        at,
        at,
        at,
      );
      // Keep the M2A/M2B-2 domain-event outbox status meaningful.
      run(
        this.db,
        `UPDATE outbox_events SET status = 'sent', sent_at = ?
          WHERE status = 'pending'
            AND seq IN (SELECT CAST(row_key AS INTEGER) FROM sync_journal
                         WHERE seq > ? AND seq <= ? AND table_name = 'outbox_events')`,
        at,
        previous,
        through,
      );
    });
  }

  /** Acknowledged events older than the retention period are removed from this computer. */
  private prune() {
    const cutoff = new Date(
      this.now().getTime() - SYNC_LIMITS.localRetentionDays * 86_400_000,
    ).toISOString();
    // Q-67: confirmed events leave the live journal after 30 days (unchanged) but are MOVED into
    // the append-only archive in the same transaction, never simply destroyed.
    transaction(this.db, () => {
      const rows = all<JournalRow>(
        this.db,
        `SELECT * FROM sync_journal j
          WHERE j.seq <= (SELECT acked_seq FROM sync_state WHERE id = 1) AND j.created_at < ?
            AND NOT EXISTS (SELECT 1 FROM sync_journal_archive a WHERE j.seq BETWEEN a.from_seq AND a.to_seq)
          ORDER BY j.seq`,
        cutoff,
      );
      let group: JournalRow[] = [];
      const flush = () => {
        if (group.length === 0) return;
        const payload = gzipSync(Buffer.from(JSON.stringify(group), 'utf8'));
        run(
          this.db,
          'INSERT INTO sync_journal_archive (from_seq, to_seq, event_count, sha256, payload, archived_at) VALUES (?, ?, ?, ?, ?, ?)',
          group[0]!.seq,
          group.at(-1)!.seq,
          group.length,
          createHash('sha256').update(payload).digest('hex'),
          payload,
          this.now().toISOString(),
        );
        group = [];
      };
      for (const r of rows) {
        if (group.length > 0 && (r.seq !== group.at(-1)!.seq + 1 || group.length >= 5000)) flush();
        group.push(r);
      }
      flush();
      run(
        this.db,
        'DELETE FROM sync_journal WHERE seq <= (SELECT acked_seq FROM sync_state WHERE id = 1) AND created_at < ?',
        cutoff,
      );
    });
  }

  /**
   * Puts archived events back into the journal (same seq, id and data) for a resend. Verifies the
   * archive's checksum and that every event is the original. Returns how many were restored.
   */
  private restoreFromArchive(from: number, to: number): number {
    const archives = all<{
      id: number;
      from_seq: number;
      to_seq: number;
      event_count: number;
      sha256: string;
      payload: Uint8Array;
    }>(
      this.db,
      'SELECT * FROM sync_journal_archive WHERE to_seq >= ? AND from_seq <= ? ORDER BY from_seq',
      from,
      to,
    );
    let restored = 0;
    for (const a of archives) {
      const payload = Buffer.from(a.payload);
      if (createHash('sha256').update(payload).digest('hex') !== a.sha256)
        throw new AppError(
          'BLOCKED',
          `The local archive of sent changes ${a.from_seq}–${a.to_seq} is damaged, so they cannot be sent again safely. Nothing was changed; contact support.`,
        );
      const rows = JSON.parse(gunzipSync(payload).toString('utf8')) as JournalRow[];
      // A matching checksum is not enough: the archive must hold exactly the events it claims
      // (consecutive numbers from_seq..to_seq, each once, each with its own event id).
      const ids = new Set<string>();
      const consistent =
        Array.isArray(rows) &&
        rows.length === a.event_count &&
        rows.every((r, i) => {
          const ok =
            r.seq === a.from_seq + i &&
            typeof r.event_id === 'string' &&
            r.event_id.length > 0 &&
            !ids.has(r.event_id) &&
            typeof r.table_name === 'string' &&
            (r.data === null || typeof r.data === 'string');
          ids.add(r.event_id);
          return ok;
        });
      if (!consistent)
        throw new AppError(
          'BLOCKED',
          `The local archive of sent changes ${a.from_seq}–${a.to_seq} is inconsistent (missing, repeated or altered events), so they cannot be sent again safely. Nothing was changed; contact support.`,
        );
      for (const r of rows) {
        if (r.seq <= from || r.seq > to) continue;
        const existing = one<{ event_id: string }>(
          this.db,
          'SELECT event_id FROM sync_journal WHERE seq = ?',
          r.seq,
        );
        if (existing) {
          if (existing.event_id !== r.event_id)
            throw new AppError(
              'BLOCKED',
              `Change ${r.seq} differs between the journal and its archive. Nothing was changed; contact support.`,
            );
          continue;
        }
        run(
          this.db,
          'INSERT INTO sync_journal (seq, event_id, table_name, op, row_key, data, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          r.seq,
          r.event_id,
          r.table_name,
          r.op,
          r.row_key,
          r.data,
          r.origin,
          r.created_at,
        );
        restored++;
      }
    }
    return restored;
  }

  // -------------------------------------------------------------------------------------------
  // Reconciliation
  // -------------------------------------------------------------------------------------------

  /** Compares this computer with the cloud. Only meaningful when nothing is waiting to be sent. */
  async reconcile(): Promise<SyncStatus> {
    await this.syncNow();
    const s = this.state();
    if (!s.credential) throw new AppError('BLOCKED', 'Pair this computer with the cloud first.');
    if (this.latestSeq() > s.acked_seq)
      throw new AppError(
        'BLOCKED',
        'Some changes are still waiting to be sent. Compare again after they are sent.',
      );
    // The summary and the acknowledged sequence come from one read transaction.
    const { summary, through } = transaction(this.db, () => ({
      summary: localSummary(this.db),
      through: this.state().acked_seq,
    }));
    if (this.latestSeq() > through)
      throw new AppError('BLOCKED', 'New changes were recorded while comparing. Try again.');
    let result: ReconcileResponse;
    try {
      result = await this.request(
        'POST',
        '/sync/v1/reconcile',
        { installationId: s.installation_id, throughSeq: through, summary },
        this.token(),
        ReconcileResponseSchema,
      );
    } catch (error) {
      throw new AppError(
        'UNAVAILABLE',
        error instanceof Error ? error.message : 'The comparison failed.',
      );
    }
    run(
      this.db,
      'UPDATE sync_state SET last_reconciliation = ?, updated_at = ? WHERE id = 1',
      JSON.stringify(result),
      this.now().toISOString(),
    );
    return this.status();
  }
}
