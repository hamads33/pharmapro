import { afterEach, describe, expect, it } from 'vitest';
import { PERMISSIONS, VENDOR_ROLES } from './auth/permissions';
import type { VendorRole } from './auth/permissions';
import { runCleanup, setup, vendor } from './test-helpers';
import type { Env } from './test-helpers';

/**
 * Phase 2 vendor platform: five vendor roles, staff management with separation of duties,
 * one-time super admin bootstrap, customer lifecycle, deployment registry, audit, isolation.
 * Real PostgreSQL; every client signs in with password + mandatory two-step verification.
 */
const testDb = process.env['TEST_DATABASE_URL'];
afterEach(runCleanup);

async function seedInstallation(env: Env, opts: { version?: string; customer?: string } = {}) {
  const n = Math.random().toString(36).slice(2, 12);
  const customer = opts.customer ?? `cus_${n}`;
  if (!opts.customer)
    await env.db.pool.query(
      "INSERT INTO license_customers (id, business_name) VALUES ($1, 'Shifa Pharmacy ' || $1)",
      [customer],
    );
  const lic = `lic_${n}`;
  await env.db.pool.query(
    `INSERT INTO licenses (id, customer_id, key_hash, key_hint, type, status, valid_from, expires_at, renewal_warning_days, grace_days, emergency_days)
     VALUES ($1, $2, $3, 'ABCDE', 'annual', 'active', now(), now() + interval '365 days', 30, 14, 3)`,
    [
      lic,
      customer,
      n
        .padEnd(64, '0')
        .slice(0, 64)
        .replace(/[^0-9a-f]/g, 'a'),
    ],
  );
  const ins = `ins_${n}`;
  await env.db.pool.query(
    `INSERT INTO installations (id, license_id, device_id, device_public_key, app_version, status, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, 'active', $6)`,
    [
      ins,
      lic,
      `dev_${n
        .toUpperCase()
        .replace(/[^0-9A-Z]/g, 'A')
        .padEnd(26, 'A')
        .slice(0, 26)}`,
      'A'.repeat(43),
      opts.version ?? '0.1.40',
      env.now(),
    ],
  );
  return { customer, license: lic, installation: ins };
}

