import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate';
import { SQLITE_MIGRATIONS } from '../db/migrations';
import { makeBackend, productInput, signInAdmin } from '../test/fixtures';
import type { TestBackend } from '../test/fixtures';

/**
 * M6A: organization → branches → counters, branch-scoped authorization, and the additive,
 * deterministic upgrade of existing single-counter installations (migration 0010).
 */
const NOW = '2026-10-21T05:00:00Z';
const V9 = SQLITE_MIGRATIONS.filter((m) => m.version <= 9);
const V10 = SQLITE_MIGRATIONS.filter((m) => m.version <= 10);

const meta = (t: TestBackend, key: string) =>
  (t.db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string }).value;
const tables = (t: TestBackend) =>
  (
    t.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>
  ).map((r) => r.name);
/** Every row of every table, in a stable order (the "nothing changed" check). */
function dump(t: TestBackend, names: string[]) {
  const out: Record<string, unknown[]> = {};
  for (const n of names) out[n] = t.db.prepare(`SELECT * FROM "${n}" ORDER BY rowid`).all();
  return out;
}

async function addUser(t: TestBackend, username: string, role: 'cashier' | 'admin') {
  return t.ok('createUser', {
    username,
    displayName: `User ${username}`,
    role,
    password: 'user-pass-1',
    confirmPassword: 'user-pass-1',
  });
}
async function signInAs(t: TestBackend, username: string, password = 'user-pass-1') {
  await t.ok('signOut');
  return t.call('signIn', { username, password });
}

/** A v9 (M5) pharmacy with real history: users, stock, a sale, a return, a profile. */
async function v9Pharmacy() {
  const t = makeBackend(NOW, V9);
  await signInAdmin(t);
  await t.ok('savePharmacyProfile', {
    name: 'Shifa Pharmacy',
    address1: 'Main Boulevard',
    address2: 'Lahore',
    phone: '042-1234567',
    licenceNo: 'DSL-1',
    footer: 'Thank you',
  });
  await addUser(t, 'cash1', 'cashier');
  const product = productInput();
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
  const sale = await t.ok('completeSale', {
    saleId: randomUUID(),
    lines: [
      { productId: product.id, unitId: product.unitIds.strip, quantity: 2, unitPricePaisa: 3_200 },
    ],
    payment: { method: 'cash', tenderedPaisa: 10_000 },
    expectedTotalPaisa: 6_400,
  });
  const [line] = (await t.ok('getSaleForReturn', { saleId: sale.id })).lines;
  await t.ok('completeReturn', {
    returnId: randomUUID(),
    saleId: sale.id,
    kind: 'refund',
    reason: 'changed_mind',
    reasonNote: 'Not needed',
    lines: [
      {
        saleItemId: line!.saleItemId,
        quantity: 1,
        condition: 'sealed_intact',
        stockAction: 'quarantine',
      },
    ],
    expectedRefundPaisa: 3_200,
    authorization: { mode: 'self' },
    confirmed: true,
  });
  return { t, product, sale };
}

