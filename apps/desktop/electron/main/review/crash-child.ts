/**
 * Child process for crash-recovery review tests. Runs the REAL PurchasingService against a database
 * file and kills itself with SIGKILL at a chosen point (no cleanup, no rollback, like a power cut
 * or Task Manager "End task").
 *   mode "mid":          killed while writing the 2nd stock movement (inside the transaction)
 *   mode "after-commit": killed immediately after the transaction committed
 */
import { openLocalDatabase } from '../db/sqlite';
import { PurchasingService } from '../services/purchasing';
import { killSelf } from './child-process';

const [dbPath, inputJson, actorJson, mode] = process.argv.slice(2);
const db = openLocalDatabase(dbPath!);
const prepare = db.prepare.bind(db);
let movementInserts = 0;
// Failpoints count statement EXECUTIONS (statements are prepared once and cached).
db.prepare = ((sql: string) => {
  const st = prepare(sql);
  if (mode !== 'mid' || !sql.includes('INSERT INTO stock_movements')) return st;
  const run = st.run.bind(st);
  st.run = ((...a: Parameters<typeof run>) => {
    if (++movementInserts === 2) killSelf();
    return run(...a);
  }) as typeof st.run;
  return st;
}) as typeof db.prepare;

const service = new PurchasingService(db, () => '2026-10-21');
service.post(
  { actor: JSON.parse(actorJson!), now: new Date('2026-10-21T05:00:00Z') },
  JSON.parse(inputJson!),
);
if (mode === 'after-commit') killSelf();
process.stdout.write('completed-normally');