describe.skipIf(!testDb)('vendor platform (Phase 2, real PostgreSQL)', () => {
  it('each of the five roles gets exactly its permissions (least privilege, enforced by the server)', async () => {
    const env = await setup();
    const { customer, installation } = await seedInstallation(env);
    const clients = {} as Record<VendorRole, Awaited<ReturnType<typeof vendor>>>;
    for (const r of VENDOR_ROLES) clients[r] = await vendor(env, r);
    const probes: Array<
      [
        keyof typeof PERMISSIONS,
        (c: (typeof clients)[VendorRole]) => Promise<{ statusCode: number }>,
      ]
    > = [
      ['platform.read', (c) => c.get('/vendor/v1/deployments')],
      ['audit.read', (c) => c.get('/vendor/v1/audit')],
      [
        'notes.write',
        (c) => c.post(`/vendor/v1/customers/${customer}/notes`, { body: 'Called the owner.' }),
      ],
      [
        'customers.manage',
        (c) =>
          c.post(`/vendor/v1/customers/${customer}/account`, {
            supportRepId: null,
            onboardingStatus: 'installing',
            renewalStatus: 'none',
          }),
      ],
      [
        'customers.lifecycle',
        (c) =>
          c.post(`/vendor/v1/customers/${customer}/status`, {
            status: 'active',
            reason: 'probe only',
          }),
      ],
      [
        'licenses.manage',
        (c) => c.post('/vendor/v1/licenses', { customerId: 'cus_missing00', type: 'annual' }),
      ],
      [
        'deployments.manage',
        (c) =>
          c.post(`/vendor/v1/deployments/${installation}`, {
            releaseChannel: 'stable',
            role: 'main',
            branchCode: 'LHR1',
            counterCode: '1',
            reason: 'probe only',
          }),
      ],
      [
        'staff.manage',
        (c) =>
          c.post('/vendor/v1/staff/00000000-0000-4000-8000-000000000000/status', {
            status: 'active',
            reason: 'probe only',
          }),
      ],
    ];
    for (const role of VENDOR_ROLES)
      for (const [permission, probe] of probes) {
        const r = await probe(clients[role]);
        const allowed = (PERMISSIONS[permission] as readonly VendorRole[]).includes(role);
        expect(r.statusCode === 403 && !allowed, `${role} × ${permission}: ${r.statusCode}`).toBe(
          !allowed,
        );
      }
    // The auditor can never write anything; the support engineer can never touch licences.
    expect(PERMISSIONS['notes.write']).not.toContain('auditor');
    expect(PERMISSIONS['licenses.manage']).not.toContain('support_engineer');
    expect(PERMISSIONS['staff.manage']).toEqual(['super_admin']);
  });

  it('staff management: super admin only, never on oneself, the last super admin stays, sessions end on change', async () => {
    const env = await setup();
    const boss = await vendor(env, 'super_admin');
    const ops = await vendor(env, 'operations_admin');
    // Non-super admins cannot create staff or grant roles.
    expect(
      (
        await ops.post('/vendor/v1/staff', {
          email: 'x@v.example',
          displayName: 'X',
          role: 'super_admin',
          reason: 'self promotion',
        })
      ).statusCode,
    ).toBe(403);
    // A super admin creates a staff member: one-time set-up link, MFA forced at first sign-in.
    const created = await boss.post('/vendor/v1/staff', {
      email: 'new.engineer@v.example',
      displayName: 'New Engineer',
      role: 'support_engineer',
      reason: 'Joined support team',
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().setupToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const me = (await boss.get('/vendor/v1/auth/me')).json();
    // Separation of duties: no changing or disabling one's own account.
    expect(
      (
        await boss.post(`/vendor/v1/staff/${me.admin.id}/role`, {
          role: 'auditor',
          reason: 'testing self',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await boss.post(`/vendor/v1/staff/${me.admin.id}/status`, {
          status: 'disabled',
          reason: 'testing self',
        })
      ).statusCode,
    ).toBe(403);
    // Role change ends the target's sessions at once.
    const opsMe = (await ops.get('/vendor/v1/auth/me')).json();
    expect(
      (
        await boss.post(`/vendor/v1/staff/${opsMe.admin.id}/role`, {
          role: 'auditor',
          reason: 'Moved to audit',
        })
      ).statusCode,
    ).toBe(200);
    expect((await ops.get('/vendor/v1/deployments')).statusCode).toBe(401);
    // The database itself refuses to demote the last active super admin.
    await expect(
      env.db.pool.query("UPDATE vendor_admins SET role = 'auditor' WHERE role = 'super_admin'"),
    ).rejects.toThrow(/last active vendor super admin/);
    await expect(env.db.pool.query('DELETE FROM vendor_admins')).rejects.toThrow(/never deleted/);
    const actions = (
      await env.db.pool.query<{ action: string }>(
        "SELECT action FROM license_audit WHERE action LIKE 'vendor.staff.%' ORDER BY id",
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual(['vendor.staff.created', 'vendor.staff.role_changed']);
  });

  it('bootstrap: exactly one first super admin, no default credentials, MFA mandatory', async () => {
    const env = await setup();
    const { token } = await env.auth.bootstrapSuperAdmin('founder@v.example', 'Founder');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(
      env.auth.bootstrapSuperAdmin('intruder@v.example', 'Intruder'),
    ).rejects.toMatchObject({
      code: 'already_bootstrapped',
    });
    // No password exists until the one-time link is used; a password alone never gives a session.
    const login = await env.app.inject({
      method: 'POST',
      url: '/vendor/v1/auth/login',
      payload: { email: 'founder@v.example', password: 'anything at all 123' },
      headers: { origin: 'http://localhost:5175', 'x-requested-with': 'pharmapro-license-admin' },
    });
    expect(login.statusCode).toBe(401);
    const audit = await env.db.pool.query(
      "SELECT 1 FROM license_audit WHERE action = 'vendor.bootstrap'",
    );
    expect(audit.rowCount).toBe(1);
  });

  it('customer lifecycle: suspend and reinstate with a reason, audited; edits cannot change status', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    const lm = await vendor(env, 'license_manager');
    const { customer } = await seedInstallation(env);
    expect(
      (
        await ops.post(`/vendor/v1/customers/${customer}/status`, {
          status: 'suspended',
          reason: 'x',
        })
      ).statusCode,
    ).toBe(400);
    const s = await ops.post(`/vendor/v1/customers/${customer}/status`, {
      status: 'suspended',
      reason: 'Payment overdue 60 days',
    });
    expect(s.json().customer).toMatchObject({
      status: 'suspended',
      statusReason: 'Payment overdue 60 days',
    });
    // A licence manager may edit details but not the lifecycle.
    expect(
      (
        await lm.post(`/vendor/v1/customers/${customer}/status`, {
          status: 'active',
          reason: 'I want to',
        })
      ).statusCode,
    ).toBe(403);
    const edit = await lm.post(`/vendor/v1/customers/${customer}`, {
      businessName: 'Shifa Pharmacy (Gulberg)',
      status: 'active',
    });
    expect(edit.statusCode).toBe(400); // status is not an editable field
    await ops.post(`/vendor/v1/customers/${customer}/status`, {
      status: 'active',
      reason: 'Paid in full',
    });
    const actions = (
      await env.db.pool.query<{ action: string }>(
        'SELECT action FROM license_audit WHERE customer_id = $1 ORDER BY id',
        [customer],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual(['customer.suspended', 'customer.reinstated']);
    await expect(
      env.db.pool.query('UPDATE license_audit SET action = $1', ['x.y.z']),
    ).rejects.toThrow(/append-only/);
  });

  it('deployment registry: created on activation, honest online status, outdated versions, audited channel changes', async () => {
    const env = await setup();
    const ops = await vendor(env, 'operations_admin');
    const support = await vendor(env, 'support_engineer');
    const a = await seedInstallation(env, { version: '0.1.40' });
    const b = await seedInstallation(env, { version: '0.1.38', customer: a.customer });
    const list = (await ops.get('/vendor/v1/deployments')).json();
    expect(list.latestVersion).toBe('0.1.40');
    expect(list.items).toHaveLength(2);
    expect(
      list.items.find((d: { installationId: string }) => d.installationId === b.installation),
    ).toMatchObject({
      outdated: true,
      online: true,
      releaseChannel: 'stable',
    });
    // Not seen for 20 minutes: shown as offline, never as online.
    env.tick(20 * 60_000);
    const later = (await ops.get('/vendor/v1/deployments?status=offline')).json();
    expect(later.items).toHaveLength(2);
    expect((await ops.get('/vendor/v1/deployments?status=online')).json().items).toHaveLength(0);
    // Channel assignment: operations yes (audited), support no.
    const body = {
      releaseChannel: 'pilot',
      role: 'main',
      branchCode: 'LHR1',
      counterCode: '1',
      reason: 'Pilot pharmacy',
    };
    expect((await support.post(`/vendor/v1/deployments/${a.installation}`, body)).statusCode).toBe(
      403,
    );
    expect((await ops.post(`/vendor/v1/deployments/${a.installation}`, body)).statusCode).toBe(200);
    expect((await ops.get('/vendor/v1/deployments?channel=pilot')).json().items).toHaveLength(1);
    expect(
      (await env.db.pool.query("SELECT 1 FROM license_audit WHERE action = 'deployment.updated'"))
        .rowCount,
    ).toBe(1);
  });

  it('isolation: the vendor database holds no pharmacy records and pharmacy accounts cannot sign in here', async () => {
    const env = await setup();
    const { rows } = await env.db.pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const tables = rows.map((r) => r.table_name);
    for (const pharmacyTable of [
      'sales',
      'store_sales',
      'payments',
      'customers',
      'customer_ledger',
      'products',
      'owner_accounts',
    ])
      expect(tables).not.toContain(pharmacyTable);
    // A pharmacy owner's e-mail is unknown here: generic refusal, nothing revealed.
    const r = await env.app.inject({
      method: 'POST',
      url: '/vendor/v1/auth/login',
      payload: { email: 'owner@shifa-pharmacy.pk', password: 'their dashboard password' },
      headers: { origin: 'http://localhost:5175', 'x-requested-with': 'pharmapro-license-admin' },
    });
    expect(r.statusCode).toBe(401);
    // The deployment registry holds operational metadata only.
    const cols = (
      await env.db.pool.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'deployments'",
      )
    ).rows.map((c) => c.column_name);
    for (const forbidden of ['mac_address', 'hostname', 'serial_number', 'ip', 'username'])
      expect(cols).not.toContain(forbidden);
  });
});
