/**
 * Child process for crash-recovery review tests. Runs the REAL PurchasingService against a database
 * file and kills itself with SIGKILL at a chosen point (no cleanup, no rollback, like a power cut
 * or Task Manager "End task").
 *   mode "mid":          killed while writing the 2nd stock movement (inside the transaction)
 *   mode "after-commit": killed immediately after the transaction committed
 */
import { openLocalDatabase } from '../db/sqlite';
import { PurchasingService } from '../services/purchasing';

const [dbPath, inputJson, actorJson, mode] = process.argv.slice(2);
const db = openLocalDatabase(dbPath!);
const prepare = db.prepare.bind(db);
let movementInserts = 0;
db.prepare = ((sql: string) => {
  if (mode === 'mid' && sql.includes('INSERT INTO stock_movements') && ++movementInserts === 2) {
    process.kill(process.pid, 'SIGKILL');
  }
  return prepare(sql);
}) as typeof db.prepare;

const service = new PurchasingService(db, () => '2026-10-21');
service.post(
  { actor: JSON.parse(actorJson!), now: new Date('2026-10-21T05:00:00Z') },
  JSON.parse(inputJson!),
);
if (mode === 'after-commit') process.kill(process.pid, 'SIGKILL');
process.stdout.write('completed-normally');
