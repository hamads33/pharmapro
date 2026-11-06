import { BranchMaintenance } from '../services/updates/branch-maintenance';
import { MaintenanceControlInput } from '@pharmapro/contracts';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Server } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { IPC_SCHEMAS } from '@pharmapro/contracts';
import type { IpcMethod, IpcParsedInput, SessionUser } from '@pharmapro/contracts';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import type { Backend } from '../handlers';
import type { AuthService } from '../services/auth';
import { writeAudit } from '../services/audit';
import type { ActionContext } from '../services/context';
import type { LicenseService } from '../services/licensing/license-service';
import { OrganizationService } from '../services/organization';
import { readProfile } from '../services/profile';
import { attribution } from '../services/shifts';
import type { Place } from '../services/shifts';
import { PrintService } from '../services/printing/print-service';
import type { DriverResult, PrintRequest } from '../services/printing/driver';
import type { LanIdentity } from './cert';
import {
  newPairingCode,
  PAIRING_MAX_ATTEMPTS,
  PAIRING_TTL_MS,
  pairingKey,
  pairingProof,
  PROTOCOL_VERSION,
  sameProof,
} from './protocol';
import type { CallRequest, CallResponse } from './protocol';

/**
 * The branch transaction engine's LAN face (M6B, Option A). It runs on the main counter and
 * serves paired counters by calling THE SAME services the main counter's own screens use
 * (catalog, drafts, sales, shifts, printing): there is no second sales implementation and no
 * second ledger. Every request is authenticated by the counter's pinned TLS certificate, and
 * every cashier action by a session the engine issued to that counter.
 */
export interface EngineServerOptions {
  db: LocalDatabase;
  maintenanceEnabled?: boolean;
  maintenanceBackup?: (ctx: ActionContext) => Promise<unknown>;
  services: Backend['services'];
  auth: AuthService;
  licensing: LicenseService | null;
  identity: LanIdentity;
  now?: () => Date;
  /** Session limits: idle and absolute (defaults 4 h and 14 h: a long pharmacy day). */
  sessionIdleMs?: number;
  sessionMaxMs?: number;
  /** How long a counter has to report a remote print before it is recorded as uncertain. */
  remotePrintTimeoutMs?: number;
  /**
   * Tests only: drop the connection INSTEAD of answering a call that was already carried out
   * (the "cable pulled after pressing Complete" case). Never set in the app.
   */
  loseAnswer?: (method: string) => boolean;
}

interface CounterSession {
  userId: string;
  counterId: string;
  createdAt: number;
  lastUsedAt: number;
}

/** Methods a LAN counter may call. Anything else is refused (least privilege). */
const SESSION_METHODS = new Set([
  'signOut',
  'checkoutLookup',
  'refreshCheckoutProducts',
  'getQuickPicks',
  'getCheckoutDraft',
  'saveCheckoutDraft',
  'discardCheckoutDraft',
  'completeSale',
  'getSale',
  'listSales',
  'getPharmacyProfile',
  'getClockStatus',
  'getCurrentShift',
  'openShift',
  'closeShift',
  'printSaleStart',
  // Returns from a counter (refund recorded against that counter and its open shift).
  'getSaleForReturn',
  'completeReturn',
  'listReturns',
  'getReturn',
  'getReturnsPolicy',
  'printJobStart',
  'reprintStart',
  'printFinish',
  'listPrintJobs',
  'resolveUncertainPrint',
]);
/** State-changing calls whose answers are kept, so a retry returns the same outcome. */
const RECORDED = new Set(['openShift', 'closeShift', 'completeReturn']);
const MAX_BODY = 512 * 1024;

const hashOf = (v: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(v ?? null))
    .digest('hex');

export class BranchEngineServer {
  private server: Server | null = null;
  private readonly sessions = new Map<string, CounterSession>();
  private readonly tickets = new Map<
    string,
    { request: PrintRequest; finish: (r: DriverResult) => void; done: Promise<unknown> }
  >();
  private readonly failures = new Map<string, { n: number; since: number }>();
  private readonly now: () => Date;

