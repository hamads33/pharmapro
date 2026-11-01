import type { BranchConnection, SaleDetail, SessionUser } from '@pharmapro/contracts';
import { AppError } from '../errors';
import { TransportError } from './client';
import type { BranchClient, ClientConfig } from './client';

/**
 * What a LAN counter's main process keeps (M6B): the cashier's engine session and the health of
 * the link. It never keeps a ledger: when the main counter cannot be reached, new sales stop
 * (fail closed) with a clear message, and nothing is recorded on this PC.
 */
export class CounterSession {
  private token: string | null = null;
  private user: SessionUser | null = null;
  private health: {
    state: 'connected' | 'unreachable' | 'revoked';
    lastContactAt: string | null;
    roundTripMs: number | null;
    message: string | null;
  } = { state: 'unreachable', lastContactAt: null, roundTripMs: null, message: null };

  constructor(
    private readonly client: BranchClient,
    private readonly config: ClientConfig,
    private readonly options: {
      now?: () => Date;
      recoveryAttempts?: number;
      recoveryDelayMs?: number;
    } = {},
  ) {}

  private now() {
    return this.options.now?.() ?? new Date();
  }

  current(): SessionUser | null {
    return this.user;
  }

  connection(): BranchConnection {
    return {
      mode: 'client',
      state: this.health.state,
      mainAddress: `${this.config.address}:${this.config.port}`,
      counterCode: this.config.counterCode,
      counterName: this.config.counterName,
      branchName: this.config.branchName,
      lastContactAt: this.health.lastContactAt,
      roundTripMs: this.health.roundTripMs,
      message: this.health.message,
    };
  }

  /** Sends one call; maps engine errors to AppError and records link health. */
  async call<T>(method: string, input?: unknown, requestId?: string): Promise<T> {
    const started = Date.now();
    let r;
    try {
      r = await this.client.call(method, input ?? null, this.token, requestId);
    } catch (e) {
      if (e instanceof TransportError) {
        this.health = { ...this.health, state: 'unreachable', message: e.message };
        throw e;
      }
      throw e;
    }
    this.health = {
      state: 'connected',
      lastContactAt: this.now().toISOString(),
      roundTripMs: Date.now() - started,
      message: null,
    };
    if (r.ok) return r.data as T;
    if (r.error.code === 'FORBIDDEN' && /removed from the branch|not paired/.test(r.error.message))
      this.health = { ...this.health, state: 'revoked', message: r.error.message };
    if (r.error.code === 'UNAUTHENTICATED') {
      this.token = null;
      this.user = null;
    }
    throw new AppError(r.error.code as AppError['code'], r.error.message, r.error.fieldErrors);
  }

  /** Same as call(), but a network failure becomes a plain "nothing was saved" error. */
  async safe<T>(method: string, input?: unknown, requestId?: string): Promise<T> {
    try {
      return await this.call<T>(method, input, requestId);
    } catch (e) {
      if (e instanceof TransportError)
        throw new AppError(
          'UNAVAILABLE',
          `${e.message} ${e.sent ? 'Check the result before trying again.' : 'Nothing was saved.'}`,
        );
      throw e;
    }
  }

  async ping(): Promise<BranchConnection> {
    try {
      await this.call('ping');
    } catch {
      // health already recorded
    }
    return this.connection();
  }

  async signIn(input: { username: string; password: string }): Promise<SessionUser> {
    const r = await this.safe<{ token: string; user: SessionUser }>('signIn', input);
    this.token = r.token;
    this.user = r.user;
    return r.user;
  }

  async signOut(): Promise<void> {
    if (this.token) await this.call('signOut').catch(() => undefined);
    this.token = null;
    this.user = null;
  }

  /**
   * Completes a sale at this counter. If the request may have reached the main counter but no
   * answer came back, the outcome is recovered by the sale id (which is never reused for other
   * content): committed → the saved sale is returned; not there → it is sent again with the SAME
   * id (the engine records it at most once). If the main counter stays unreachable, the cashier is
   * told the outcome is unknown, never that it failed.
   */
  async completeSale(input: { saleId: string }): Promise<SaleDetail> {
    try {
      return await this.call<SaleDetail>('completeSale', input);
    } catch (e) {
      if (!(e instanceof TransportError)) throw e;
      if (!e.sent)
        throw new AppError(
          'UNAVAILABLE',
          `${e.message} The sale was not sent, so nothing was saved.`,
        );
    }
    const attempts = this.options.recoveryAttempts ?? 5;
    for (let i = 0; i < attempts; i++) {
      await new Promise((r) => setTimeout(r, this.options.recoveryDelayMs ?? 1500));
      try {
        const s = await this.call<
          { state: 'committed'; sale: SaleDetail } | { state: 'not_found' }
        >('transactionStatus', { saleId: input.saleId });
        if (s.state === 'committed') return s.sale;
        // Not recorded: safe to send again with the same id.
        return await this.call<SaleDetail>('completeSale', input);
      } catch (e) {
        if (!(e instanceof TransportError)) throw e;
      }
    }
    throw new AppError(
      'OUTCOME_UNKNOWN',
      'The main counter did not confirm this sale. Do not hand over the medicines or change yet. When the connection is back, press Complete again: the sale can never be recorded twice.',
    );
  }
}
