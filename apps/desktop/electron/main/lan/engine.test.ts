import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';
import { generateLanIdentity } from './cert';
import type { LanIdentity } from './cert';
import { BranchClient, pairWithMainCounter, TransportError } from './client';
import type { ClientConfig } from './client';
import { CounterSession } from './counter-session';
import { BranchEngineServer } from './engine-server';
import { SIMULATED_PRINTER_NAME } from '../services/printing/simulated-driver';

/**
 * M6B branch engine over a REAL TLS 1.3 connection on localhost with a REAL SQLite database:
 * pairing, pinning, revocation, sessions, concurrency, idempotency and lost-answer recovery.
 */
const NOW = '2026-11-01T05:00:00Z';
let mainId: LanIdentity;
let rogueId: LanIdentity;
const counterIds: LanIdentity[] = [];
beforeAll(async () => {
  mainId = await generateLanIdentity('main');
  rogueId = await generateLanIdentity('rogue');
  for (let i = 0; i < 10; i++) counterIds.push(await generateLanIdentity(`counter-${i}`));
}, 60_000);

let t: TestBackend;
let engine: BranchEngineServer;
let port: number;
let product: ReturnType<typeof productInput>;
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const admin = () => {
  const u = t.db
    .prepare("SELECT id, username, display_name FROM users WHERE username = 'owner'")
    .get() as {
    id: string;
    username: string;
    display_name: string;
  };
  return {
    actor: { id: u.id, username: u.username, displayName: u.display_name, role: 'admin' as const },
    now: new Date(NOW),
  };
};
const onHand = () =>
  (
    t.db.prepare('SELECT coalesce(sum(quantity_base), 0) AS n FROM stock_balances').get() as {
      n: number;
    }
  ).n;
const count = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
const sale = (quantity = 1) => ({
  saleId: randomUUID(),
  lines: [{ productId: product.id, unitId: product.unitIds.tab, quantity, unitPricePaisa: 350 }],
  payment: { method: 'cash' as const, tenderedPaisa: 350 * quantity },
  expectedTotalPaisa: 350 * quantity,
});

async function startEngine(
  opts: Partial<ConstructorParameters<typeof BranchEngineServer>[0]> = {},
) {
  engine = new BranchEngineServer({
    db: t.db,
    services: t.backend.services,
    auth: t.backend.auth!,
    licensing: null,
    identity: mainId,
    now: () => new Date(NOW),
    ...opts,
  });
  port = await engine.start(port ?? 0, '127.0.0.1');
  cleanup.push(() => engine.stop());
}

async function addCounter(code: string) {
  const org = await t.ok('createCounter', { code, name: `Counter ${code}` });
  return org.counters.find((c) => c.code === code)!.id;
}

/** Pairs a counter PC and signs a cashier in on it, with an open shift. */
async function counterPc(
  n: number,
  cashier: string,
  opts: { shift?: boolean; address?: string } = {},
) {
  const id = await addCounter(String(n + 2));
  const { code } = await engine.createPairingCode(admin(), id);
  const cfg: ClientConfig = {
    ...(await pairWithMainCounter(opts.address ?? `127.0.0.1:${port}`, code, counterIds[n]!)),
    printerName: null,
  };
  const session = new CounterSession(new BranchClient(cfg, counterIds[n]!), cfg, {
    recoveryAttempts: 4,
    recoveryDelayMs: 50,
  });
  await session.signIn({ username: cashier, password: 'user-pass-1' });
  if (opts.shift !== false) await session.call('openShift', { openingFloatPaisa: 0 }, randomUUID());
  return { id, cfg, session };
}

async function addCashier(username: string) {
  await t.ok('createUser', {
    username,
    displayName: `Cashier ${username}`,
    role: 'cashier',
    password: 'user-pass-1',
    confirmPassword: 'user-pass-1',
  });
}

