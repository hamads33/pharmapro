/**
 * The backup copy and its checks (OPS-01). Self-contained on purpose: it is serialised and run in
 * a worker thread (its own SQLite connection) so checkout keeps writing while a backup is taken,
 * and it is also called directly for the pre-upgrade copy at startup. It may only use the
 * `req` function it is given — no imports — because worker code cannot see this module's scope.
 *
 * How the copy stays consistent: `VACUUM INTO` runs inside one read transaction of a read-only
 * connection. In WAL mode that sees exactly the committed state at that moment (including pages
 * still in the -wal file) while the checkout connection keeps committing. A raw file copy would
 * miss the WAL or catch a half-written page; this never does.
 *
 * Secrets: the copy has the cloud sync credential removed (it is protected for one Windows user
 * and useless elsewhere; after a restore the computer is paired again), with secure_delete and a
 * VACUUM so the removed bytes are not left in free pages. Staff password hashes (scrypt) stay:
 * they are needed to sign in after a restore and are not plaintext.
 */
export interface SnapshotInput {
  /** create: copy `source` to `target` and inspect it. inspect: check an existing file. */
  mode: 'create' | 'inspect';
  source?: string;
  target: string;
}

export interface SnapshotSummary {
  schemaVersion: number;
  installationId: string | null;
  ackedSeq: number;
  latestSeq: number;
  users: number;
  activeAdmins: number;
  products: number;
  batches: number;
  sales: number;
  salesTotalPaisa: number;
  paymentsPaisa: number;
  returns: number;
  refundsPaisa: number;
  movements: number;
  stockOnHandBase: number;
  lastReceiptNo: string | null;
  lastSaleAt: string | null;
}