describe('M6A migration 0010: existing single-counter installations', () => {
  it('adds the organization model without changing a single existing row (sales, stock, returns, receipts, journal)', async () => {
    const { t, product, sale } = await v9Pharmacy();
    const before = tables(t);
    const rowsBefore = dump(
      t,
      before.filter((n) => n !== 'app_meta' && n !== 'schema_migrations'),
    );
    const metaBefore = t.db.prepare('SELECT * FROM app_meta ORDER BY key').all();
    const journalMax = (
      t.db.prepare('SELECT max(seq) AS s FROM sync_journal').get() as { s: number }
    ).s;

    expect(migrate(t.db, V10)).toMatchObject({ fromVersion: 9, toVersion: 10 });

    // Additive only: every old table still exists with identical rows.
    expect(tables(t)).toEqual(
      [...before, 'counters', 'organizations', 'branches', 'user_branch_roles'].sort(),
    );
    expect(dump(t, Object.keys(rowsBefore))).toEqual(rowsBefore);
    // app_meta: old keys untouched, one marker added.
    expect(
      t.db
        .prepare("SELECT * FROM app_meta WHERE key <> 'organization_model_version' ORDER BY key")
        .all(),
    ).toEqual(metaBefore);
    expect(meta(t, 'organization_model_version')).toBe('1');
    // Nothing new is queued for the cloud: the sync protocol is unchanged in M6A.
    expect((t.db.prepare('SELECT max(seq) AS s FROM sync_journal').get() as { s: number }).s).toBe(
      journalMax,
    );

    // Deterministic identities from the installation id; receipts keep their meaning.
    const iid = meta(t, 'installation_id');
    const org = await t.ok('getOrganization');
    expect(org).toMatchObject({
      organization: { id: `org_${iid}`, name: 'Shifa Pharmacy' },
      localBranchId: `br_${iid}`,
      localCounterId: `ctr_${iid}`,
      branches: [
        {
          code: meta(t, 'receipt_prefix'),
          name: 'Shifa Pharmacy',
          isLocal: true,
          status: 'active',
        },
      ],
      counters: [{ code: '1', kind: 'main', status: 'active', isLocal: true }],
      access: { role: 'org_admin' },
    });
    expect(sale.receiptNo.startsWith(`${org.branches[0]!.code}-`)).toBe(true);

    // The existing cashier keeps working, at this branch, and the next sale continues the
    // same receipt sequence.
    const cash1 = t.db.prepare("SELECT id FROM users WHERE username = 'cash1'").get() as {
      id: string;
    };
    expect(t.db.prepare('SELECT user_id, role FROM user_branch_roles').all()).toEqual([
      { user_id: cash1.id, role: 'cashier' },
    ]);
    expect((await signInAs(t, 'cash1')).ok).toBe(true);
    const next = await t.ok('completeSale', {
      saleId: randomUUID(),
      lines: [
        { productId: product.id, unitId: product.unitIds.tab, quantity: 1, unitPricePaisa: 350 },
      ],
      payment: { method: 'cash', tenderedPaisa: 350 },
      expectedTotalPaisa: 350,
    });
    expect(next.receiptNo).toBe(
      sale.receiptNo.replace(/\d+$/, (d) => String(Number(d) + 1).padStart(d.length, '0')),
    );
  });

  it('is atomic: if it cannot complete, the database stays at v9 with nothing half-created', async () => {
    const { t } = await v9Pharmacy();
    // An installation whose receipt prefix is missing cannot get a branch code: the migration
    // must refuse as a whole (the runner applies each migration in one transaction).
    t.db.exec("DELETE FROM app_meta WHERE key = 'receipt_prefix'");
    const before = tables(t);
    expect(() => migrate(t.db, SQLITE_MIGRATIONS)).toThrow();
    expect(tables(t)).toEqual(before);
    expect(
      (t.db.prepare('SELECT max(version) AS v FROM schema_migrations').get() as { v: number }).v,
    ).toBe(9);
  });

  it('a fresh installation gets the same model, with its first administrator as organization admin', async () => {
    const t = makeBackend(NOW);
    await signInAdmin(t);
    const org = await t.ok('getOrganization');
    expect(org.organization.name).toBe('My pharmacy');
    expect(org.branches).toHaveLength(1);
    expect(org.counters).toEqual([expect.objectContaining({ kind: 'main', isLocal: true })]);
    expect(org.access.permissions).toContain('branch.create');
  });
});

