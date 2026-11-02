/**
 * Child process for M2A crash/concurrency tests. Runs the REAL sales/draft services against a
 * database FILE, optionally killing itself with SIGKILL (no cleanup, no rollback):
 *   mid            killed while writing the 2nd stock movement of the sale
 *   before-commit  killed while writing the outbox event (the last row before COMMIT)
 *   after-commit   killed immediately after the transaction committed
 *   none           runs normally and prints the outcome as JSON (used for two-process races)
 * op "return": records a return; mode "mid" is killed while writing the 2nd quarantine lot.
 * op "sync": uploads the sync journal to the cloud at input.apiUrl; mode "kill-before-send" dies before
 * the request, "kill-after-response" dies after the cloud committed and answered but BEFORE the
 * local acknowledgement is written.
 * op "print": prints a receipt job; mode "kill-in-driver" is SIGKILLed while the (simulated)
 * driver has the job, i.e. after the claim was committed and before the result is recorded.
 */
import { openLocalDatabase } from '../db/sqlite';
import { AppError } from '../errors';
import { AuthService } from '../services/auth';
import { CatalogService } from '../services/catalog';
import { ClockGuard } from '../services/clock';
import { DraftService } from '../services/drafts';
import { PrintService } from '../services/printing/print-service';
import { SimulatedPrinterDriver } from '../services/printing/simulated-driver';
import { SyncEngine } from '../services/cloud/engine';
import { InsecureDevSecretStore } from '../services/cloud/secret-store';
import { ReturnsService } from '../services/returns';
import { SalesService } from '../services/sales';
import { killSelf } from './child-process';

const [dbPath, op, inputJson, actorJson, mode] = process.argv.slice(2);
const db = openLocalDatabase(dbPath!);
const prepare = db.prepare.bind(db);
let movementInserts = 0;
let lotInserts = 0;
// Failpoints count statement EXECUTIONS (statements are prepared once and cached).
db.prepare = ((sql: string) => {
  const st = prepare(sql);
  const failpoint = () => {
    if (mode === 'mid' && sql.includes('INSERT INTO stock_movements') && ++movementInserts === 2)
      killSelf();
    if (mode === 'mid' && sql.includes('INSERT INTO quarantine_lots') && ++lotInserts === 2)
      killSelf();
    if (mode === 'before-commit' && sql.includes('INSERT INTO outbox_events')) killSelf();
  };
  const run = st.run.bind(st);
  st.run = ((...a: Parameters<typeof run>) => {
    failpoint();
    return run(...a);
  }) as typeof st.run;
  return st;
}) as typeof db.prepare;

const ctx = { actor: JSON.parse(actorJson!), now: new Date('2026-10-21T05:00:00Z') };
try {
  if (op === 'sale') {
    const sale = new SalesService(db, new ClockGuard(db)).complete(ctx, JSON.parse(inputJson!));
    if (mode === 'after-commit') killSelf();
    process.stdout.write(
      JSON.stringify({ ok: true, receiptNo: sale.receiptNo, already: sale.alreadyCompleted }),
    );
  } else if (op === 'return') {
    const clock = new ClockGuard(db);
    const service = new ReturnsService(db, clock, new AuthService(db, { now: () => ctx.now }));
    void service.complete(ctx, JSON.parse(inputJson!)).then(
      (r) => {
        if (mode === 'after-commit') killSelf();
        process.stdout.write(
          JSON.stringify({ ok: true, returnNo: r.returnNo, already: r.alreadyCompleted }),
        );
      },
      (error: unknown) =>
        process.stdout.write(
          JSON.stringify({
            ok: false,
            code: error instanceof AppError ? error.code : String(error),
          }),
        ),
    );
  } else if (op === 'sync') {
    const engine = new SyncEngine(db, {
      secrets: new InsecureDevSecretStore(),
      appVersion: '0.1.0-test',
      allowInsecureHttp: true,
      fetch: async (url, init) => {
        if (mode === 'kill-before-send') killSelf();
        const res = await fetch(url, init);
        if (mode === 'kill-after-response' && url.endsWith('/batches') && res.ok) {
          await res.clone().text();
          killSelf();
        }
        return res;
      },
    });
    void engine.syncNow().then(() => {
      const st = engine.status();
      process.stdout.write(
        JSON.stringify({
          ok: true,
          acked: st.ackedSeq,
          pending: st.pendingEvents,
          phase: st.phase,
        }),
      );
    });
  } else if (op === 'print') {
    const driver = new SimulatedPrinterDriver();
    driver.print = () => {
      if (mode === 'kill-in-driver') killSelf();
      return Promise.resolve({ ok: true });
    };
    const service = new PrintService(db, driver);
    void service.printJob(ctx.actor.id, JSON.parse(inputJson!).jobId).then((job) => {
      process.stdout.write(JSON.stringify({ ok: true, status: job.status }));
    });
  } else {
    const drafts = new DraftService(db, new CatalogService(db, () => '2026-10-21'));
    drafts.save(ctx, JSON.parse(inputJson!));
    if (mode === 'after-commit') killSelf();
    process.stdout.write(JSON.stringify({ ok: true }));
  }
} catch (error) {
  process.stdout.write(
    JSON.stringify({ ok: false, code: error instanceof AppError ? error.code : String(error) }),
  );
}