beforeEach(async () => {
  t = makeBackend(NOW);
  await signInAdmin(t);
  product = productInput();
  await t.ok('saveProduct', product);
  await t.ok('recordOpeningStock', {
    requestId: randomUUID(),
    productId: product.id,
    unitId: product.unitIds.tab,
    quantity: 100,
    batchNo: 'B1',
    expiryDate: '2028-01-31',
    unitCostPaisa: 200,
    sourceNote: 'count',
  });
  for (let i = 0; i < 10; i++) await addCashier(`cash${i}`);
  port = 0;
});

describe('M7A coordinated maintenance over pinned TLS', () => {
  it('requires an administrator and pauses both local and remote writes until target-version recovery', async () => {
    await startEngine({ maintenanceEnabled: true });
    const cashier = await counterPc(0, 'cash0');
    await expect(cashier.session.safe('updateMaintenanceOpen', { minutes: 30 })).rejects.toThrow(
      /administrator/,
    );
    const id = await addCounter('AD');
    const { code } = await engine.createPairingCode(admin(), id);
    const cfg = {
      ...(await pairWithMainCounter(`127.0.0.1:${port}`, code, counterIds[1]!)),
      printerName: null,
    };
    const manager = new CounterSession(new BranchClient(cfg, counterIds[1]!), cfg);
    await manager.signIn({ username: 'owner', password: 'correct horse' });
    const lease = await manager.safe<{ token: string }>('updateMaintenanceOpen', { minutes: 30 });
    expect(await manager.safe('updateMaintenanceVerify', { token: randomUUID() })).toMatchObject({
      valid: false,
    });
    await expect(cashier.session.completeSale(sale())).rejects.toThrow(/paused/);
    expect(await t.call('completeSale', sale())).toMatchObject({
      ok: false,
      error: { code: 'BLOCKED' },
    });
    await manager.safe('updateMaintenanceStart', { token: lease.token, version: '0.1.40' });
    await expect(manager.safe('updateMaintenanceClose', { token: lease.token })).rejects.toThrow(
      /target version/,
    );
    await manager.safe('updateMaintenanceRecovered', { version: '0.1.40' });
    await manager.safe('updateMaintenanceClose', { token: lease.token });
    expect((await cashier.session.completeSale(sale())).totalPaisa).toBe(350);
  });
});