  constructor(private readonly o: EngineServerOptions) {
    this.now = o.now ?? (() => new Date());
  }

  get fingerprint() {
    return this.o.identity.fingerprint;
  }

  async start(port: number, host = '0.0.0.0'): Promise<number> {
    if (this.server) return (this.server.address() as { port: number }).port;
    const server = createServer(
      {
        key: this.o.identity.keyPem,
        cert: this.o.identity.certPem,
        minVersion: 'TLSv1.3',
        requestCert: true,
        // Counters present self-signed certificates; they are checked against the PINNED
        // fingerprints below, never against a CA.
        rejectUnauthorized: false,
      },
      (req, res) => void this.handle(req, res),
    );
    server.headersTimeout = 10_000;
    server.requestTimeout = 60_000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve());
    });
    this.server = server;
    return (server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  /** Counters with a live session right now (update maintenance probe). */
  get connectedCounters(): number {
    return new Set([...this.sessions.values()].map((x) => x.counterId)).size;
  }

  get listening() {
    return this.server !== null;
  }

  // --- pairing ---------------------------------------------------------------------------------

  /** A one-time code for a (pending or active client) counter. Shown on the main counter only. */
  async createPairingCode(ctx: ActionContext, counterId: string) {
    const db = this.o.db;
    const counter = one<{
      id: string;
      branch_id: string;
      kind: string;
      status: string;
      code: string;
    }>(db, 'SELECT id, branch_id, kind, status, code FROM counters WHERE id = ?', counterId);
    if (!counter) throw new AppError('NOT_FOUND', 'Counter was not found.');
    const access = new OrganizationService(db).access(ctx.actor.id, counter.branch_id);
    if (!access.permissions.includes('counter.manage'))
      throw new AppError('FORBIDDEN', 'You are not authorised to pair counters at this branch.');
    if (counter.kind === 'main' || counter.status === 'revoked')
      throw new AppError(
        'CONFLICT',
        counter.kind === 'main'
          ? 'The main counter does not pair with itself.'
          : 'A revoked counter cannot be paired again. Add a new counter.',
      );
    const code = newPairingCode();
    const key = await pairingKey(code, this.fingerprint);
    const expiresAt = new Date(this.now().getTime() + PAIRING_TTL_MS).toISOString();
    transaction(db, () => {
      run(
        db,
        `INSERT INTO lan_pairing_codes (counter_id, code_key, created_at, created_by, expires_at, attempts)
         VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT (counter_id) DO UPDATE SET code_key = excluded.code_key, created_at = excluded.created_at,
           created_by = excluded.created_by, expires_at = excluded.expires_at, attempts = 0`,
        counter.id,
        key.toString('hex'),
        this.now().toISOString(),
        ctx.actor.id,
        expiresAt,
      );
      writeAudit(db, {
        userId: ctx.actor.id,
        action: 'counter.pairing_code',
        entityType: 'counter',
        entityId: counter.id,
        summary: `Pairing code created for counter ${counter.code} (valid 10 minutes)`,
        at: this.now(),
      });
    });
    return { code, expiresAt };
  }

  private async pair(clientFp: string, body: { proof?: unknown }, ip: string) {
    const db = this.o.db;
    if (this.limited(ip))
      throw new AppError('RATE_LIMITED', 'Too many pairing attempts. Wait a minute and try again.');
    const proof = typeof body.proof === 'string' ? body.proof : '';
    // A first contact without a proof only shows this PC's certificate (seen in the TLS handshake);
    // it is not a guess, so it does not count as an attempt.
    if (proof === '') return { protocol: PROTOCOL_VERSION, probe: true };
    const live = db
      .prepare(
        'SELECT counter_id, code_key FROM lan_pairing_codes WHERE expires_at > ? AND attempts < ?',
      )
      .all(this.now().toISOString(), PAIRING_MAX_ATTEMPTS) as Array<{
      counter_id: string;
      code_key: string;
    }>;
    const match = live.find((c) =>
      sameProof(
        proof,
        pairingProof(Buffer.from(c.code_key, 'hex'), 'client', clientFp, this.fingerprint),
      ),
    );
    if (!match) {
      this.fail(ip);
      run(
        db,
        'UPDATE lan_pairing_codes SET attempts = attempts + 1 WHERE expires_at > ?',
        this.now().toISOString(),
      );
      writeAudit(db, {
        userId: null,
        action: 'counter.pairing_failed',
        summary: `Wrong or expired pairing code from ${ip}`,
        at: this.now(),
      });
      throw new AppError(
        'FORBIDDEN',
        'The pairing code is wrong or has expired. Create a new code on the main counter.',
      );
    }
    const key = Buffer.from(match.code_key, 'hex');
    const at = this.now().toISOString();
    transaction(db, () => {
      if (
        one(
          db,
          'SELECT 1 FROM lan_counter_certs WHERE cert_fingerprint = ? AND counter_id <> ?',
          clientFp,
          match.counter_id,
        )
      )
        throw new AppError('CONFLICT', 'This PC is already paired as another counter.');
      run(
        db,
        `INSERT INTO lan_counter_certs (counter_id, cert_fingerprint, paired_at) VALUES (?, ?, ?)
         ON CONFLICT (counter_id) DO UPDATE SET cert_fingerprint = excluded.cert_fingerprint, paired_at = excluded.paired_at`,
        match.counter_id,
        clientFp,
        at,
      );
      run(
        db,
        "UPDATE counters SET status = 'active', updated_at = ? WHERE id = ? AND status = 'pending'",
        at,
        match.counter_id,
      );
      run(db, 'DELETE FROM lan_pairing_codes WHERE counter_id = ?', match.counter_id);
      writeAudit(db, {
        userId: null,
        action: 'counter.paired',
        entityType: 'counter',
        entityId: match.counter_id,
        summary: `Counter paired from ${ip} (certificate ${clientFp.slice(0, 16)}…)`,
        at: this.now(),
      });
    });
    // A re-paired counter (replacement PC) loses every session of the old one.
    for (const [token, s] of this.sessions)
      if (s.counterId === match.counter_id) this.sessions.delete(token);
    const info = this.counterInfo(match.counter_id);
    return {
      protocol: PROTOCOL_VERSION,
      serverProof: pairingProof(key, 'server', clientFp, this.fingerprint),
      serverCertPem: this.o.identity.certPem,
      ...info,
    };
  }

  private counterInfo(counterId: string) {
    return one<{
      counterId: string;
      counterCode: string;
      counterName: string;
      branchName: string;
      branchCode: string;
    }>(
      this.o.db,
      `SELECT c.id AS counterId, c.code AS counterCode, c.name AS counterName, b.name AS branchName, b.code AS branchCode
         FROM counters c JOIN branches b ON b.id = c.branch_id WHERE c.id = ?`,
      counterId,
    )!;
  }

  private limited(ip: string) {
    const f = this.failures.get(ip);
    if (!f) return false;
    if (this.now().getTime() - f.since > 60_000) {
      this.failures.delete(ip);
      return false;
    }
    return f.n >= 10;
  }
  private fail(ip: string) {
    const f = this.failures.get(ip);
    if (!f || this.now().getTime() - f.since > 60_000)
      this.failures.set(ip, { n: 1, since: this.now().getTime() });
    else f.n++;
  }

  // --- calls -----------------------------------------------------------------------------------

  /** The paired, ACTIVE counter presenting this certificate (null: unknown or revoked). */
  private counterFor(fp: string): { id: string; status: string } | null {
    return (
      one<{ id: string; status: string }>(
        this.o.db,
        `SELECT c.id, c.status FROM lan_counter_certs k JOIN counters c ON c.id = k.counter_id
          WHERE k.cert_fingerprint = ?`,
        fp,
      ) ?? null
    );
  }

  private session(token: string | null, counterId: string): SessionUser {
    const s = token ? this.sessions.get(token) : undefined;
    const now = this.now().getTime();
    const idle = this.o.sessionIdleMs ?? 4 * 3600_000;
    const max = this.o.sessionMaxMs ?? 14 * 3600_000;
    if (!s || s.counterId !== counterId || now - s.lastUsedAt > idle || now - s.createdAt > max) {
      if (token) this.sessions.delete(token);
      throw new AppError(
        'UNAUTHENTICATED',
        'Your session at this counter has ended. Please sign in again.',
      );
    }
    // Re-checked on every call: a deactivated user or a removed branch role ends the session.
    const u = one<{
      id: string;
      username: string;
      display_name: string;
      role: 'admin' | 'cashier';
      is_active: number;
    }>(
      this.o.db,
      'SELECT id, username, display_name, role, is_active FROM users WHERE id = ?',
      s.userId,
    );
    const access = u ? new OrganizationService(this.o.db).access(u.id) : null;
    if (!u || u.is_active !== 1 || !access?.permissions.includes('sales.sell')) {
      this.sessions.delete(token!);
      throw new AppError(
        'UNAUTHENTICATED',
        'You are no longer authorised at this branch. Please sign in again.',
      );
    }
    s.lastUsedAt = now;
    return { id: u.id, username: u.username, displayName: u.display_name, role: u.role };
  }

  private parse<M extends IpcMethod>(method: M, input: unknown): IpcParsedInput<M> {
    const r = IPC_SCHEMAS[method].input.safeParse(input);
    if (!r.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of r.error.issues) fieldErrors[issue.path.join('.')] = issue.message;
      throw new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);
    }
    return r.data as IpcParsedInput<M>;
  }

  /** Dispatches one call from a paired counter. Exposed for tests (no network needed). */
  async call(counterFp: string, req: CallRequest): Promise<unknown> {
    const counter = this.counterFor(counterFp);
    if (!counter || counter.status !== 'active')
      throw new AppError(
        'FORBIDDEN',
        counter?.status === 'revoked'
          ? 'This counter was removed from the branch. Ask a manager.'
          : 'This PC is not paired with this branch.',
      );
    const place: Place = { counterId: counter.id, remote: true };
    const { method } = req;
    if (method === 'ping')
      return {
        protocol: PROTOCOL_VERSION,
        serverTime: this.now().toISOString(),
        ...this.counterInfo(counter.id),
      };
    if (method === 'transactionStatus') return this.transactionStatus(req.input);
    if (method === 'signIn') {
      const input = this.parse('signIn', req.input);
      const info = this.counterInfo(counter.id);
      const user = await this.o.auth.authenticate(input, { counterCode: info.counterCode });
      const token = randomBytes(32).toString('hex');
      const now = this.now().getTime();
      this.sessions.set(token, {
        userId: user.id,
        counterId: counter.id,
        createdAt: now,
        lastUsedAt: now,
      });
      return { token, user };
    }
    if (method.startsWith('updateMaintenance')) {
      if (!this.o.maintenanceEnabled)
        throw new AppError('UNAVAILABLE', 'Update maintenance is disabled in this build.');
      const actor = this.session(req.session, counter.id);
      if (actor.role !== 'admin')
        throw new AppError('FORBIDDEN', 'An organization administrator is required.');
      const m = new BranchMaintenance(this.o.db, this.now);
      const b = MaintenanceControlInput.parse(req.input);
      if (method === 'updateMaintenanceOpen')
        return { ...m.acquire(b.minutes ?? 30, actor.username), protocol: PROTOCOL_VERSION };
      if (
        method === 'updateMaintenanceBackup' &&
        b.token &&
        m.valid(b.token) &&
        this.o.maintenanceBackup
      ) {
        await this.o.maintenanceBackup({ actor, now: this.now() });
        return { ok: true, detail: 'Verified main-counter backup under branch maintenance.' };
      }
      if (method === 'updateMaintenanceVerify')
        return { valid: !!b.token && m.valid(b.token), protocol: PROTOCOL_VERSION };
      if (method === 'updateMaintenanceStart' && b.token && b.version) {
        m.startInstall(b.token, counter.id, b.version);
        return { ok: true };
      }
      if (method === 'updateMaintenanceCancel') {
        m.cancel(counter.id);
        return { ok: true };
      }
      if (method === 'updateMaintenanceRecovered' && b.version) {
        m.recovered(counter.id, b.version);
        return { ok: true };
      }
      if (method === 'updateMaintenanceClose' && b.token) {
        m.release(b.token, actor.username);
        return { ok: true };
      }
      throw new AppError('VALIDATION', 'Invalid update maintenance request.');
    }
    if (!SESSION_METHODS.has(method))
      throw new AppError('FORBIDDEN', 'This is done on the main counter.');
    const actor = this.session(req.session, counter.id);
    const ctx: ActionContext = { actor, now: this.now() };
    if (method === 'signOut') {
      this.sessions.delete(req.session!);
      writeAudit(this.o.db, {
        userId: actor.id,
        action: 'auth.sign_out',
        entityType: 'user',
        entityId: actor.id,
        summary: `"${actor.username}" signed out at counter ${this.counterInfo(counter.id).counterCode}`,
        at: ctx.now,
      });
      return { ok: true };
    }
    if (RECORDED.has(method))
      return this.recorded(counter.id, req, () => this.run(method, ctx, place, req.input));
    return this.run(method, ctx, place, req.input);
  }

  /** A retry with the same request id returns the stored answer; a different body is refused. */
  private async recorded(counterId: string, req: CallRequest, act: () => Promise<unknown>) {
    const db = this.o.db;
    if (!/^[0-9a-f-]{16,64}$/i.test(req.requestId))
      throw new AppError('VALIDATION', 'Missing request id.');
    const hash = hashOf({ method: req.method, input: req.input });
    const prior = one<{ counter_id: string; payload_hash: string; response: string }>(
      db,
      'SELECT counter_id, payload_hash, response FROM engine_requests WHERE request_id = ?',
      req.requestId,
    );
    if (prior) {
      if (prior.counter_id !== counterId || prior.payload_hash !== hash)
        throw new AppError('CONFLICT', 'This request id was already used for something else.');
      return JSON.parse(prior.response) as unknown;
    }
    const result = await act();
    run(
      db,
      `INSERT INTO engine_requests (request_id, counter_id, method, payload_hash, response, created_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING`,
      req.requestId,
      counterId,
      req.method,
      hash,
      JSON.stringify(result),
      this.now().toISOString(),
    );
    return result;
  }

  /** Did the main counter record this sale? The answer a counter needs after a lost response. */
  private transactionStatus(input: unknown) {
    const id =
      typeof (input as { saleId?: unknown })?.saleId === 'string'
        ? (input as { saleId: string }).saleId
        : '';
    const sale = one(this.o.db, 'SELECT 1 AS x FROM sales WHERE id = ?', id);
    return sale
      ? { state: 'committed' as const, sale: this.o.services.sales!.get(id, true) }
      : { state: 'not_found' as const };
  }

  private async run(
    method: string,
    ctx: ActionContext,
    place: Place,
    raw: unknown,
  ): Promise<unknown> {
    const s = this.o.services;
    const need = <T>(v: T | null): T => {
      if (!v)
        throw new AppError(
          'UNAVAILABLE',
          'The branch records are not available on the main counter.',
        );
      return v;
    };
    switch (method) {
      case 'checkoutLookup':
        return need(s.catalog).checkoutLookup(this.parse('checkoutLookup', raw).query);
      case 'refreshCheckoutProducts':
        return need(s.catalog).refreshCheckoutProducts(
          this.parse('refreshCheckoutProducts', raw).productIds,
        );
      case 'getQuickPicks':
        return need(s.catalog).quickPicks();
      case 'getCheckoutDraft':
        return need(s.drafts).get(ctx, place);
      case 'saveCheckoutDraft':
        return need(s.drafts).save(ctx, this.parse('saveCheckoutDraft', raw), place);
      case 'discardCheckoutDraft':
        need(s.drafts).discard(ctx, this.parse('discardCheckoutDraft', raw).saleId, place);
        return { ok: true };
      case 'completeSale': {
        const input = this.parse('completeSale', raw);
        if (!one(this.o.db, 'SELECT 1 AS x FROM sales WHERE id = ?', input.saleId))
          this.o.licensing?.assertCommercialUse('a new sale');
        // No auto-print here: the counter prints on its own printer (printSaleStart/printFinish).
        return need(s.sales).complete(
          ctx,
          input,
          attribution(this.o.db, place, ctx.actor, 'sale_attribution'),
        );
      }
      case 'getSale':
        return need(s.sales).get(this.parse('getSale', raw).id);
      case 'getSaleForReturn':
        return need(s.returns).saleForReturn(this.parse('getSaleForReturn', raw).saleId, ctx.now);
      case 'completeReturn': {
        // The returns service itself checks an administrator's authorisation when policy needs it.
        // No auto-print here: the counter prints the return receipt on its own printer.
        return need(s.returns).complete(
          ctx,
          this.parse('completeReturn', raw),
          attribution(this.o.db, place, ctx.actor, 'return_attribution'),
        );
      }
      case 'listReturns':
        return need(s.returns).list(this.parse('listReturns', raw));
      case 'getReturn':
        return need(s.returns).get(this.parse('getReturn', raw).id);
      case 'getReturnsPolicy':
        return need(s.returns).policy();
      case 'listSales':
        return need(s.sales).list(this.parse('listSales', raw));
      case 'getPharmacyProfile':
        return readProfile(this.o.db);
      case 'getClockStatus':
        return need(s.clock).status(ctx.now);
      case 'getCurrentShift':
        return { shift: need(s.shifts).current(place.counterId) };
      case 'openShift':
        return need(s.shifts).open(
          ctx,
          place.counterId,
          this.parse('openShift', raw).openingFloatPaisa,
        );
      case 'closeShift':
        return need(s.shifts).close(ctx, place.counterId, this.parse('closeShift', raw));
      case 'printSaleStart': {
        const saleId = String((raw as { saleId?: unknown })?.saleId ?? '');
        this.ownSale(saleId, place);
        const job = one<{ id: string }>(
          this.o.db,
          'SELECT id FROM print_jobs WHERE sale_id = ? AND return_id IS NULL ORDER BY copy_number LIMIT 1',
          saleId,
        );
        if (!job) throw new AppError('NOT_FOUND', 'No receipt to print for this sale.');
        return this.deferredPrint((q) => q.printJob(ctx.actor.id, job.id));
      }
      case 'printJobStart': {
        const { jobId } = this.parse('printJob', raw);
        this.ownJob(jobId, place);
        return this.deferredPrint((q) => q.printJob(ctx.actor.id, jobId));
      }
      case 'reprintStart': {
        const input = this.parse('reprintSale', raw);
        this.ownSale(input.saleId, place);
        if (input.returnId)
          throw new AppError('FORBIDDEN', 'Return receipts are printed on the main counter.');
        return this.deferredPrint((q) => q.reprint(ctx, input.saleId, input.requestId, null));
      }
      case 'listPrintJobs': {
        const input = this.parse('listPrintJobs', raw);
        if (!input.saleId)
          throw new AppError('FORBIDDEN', 'The print queue is managed on the main counter.');
        this.ownSale(input.saleId, place);
        return need(s.print).listJobs({ ...input, returnId: null });
      }
      case 'resolveUncertainPrint': {
        const input = this.parse('resolveUncertainPrint', raw);
        this.ownJob(input.jobId, place);
        return need(s.print).resolveUncertain(ctx, input.jobId, input.resolution);
      }
      case 'printFinish':
        return this.printFinish(raw);
      default:
        throw new AppError('FORBIDDEN', 'This is done on the main counter.');
    }
  }

  // --- remote receipt printing ------------------------------------------------------------------

  /**
   * The counter prints on ITS printer, but the print job and its attempts are recorded in the
   * branch database by the normal print queue: a driver that hands the rendered receipt to the
   * counter and waits for its result. If the counter never reports back, the queue's own timeout
   * records the print as uncertain (never "printed").
   */
  private ownSale(saleId: string, place: Place) {
    if (
      !one(
        this.o.db,
        'SELECT 1 AS x FROM sale_attribution WHERE sale_id = ? AND counter_id = ?',
        saleId,
        place.counterId,
      )
    )
      throw new AppError('FORBIDDEN', 'This receipt belongs to another counter.');
  }
  private ownJob(jobId: string, place: Place) {
    const job = one<{ sale_id: string; return_id: string | null }>(
      this.o.db,
      'SELECT sale_id, return_id FROM print_jobs WHERE id = ?',
      jobId,
    );
    if (!job) throw new AppError('FORBIDDEN', 'This receipt belongs to another counter.');
    if (job.return_id) {
      // A return receipt may be printed by the counter that recorded the return.
      const mine = one<{ x: number }>(
        this.o.db,
        'SELECT 1 AS x FROM return_attribution WHERE return_id = ? AND counter_id = ?',
        job.return_id,
        place.counterId,
      );
      if (!mine) throw new AppError('FORBIDDEN', 'This receipt belongs to another counter.');
      return;
    }
    this.ownSale(job.sale_id, place);
  }

  private async deferredPrint(
    start: (queue: PrintService) => Promise<unknown>,
  ): Promise<{ ticket: string | null; request: PrintRequest | null; job: unknown }> {
    let handOver: (r: PrintRequest) => void = () => {};
    const requested = new Promise<PrintRequest>((resolve) => (handOver = resolve));
    let finish: (r: DriverResult) => void = () => {};
    const driver = {
      mode: 'windows_driver' as const,
      listPrinters: async () => [],
      print: (request: PrintRequest) =>
        new Promise<DriverResult>((resolve) => {
          finish = resolve;
          handOver(request);
        }),
    };
    const queue = new PrintService(this.o.db, driver, {
      now: this.now,
      timeoutMs: this.o.remotePrintTimeoutMs ?? 60_000,
    });
    const done = start(queue);
    const first = await Promise.race([requested, done.then(() => null)]);
    if (!first) return { ticket: null, request: null, job: await done };
    const ticket = randomBytes(16).toString('hex');
    this.tickets.set(ticket, { request: first, finish: (r) => finish(r), done });
    void done.finally(() => this.tickets.delete(ticket)).catch(() => undefined);
    return { ticket, request: first, job: null };
  }

  private async printFinish(raw: unknown) {
    const { ticket, result } = raw as { ticket?: string; result?: DriverResult };
    const t = ticket ? this.tickets.get(ticket) : undefined;
    if (!t)
      throw new AppError(
        'NOT_FOUND',
        'This print was already recorded (or timed out as uncertain).',
      );
    t.finish(
      result && typeof result === 'object' && 'ok' in result
        ? result
        : { ok: false, code: 'driver_error', message: 'No result' },
    );
    return { job: await t.done };
  }

  // --- HTTP ------------------------------------------------------------------------------------

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const socket = req.socket as TLSSocket;
    const cert = socket.getPeerX509Certificate?.();
    const fp = cert ? createHash('sha256').update(cert.raw).digest('hex') : '';
    const ip = socket.remoteAddress ?? 'unknown';
    const reply = (status: number, body: CallResponse | Record<string, unknown>) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'POST' || !fp)
        return reply(400, { ok: false, error: { code: 'VALIDATION', message: 'Bad request.' } });
      const body = await readJson(req);
      if (req.url === '/v1/pair')
        return reply(200, { ok: true, data: await this.pair(fp, body as { proof?: unknown }, ip) });
      if (req.url === '/v1/call') {
        const r = body as Partial<CallRequest>;
        const data = await this.call(fp, {
          method: String(r.method ?? ''),
          requestId: String(r.requestId ?? ''),
          session: typeof r.session === 'string' ? r.session : null,
          input: r.input,
        });
        if (this.o.loseAnswer?.(String(r.method))) {
          socket.destroy();
          return;
        }
        return reply(200, { ok: true, data });
      }
      return reply(404, { ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
    } catch (error) {
      if (error instanceof AppError)
        return reply(200, {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
          },
        });
      console.error('[lan] request failed:', error);
      return reply(200, {
        ok: false,
        error: {
          code: 'INTERNAL',
          message: 'Something went wrong on the main counter and nothing was saved.',
        },
      });
    }
  }
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new AppError('VALIDATION', 'Request too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch {
        reject(new AppError('VALIDATION', 'Bad request.'));
      }
    });
    req.on('error', reject);
  });
}