export interface SnapshotResult {
  ok: boolean;
  sizeBytes: number;
  sha256: string;
  integrity: string[];
  problems: string[];
  credentialRemoved: boolean;
  summary: SnapshotSummary | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Req = (id: string) => any;

export function snapshotJob(req: Req, input: SnapshotInput): SnapshotResult {
  const { DatabaseSync } = req('node:sqlite');
  const { createHash } = req('node:crypto');
  const fs = req('node:fs');
  let credentialRemoved = false;

  if (input.mode === 'create') {
    if (!input.source) throw new Error('source required');
    const src = new DatabaseSync(input.source, { readOnly: true });
    try {
      src.exec('PRAGMA busy_timeout = 10000');
      src.exec("VACUUM INTO '" + input.target.split("'").join("''") + "'");
    } finally {
      src.close();
    }
    const copy = new DatabaseSync(input.target);
    try {
      copy.exec('PRAGMA secure_delete = ON');
      const cols = copy.prepare("SELECT name FROM pragma_table_info('sync_state')").all();
      const names = cols.map((c: { name: string }) => c.name);
      if (names.includes('credential')) {
        copy.exec('UPDATE sync_state SET credential = NULL, pending_credential = NULL');
        credentialRemoved = true;
      }
      if (names.includes('rewind_to')) copy.exec('UPDATE sync_state SET rewind_to = NULL');
      // The stored backup-encryption key (DPAPI-protected) never travels in a copy either.
      const bcols = copy
        .prepare("SELECT name FROM pragma_table_info('backup_settings')")
        .all()
        .map((c: { name: string }) => c.name);
      if (bcols.includes('encryption_key'))
        copy.exec('UPDATE backup_settings SET encryption_key = NULL');
      // A standalone file: no -wal/-shm companions to lose when it is copied around.
      copy.exec('PRAGMA journal_mode = DELETE');
      copy.exec('VACUUM');
    } finally {
      copy.close();
    }
  }

  const sizeBytes: number = fs.statSync(input.target).size;
  const hash = createHash('sha256');
  const fd = fs.openSync(input.target, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  const sha256: string = hash.digest('hex');

  const integrity: string[] = [];
  const problems: string[] = [];
  let summary: SnapshotSummary | null = null;
  let db;
  try {
    db = new DatabaseSync(input.target, { readOnly: true });
  } catch (e) {
    return {
      ok: false,
      sizeBytes,
      sha256,
      integrity: ['The file is not a readable SQLite database: ' + String((e as Error).message)],
      problems,
      credentialRemoved,
      summary,
    };
  }
  try {
    try {
      for (const r of db.prepare('PRAGMA integrity_check').all())
        integrity.push(String(Object.values(r)[0]));
    } catch (e) {
      integrity.push('integrity check failed: ' + String((e as Error).message));
    }
    if (integrity.length === 1 && integrity[0] === 'ok') {
      const fk = db.prepare('PRAGMA foreign_key_check').all();
      if (fk.length > 0) problems.push(fk.length + ' broken references between records');
      const has = (t: string) =>
        !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
      const num = (sql: string): number => {
        const row = db.prepare(sql).get();
        return row ? Number(Object.values(row)[0] ?? 0) : 0;
      };
      const str = (sql: string): string | null => {
        const row = db.prepare(sql).get();
        return row ? ((Object.values(row)[0] as string | null) ?? null) : null;
      };
      const required = [
        'schema_migrations',
        'users',
        'products',
        'stock_batches',
        'stock_movements',
      ];
      for (const t of required) if (!has(t)) problems.push('Missing table ' + t);
      if (problems.length === 0) {
        const sync = has('sync_state');
        const salesT = has('sales');
        const returnsT = has('returns');
        summary = {
          schemaVersion: num('SELECT coalesce(max(version), 0) FROM schema_migrations'),
          installationId: sync ? str('SELECT installation_id FROM sync_state WHERE id = 1') : null,
          ackedSeq: sync ? num('SELECT acked_seq FROM sync_state WHERE id = 1') : 0,
          latestSeq: num(
            "SELECT coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'sync_journal'), 0)",
          ),
          users: num('SELECT count(*) FROM users'),
          activeAdmins: num("SELECT count(*) FROM users WHERE role = 'admin' AND is_active = 1"),
          products: num('SELECT count(*) FROM products'),
          batches: num('SELECT count(*) FROM stock_batches'),
          sales: salesT ? num('SELECT count(*) FROM sales') : 0,
          salesTotalPaisa: salesT ? num('SELECT coalesce(sum(total_paisa), 0) FROM sales') : 0,
          paymentsPaisa: salesT ? num('SELECT coalesce(sum(amount_paisa), 0) FROM payments') : 0,
          returns: returnsT ? num('SELECT count(*) FROM returns') : 0,
          refundsPaisa: returnsT ? num('SELECT coalesce(sum(amount_paisa), 0) FROM refunds') : 0,
          movements: num('SELECT count(*) FROM stock_movements'),
          stockOnHandBase: num('SELECT coalesce(sum(quantity_base), 0) FROM stock_balances'),
          lastReceiptNo: salesT
            ? str('SELECT receipt_no FROM sales ORDER BY receipt_seq DESC LIMIT 1')
            : null,
          lastSaleAt: salesT ? str('SELECT max(completed_at) FROM sales') : null,
        };
        // Ledger reconciliation inside the copy: stock projection = movements; sale = payment.
        const stockOff = num(
          `SELECT count(*) FROM stock_batches b LEFT JOIN stock_balances s ON s.batch_id = b.id
            WHERE coalesce(s.quantity_base, 0) <>
                  coalesce((SELECT sum(quantity_base) FROM stock_movements m WHERE m.batch_id = b.id), 0)`,
        );
        if (stockOff > 0)
          problems.push(stockOff + ' batches whose stock does not match the movements');
        if (salesT) {
          const saleOff = num(
            `SELECT count(*) FROM sales s
              WHERE s.total_paisa <> coalesce((SELECT sum(amount_paisa) FROM payments p WHERE p.sale_id = s.id), 0)`,
          );
          if (saleOff > 0) problems.push(saleOff + ' sales whose payments do not equal the total');
        }
        if (returnsT) {
          const refundOff = num(
            `SELECT count(*) FROM returns r
              WHERE r.refund_paisa <> coalesce((SELECT sum(amount_paisa) FROM refunds f WHERE f.return_id = r.id), 0)`,
          );
          if (refundOff > 0) problems.push(refundOff + ' returns whose refund record differs');
        }
      }
    }
  } finally {
    db.close();
  }
  return {
    ok: integrity.length === 1 && integrity[0] === 'ok' && problems.length === 0,
    sizeBytes,
    sha256,
    integrity,
    problems,
    credentialRemoved,
    summary,
  };
}