describe('pairing and identity (M6B security)', () => {
  it('pairs with the one-time code; the counter becomes active and its certificate is pinned', async () => {
    await startEngine();
    const { id, session } = await counterPc(0, 'cash0', { shift: false });
    expect(t.db.prepare('SELECT status FROM counters WHERE id = ?').get(id)).toEqual({
      status: 'active',
    });
    expect(
      t.db.prepare('SELECT cert_fingerprint FROM lan_counter_certs WHERE counter_id = ?').get(id),
    ).toEqual({
      cert_fingerprint: counterIds[0]!.fingerprint,
    });
    // The code is single-use.
    expect(count('SELECT count(*) AS n FROM lan_pairing_codes')).toBe(0);
    expect((await session.ping()).state).toBe('connected');
  });

  it('a wrong code is refused and counted; after 5 wrong attempts the code is dead; nothing is paired', async () => {
    await startEngine();
    const id = await addCounter('2');
    const { code } = await engine.createPairingCode(admin(), id);
    for (let i = 0; i < 5; i++)
      await expect(
        pairWithMainCounter(`127.0.0.1:${port}`, 'ABCDEFGHJK', counterIds[0]!),
      ).rejects.toThrow(/wrong or has expired/);
    await expect(pairWithMainCounter(`127.0.0.1:${port}`, code, counterIds[0]!)).rejects.toThrow(
      /wrong or has expired|Too many/,
    );
    expect(count('SELECT count(*) AS n FROM lan_counter_certs')).toBe(0);
    expect(
      count("SELECT count(*) AS n FROM audit_log WHERE action = 'counter.pairing_failed'"),
    ).toBeGreaterThanOrEqual(5);
  });

  it('a machine in the middle cannot complete pairing, and a pinned counter refuses an impostor main counter', async () => {
    await startEngine();
    // An impostor main counter with its own certificate, relaying to nothing: the client's proof
    // is bound to the impostor's certificate, so the real code cannot be learned or reused.
    const impostor = new BranchEngineServer({
      db: makeBackend(NOW).db,
      services: t.backend.services,
      auth: t.backend.auth!,
      licensing: null,
      identity: rogueId,
    });
    const impostorPort = await impostor.start(0, '127.0.0.1');
    cleanup.push(() => impostor.stop());
    const id = await addCounter('2');
    const { code } = await engine.createPairingCode(admin(), id);
    await expect(
      pairWithMainCounter(`127.0.0.1:${impostorPort}`, code, counterIds[0]!),
    ).rejects.toThrow();
    // The genuine pairing still works with the same code afterwards.
    const cfg = {
      ...(await pairWithMainCounter(`127.0.0.1:${port}`, code, counterIds[0]!)),
      printerName: null,
    };
    // A paired counter pointed at the impostor refuses to talk (certificate pin).
    const misdirected = new BranchClient({ ...cfg, port: impostorPort }, counterIds[0]!);
    await expect(misdirected.call('ping', null, null)).rejects.toBeInstanceOf(TransportError);
  });

  it('rogue clients and revoked counters are refused at once, including their open sessions', async () => {
    await startEngine();
    const rogue = new BranchClient(
      {
        address: '127.0.0.1',
        port,
        serverCertPem: mainId.certPem,
        serverFingerprint: mainId.fingerprint,
      },
      rogueId,
    );
    expect(await rogue.call('ping', null, null)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    const { id, session } = await counterPc(0, 'cash0');
    await session.completeSale(sale());
    await t.ok('revokeCounter', { counterId: id, reason: 'PC stolen' });
    await expect(session.completeSale(sale())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(session.connection().state).toBe('revoked');
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1);
  });

  it('only checkout and return calls are served: purchases, stock, products, users and return policy stay on the main counter', async () => {
    await startEngine();
    const { session } = await counterPc(0, 'cash0');
    for (const m of [
      'postPurchase',
      'saveProduct',
      'postAdjustment',
      'createUser',
      'runBackupNow',
      'recordDisposition',
      'saveReturnsPolicy',
    ])
      await expect(session.call(m, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('sessions', () => {
  it('a cashier not authorised at the branch cannot sign in at a counter; sessions are bound to their counter', async () => {
    await startEngine();
    const a = await counterPc(0, 'cash0');
    const b = await counterPc(1, 'cash1');
    const cash9 = t.db.prepare("SELECT id FROM users WHERE username = 'cash9'").get() as {
      id: string;
    };
    await t.ok('setUserBranchRole', {
      userId: cash9.id,
      branchId: (await t.ok('getOrganization')).localBranchId,
      role: null,
    });
    const s = new CounterSession(new BranchClient(b.cfg, counterIds[1]!), b.cfg);
    await expect(s.signIn({ username: 'cash9', password: 'user-pass-1' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // Counter 2's token presented by counter 3 is refused.
    const token = (a.session as unknown as { token: string }).token;
    const stolen = await new BranchClient(b.cfg, counterIds[1]!).call(
      'getCurrentShift',
      null,
      token,
    );
    expect(stolen).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });

  it('a user deactivated by a manager loses the counter session on the next call', async () => {
    await startEngine();
    const { session } = await counterPc(0, 'cash0');
    const u = t.db.prepare("SELECT id FROM users WHERE username = 'cash0'").get() as { id: string };
    await t.ok('setUserActive', { userId: u.id, isActive: false });
    await expect(session.completeSale(sale())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('a retried shift request returns the same answer; a reused request id with a different body is refused', async () => {
    await startEngine();
    const { session } = await counterPc(0, 'cash0', { shift: false });
    const rid = randomUUID();
    const a = await session.call<{ id: string }>('openShift', { openingFloatPaisa: 1000 }, rid);
    const b = await session.call<{ id: string }>('openShift', { openingFloatPaisa: 1000 }, rid);
    expect(b.id).toBe(a.id);
    await expect(session.call('openShift', { openingFloatPaisa: 2000 }, rid)).rejects.toMatchObject(
      {
        code: 'CONFLICT',
      },
    );
    expect(count('SELECT count(*) AS n FROM cashier_shifts')).toBe(1);
  });
});

describe('concurrent checkout through one engine', () => {
  it('a counter records a refund for its sale: authorised, attributed to that counter, never twice', async () => {
    await startEngine();
    const { id, session } = await counterPc(0, 'cash0');
    const sold = (await session.completeSale(sale(2))) as { id: string };
    const forReturn = (await session.safe('getSaleForReturn', { saleId: sold.id })) as {
      lines: Array<{ saleItemId: string }>;
    };
    const input = {
      returnId: randomUUID(),
      saleId: sold.id,
      kind: 'refund' as const,
      reason: 'changed_mind' as const,
      reasonNote: 'Customer no longer needs it',
      lines: [
        {
          saleItemId: forReturn.lines[0]!.saleItemId,
          quantity: 1,
          condition: 'sealed_intact' as const,
          stockAction: 'quarantine' as const,
          serialCodeIds: [],
        },
      ],
      expectedRefundPaisa: 350,
      authorization: {
        mode: 'administrator' as const,
        username: 'owner',
        password: 'correct horse',
      },
      confirmed: true,
    };
    // A cashier's own word is not enough: the administrator authorises at the counter.
    await expect(
      session.safe('completeReturn', { ...input, authorization: { mode: 'self' } }, randomUUID()),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const first = (await session.safe('completeReturn', input, input.returnId)) as {
      id: string;
    };
    const again = (await session.safe('completeReturn', input, input.returnId)) as {
      id: string;
    };
    expect(again.id).toBe(first.id);
    expect(count('SELECT count(*) AS n FROM returns')).toBe(1);
    expect(count('SELECT count(*) AS n FROM refunds')).toBe(1);
    expect(
      t.db.prepare('SELECT counter_id FROM return_attribution WHERE return_id = ?').get(first.id),
    ).toEqual({ counter_id: id });
  });

  it('two counters selling the last unit at the same moment: exactly one sale, never negative stock', async () => {
    await startEngine();
    const a = await counterPc(0, 'cash0');
    const b = await counterPc(1, 'cash1');
    await a.session.completeSale(sale(99)); // 1 left
    const results = await Promise.allSettled([
      a.session.completeSale(sale(1)),
      b.session.completeSale(sale(1)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: expect.stringMatching(/VALIDATION|CONFLICT/) },
    });
    expect(onHand()).toBe(0);
  });

  it('ten cashiers at ten counters sell at once: ten sales, unique consecutive receipts, exact stock', async () => {
    await startEngine();
    const pcs = [];
    for (let i = 0; i < 10; i++) pcs.push(await counterPc(i, `cash${i}`));
    const sold = await Promise.all(pcs.map((p) => p.session.completeSale(sale(3))));
    expect(new Set(sold.map((s) => s.receiptNo)).size).toBe(10);
    const seqs = (
      t.db.prepare('SELECT receipt_seq FROM sales ORDER BY receipt_seq').all() as Array<{
        receipt_seq: number;
      }>
    ).map((r) => r.receipt_seq);
    expect(seqs).toEqual(Array.from({ length: 10 }, (_, i) => seqs[0]! + i));
    expect(onHand()).toBe(70);
    // Each sale is attributed to its own counter and that cashier's shift.
    expect(count('SELECT count(DISTINCT counter_id) AS n FROM sale_attribution')).toBe(10);
    expect(count('SELECT count(*) AS n FROM sale_attribution WHERE shift_id IS NULL')).toBe(0);
  });

  it('a payment submitted twice at once (double press) is recorded once', async () => {
    await startEngine();
    const { session } = await counterPc(0, 'cash0');
    const s = sale(2);
    const [x, y] = await Promise.all([session.completeSale(s), session.completeSale(s)]);
    expect(x.receiptNo).toBe(y.receiptNo);
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1);
    expect(count('SELECT count(*) AS n FROM payments')).toBe(1);
    expect(onHand()).toBe(98);
  });
});

describe('lost answers and engine restarts (the cashier is never told "failed" for a saved sale)', () => {
  it('network cut after the sale reached the engine: the counter recovers the saved sale by its id, once', async () => {
    let lose = false;
    await startEngine({ loseAnswer: (m) => lose && m === 'completeSale' });
    const pc = await counterPc(0, 'cash0');
    const s = sale(2);
    lose = true;
    setTimeout(() => (lose = false), 30); // the link comes back for the status check
    const recovered = await pc.session.completeSale(s);
    expect(recovered.id).toBe(s.saleId);
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1);
    expect(onHand()).toBe(98);
  });

  it('engine down after recording the sale: "outcome unknown"; after restart the same bill completes exactly once', async () => {
    let lose = false;
    await startEngine({ loseAnswer: (m) => lose && m === 'completeSale' });
    const pc = await counterPc(0, 'cash0');
    const s = sale(1);
    lose = true;
    const pending = pc.session.completeSale(s);
    setTimeout(() => void engine.stop(), 20);
    await expect(pending).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1); // it was in fact saved
    // The main counter restarts (same database). Sessions do not survive a restart.
    lose = false;
    await startEngine();
    await expect(pc.session.completeSale(s)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await pc.session.signIn({ username: 'cash0', password: 'user-pass-1' });
    const done = await pc.session.completeSale(s);
    expect(done).toMatchObject({ id: s.saleId, alreadyCompleted: true });
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1);
    expect(onHand()).toBe(99);
  });

  it('main counter not reachable before sending: refused at once, "nothing was saved"; no local fallback', async () => {
    await startEngine();
    const pc = await counterPc(0, 'cash0');
    await engine.stop();
    await expect(pc.session.completeSale(sale())).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: expect.stringMatching(/nothing was saved/),
    });
    expect(pc.session.connection().state).toBe('unreachable');
    expect(count('SELECT count(*) AS n FROM sales')).toBe(0);
  });

  it('shift closed on the main side while a counter sale is pending: the late sale is refused whole', async () => {
    await startEngine();
    const pc = await counterPc(0, 'cash0');
    await pc.session.completeSale(sale());
    const shift = (await pc.session.call<{ shift: { id: string } }>('getCurrentShift')).shift;
    await pc.session.call('closeShift', { shiftId: shift.id, countedCashPaisa: 350 }, randomUUID());
    await expect(pc.session.completeSale(sale())).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(count('SELECT count(*) AS n FROM sales')).toBe(1);
  });
});

describe('receipts printed at the counter, recorded at the branch', () => {
  it('the counter prints on its own printer; the result is recorded in the branch print queue', async () => {
    // The branch's receipt layout; each counter prints to its own Windows printer.
    await t.ok('savePrinterSettings', {
      printerName: SIMULATED_PRINTER_NAME,
      format: {
        paperWidthMm: 80,
        printableWidthMm: 72,
        marginTopMm: 2,
        marginRightMm: 0,
        marginBottomMm: 4,
        marginLeftMm: 0,
        fontSize: 'normal',
      },
      autoPrint: false,
    });
    await startEngine({ remotePrintTimeoutMs: 300 });
    const { session } = await counterPc(0, 'cash0');
    const s = await session.completeSale(sale());
    const start = await session.call<{ ticket: string | null; request: { html: string } | null }>(
      'printSaleStart',
      {
        saleId: s.id,
      },
    );
    expect(start.ticket).toEqual(expect.any(String));
    expect(start.request!.html).toContain(s.receiptNo);
    const done = await session.call<{ job: { status: string } }>('printFinish', {
      ticket: start.ticket,
      result: { ok: true },
    });
    expect(done.job.status).toBe('completed');
    // A counter that never reports back: the queue records the print as uncertain, not printed.
    const s2 = await session.completeSale(sale());
    const start2 = await session.call<{ ticket: string }>('printSaleStart', { saleId: s2.id });
    await new Promise((r) => setTimeout(r, 500));
    await expect(
      session.call('printFinish', { ticket: start2.ticket, result: { ok: true } }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(t.db.prepare('SELECT status FROM print_jobs WHERE sale_id = ?').get(s2.id)).toEqual({
      status: 'uncertain',
    });
  });
});