describe('M6A identity invariants (database-enforced)', () => {
  let t: TestBackend;
  beforeEach(async () => {
    t = makeBackend(NOW);
    await signInAdmin(t);
  });

  it('ids, codes and the local branch/counter are immutable; nothing is ever deleted', () => {
    const exec = (sql: string) => () => t.db.exec(sql);
    expect(exec("UPDATE branches SET code = 'ZZ'")).toThrow(/immutable/);
    expect(exec("UPDATE branches SET id = 'br_other1'")).toThrow(/immutable/);
    expect(exec("UPDATE counters SET kind = 'client'")).toThrow(/immutable/);
    expect(exec('DELETE FROM branches')).toThrow(/never deleted/);
    expect(exec('DELETE FROM counters')).toThrow(/never deleted/);
    expect(exec('DELETE FROM organizations')).toThrow(/never deleted/);
    expect(exec("UPDATE branches SET status = 'inactive' WHERE is_local = 1")).toThrow(/CHECK/);
    expect(
      exec(
        "INSERT INTO organizations (id, name, created_at, updated_at) VALUES ('org_second', 'X', 'x', 'x')",
      ),
    ).toThrow(/UNIQUE/);
  });

  it('a revoked counter stays revoked, and the main counter cannot be revoked', async () => {
    let org = await t.ok('createCounter', { code: '2', name: 'Counter 2' });
    const c2 = org.counters.find((c) => c.code === '2')!;
    expect(c2).toMatchObject({ kind: 'client', status: 'pending', isLocal: false });
    org = await t.ok('revokeCounter', { counterId: c2.id, reason: 'PC stolen' });
    expect(org.counters.find((c) => c.id === c2.id)!.status).toBe('revoked');
    expect(() => t.db.exec(`UPDATE counters SET status = 'active' WHERE id = '${c2.id}'`)).toThrow(
      /cannot be reactivated/,
    );
    const main = org.counters.find((c) => c.kind === 'main')!;
    const r = await t.call('revokeCounter', { counterId: main.id, reason: 'test' });
    expect(r.ok === false && r.error.code).toBe('CONFLICT');
    // A second "main" counter for the branch is impossible (one authoritative engine host).
    expect(() =>
      t.db.exec(
        `INSERT INTO counters (id, branch_id, code, name, kind, status, is_local, created_at, updated_at)
         VALUES ('ctr_second1', '${main.branchId}', '9', 'X', 'main', 'pending', 0, 'x', 'x')`,
      ),
    ).toThrow(/UNIQUE/);
  });

  it('this computer’s own branch cannot be deactivated; a registered remote branch can', async () => {
    let org = await t.ok('createBranch', { code: 'gul', name: 'Gulberg' });
    const remote = org.branches.find((b) => b.code === 'GUL')!;
    expect(remote).toMatchObject({ isLocal: false, status: 'active' });
    org = await t.ok('setBranchActive', { branchId: remote.id, active: false });
    expect(org.branches.find((b) => b.id === remote.id)!.status).toBe('inactive');
    const r = await t.call('setBranchActive', { branchId: org.localBranchId, active: false });
    expect(r.ok === false && r.error.code).toBe('CONFLICT');
    const dup = await t.call('createBranch', { code: 'GUL', name: 'Another' });
    expect(dup.ok === false && dup.error.fieldErrors).toMatchObject({ code: expect.any(String) });
  });
});

describe('M6A branch-scoped authorization', () => {
  let t: TestBackend;
  let local: string;
  let remote: string;
  const userId = (name: string) =>
    (t.db.prepare('SELECT id FROM users WHERE username = ?').get(name) as { id: string }).id;
  beforeEach(async () => {
    t = makeBackend(NOW);
    await signInAdmin(t);
    await addUser(t, 'cash1', 'cashier');
    await addUser(t, 'mgr1', 'cashier');
    await addUser(t, 'away1', 'cashier');
    const org = await t.ok('createBranch', { code: 'DHA', name: 'DHA' });
    local = org.localBranchId;
    remote = org.branches.find((b) => b.code === 'DHA')!.id;
    await t.ok('setUserBranchRole', {
      userId: userId('mgr1'),
      branchId: local,
      role: 'branch_manager',
    });
    // away1 works only at the other branch.
    await t.ok('setUserBranchRole', { userId: userId('away1'), branchId: remote, role: 'cashier' });
    await t.ok('setUserBranchRole', { userId: userId('away1'), branchId: local, role: null });
  });

  it('staff can sign in only where they are authorised; the refusal is audited', async () => {
    expect((await signInAs(t, 'cash1')).ok).toBe(true);
    const away = await signInAs(t, 'away1');
    expect(away.ok === false && away.error.code).toBe('FORBIDDEN');
    expect(
      t.db.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'auth.branch_denied'").get(),
    ).toEqual({ n: 1 });
  });

  it('a cashier cannot manage anything; the denial is audited even though nothing changed', async () => {
    await signInAs(t, 'cash1');
    const org = await t.ok('getOrganization');
    expect(org.access).toMatchObject({
      role: 'cashier',
      permissions: ['branch.view', 'sales.sell'],
    });
    for (const [method, input] of [
      ['createBranch', { code: 'XX', name: 'X' }],
      ['createCounter', { code: '3', name: 'C3' }],
      ['renameBranch', { branchId: local, name: 'Hijacked' }],
      ['setUserBranchRole', { userId: userId('away1'), branchId: local, role: 'cashier' }],
      ['renameOrganization', { name: 'Hijacked' }],
    ] as const) {
      const r = await t.call(method, input as never);
      expect(r.ok === false && r.error.code, method).toBe('FORBIDDEN');
    }
    expect(
      t.db
        .prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'auth.authorization_failed'")
        .get(),
    ).toEqual({ n: 5 });
  });

  it('a branch manager manages their branch and its cashiers, but cannot create branches, appoint managers or touch other branches', async () => {
    await signInAs(t, 'mgr1');
    let org = await t.ok('getOrganization');
    // Only authorised branches are visible.
    expect(org.branches.map((b) => b.id)).toEqual([local]);
    org = await t.ok('createCounter', { code: '2', name: 'Counter 2' });
    expect(org.counters).toHaveLength(2);
    await t.ok('renameBranch', { branchId: local, name: 'Shifa Main' });
    await t.ok('setUserBranchRole', { userId: userId('away1'), branchId: local, role: 'cashier' });
    const denied = [
      await t.call('createBranch', { code: 'XX', name: 'X' }),
      await t.call('setUserBranchRole', {
        userId: userId('cash1'),
        branchId: local,
        role: 'branch_manager',
      }),
      await t.call('setUserBranchRole', { userId: userId('away1'), branchId: remote, role: null }),
      await t.call('renameBranch', { branchId: remote, name: 'Mine now' }),
    ];
    for (const r of denied) expect(r.ok === false && r.error.code).toBe('FORBIDDEN');
    // A manager cannot demote themselves' peers who are managers either (needs an admin).
    expect(
      (
        await t.call('setUserBranchRole', {
          userId: userId('mgr1'),
          branchId: local,
          role: 'cashier',
        })
      ).ok,
    ).toBe(false);
  });

  it('administrators are authorised everywhere and get no branch rows; removing a role ends access', async () => {
    const admin = userId('owner');
    const r = await t.call('setUserBranchRole', {
      userId: admin,
      branchId: remote,
      role: 'cashier',
    });
    expect(r.ok === false && r.error.code).toBe('CONFLICT');
    await t.ok('setUserBranchRole', { userId: userId('cash1'), branchId: local, role: null });
    const after = await signInAs(t, 'cash1');
    expect(after.ok === false && after.error.code).toBe('FORBIDDEN');
    expect(
      t.db
        .prepare(
          "SELECT summary FROM audit_log WHERE action = 'staff.branch_role_changed' ORDER BY id DESC LIMIT 1",
        )
        .get(),
    ).toEqual({ summary: expect.stringMatching(/"cash1" at branch .*: cashier → no access/) });
  });

  it('new staff are authorised at this branch only', async () => {
    const u = await addUser(t, 'new1', 'cashier');
    expect(
      t.db.prepare('SELECT branch_id, role FROM user_branch_roles WHERE user_id = ?').all(u.id),
    ).toEqual([{ branch_id: local, role: 'cashier' }]);
  });
});
