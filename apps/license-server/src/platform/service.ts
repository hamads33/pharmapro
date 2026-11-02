import type pg from 'pg';
import type { Pool } from '../db/pool';
import { inTransaction } from '../db/tx';
import { VENDOR_ROLES } from '../auth/permissions';
import type { VendorRole } from '../auth/permissions';
import { LicenseError } from '../licensing/service';

/**
 * Vendor platform administration (Phase 2): staff, customer organisation lifecycle and the
 * deployment registry. Callers (routes) check the permission first; this service enforces the
 * rules that hold whoever calls it (separation of duties, last super admin, reasons) and writes
 * the append-only audit in the same transaction as every change.
 */
export interface VendorActor {
  adminId: string;
  role: VendorRole;
}

/** A device counts as online only if seen within this window; the registry never stores "online". */
export const ONLINE_WINDOW_MS = 15 * 60_000;

export const CHANNELS = ['development', 'qa', 'pilot', 'stable'] as const;
export type ReleaseChannel = (typeof CHANNELS)[number];

async function audit(
  c: pg.PoolClient,
  actor: VendorActor | null,
  action: string,
  customerId: string | null,
  details: Record<string, unknown>,
) {
  await c.query(
    `INSERT INTO license_audit (actor, admin_id, action, customer_id, details) VALUES ($1, $2, $3, $4, $5)`,
    [
      actor ? 'vendor' : 'system',
      actor?.adminId ?? null,
      action,
      customerId,
      JSON.stringify(details),
    ],
  );
}

/** Compare dotted numeric versions ("0.1.12" > "0.1.9"); unknown parts sort lowest. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10));
  const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i]! : -1;
    const y = Number.isFinite(pb[i]) ? pb[i]! : -1;
    if (x !== y) return x - y;
  }
  return 0;
}

export class PlatformService {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- staff --------------------------------------------------------------------------------

  async listStaff() {
    const { rows } = await this.pool.query(
      `SELECT id, email, display_name, role, status, mfa_enabled_at, created_at,
              (SELECT max(created_at) FROM vendor_sessions s WHERE s.admin_id = a.id) AS last_sign_in
         FROM vendor_admins a ORDER BY status, role, display_name`,
    );
    return rows.map((r) => ({
      id: r.id as string,
      email: r.email as string,
      displayName: r.display_name as string,
      role: r.role as VendorRole,
      status: r.status as 'active' | 'disabled',
      mfaEnabled: r.mfa_enabled_at !== null,
      createdAt: (r.created_at as Date).toISOString(),
      lastSignInAt: r.last_sign_in ? (r.last_sign_in as Date).toISOString() : null,
    }));
  }

  /** Creates a staff account (no password yet); returns its id. The caller issues a set-up link. */
  async createStaff(
    actor: VendorActor,
    input: { email: string; displayName: string; role: VendorRole; reason: string },
  ) {
    this.superOnly(actor);
    return inTransaction(this.pool, async (c) => {
      const email = input.email.trim().toLowerCase();
      if ((await c.query('SELECT 1 FROM vendor_admins WHERE email = $1', [email])).rowCount)
        throw new LicenseError(409, 'exists', 'A staff account with this e-mail already exists.');
      const { rows } = await c.query<{ id: string }>(
        'INSERT INTO vendor_admins (email, display_name, role) VALUES ($1, $2, $3) RETURNING id',
        [email, input.displayName.trim(), input.role],
      );
      await audit(c, actor, 'vendor.staff.created', null, {
        staffId: rows[0]!.id,
        email,
        role: input.role,
        reason: input.reason,
      });
      return rows[0]!.id;
    });
  }

  async changeRole(actor: VendorActor, staffId: string, role: VendorRole, reason: string) {
    this.superOnly(actor);
    if (staffId === actor.adminId)
      throw new LicenseError(
        403,
        'separation_of_duties',
        'You cannot change your own role. Ask another Super Admin.',
      );
    if (!VENDOR_ROLES.includes(role))
      throw new LicenseError(400, 'invalid_request', 'Unknown role.');
    return inTransaction(this.pool, async (c) => {
      const before = (
        await c.query<{ role: VendorRole; email: string }>(
          'SELECT role, email FROM vendor_admins WHERE id = $1 FOR UPDATE',
          [staffId],
        )
      ).rows[0];
      if (!before) throw new LicenseError(404, 'not_found', 'Staff account not found.');
      try {
        await c.query('UPDATE vendor_admins SET role = $2 WHERE id = $1', [staffId, role]);
      } catch (e) {
        throw this.lastSuper(e);
      }
      // A new role takes effect on the next sign-in: end current sessions now.
      await c.query(
        'UPDATE vendor_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL',
        [staffId],
      );
      await audit(
        c,
        actor,
        role === 'super_admin' ? 'vendor.staff.granted_super_admin' : 'vendor.staff.role_changed',
        null,
        {
          staffId,
          email: before.email,
          from: before.role,
          to: role,
          reason,
        },
      );
    });
  }

  async setStaffStatus(
    actor: VendorActor,
    staffId: string,
    status: 'active' | 'disabled',
    reason: string,
  ) {
    this.superOnly(actor);
    if (staffId === actor.adminId)
      throw new LicenseError(
        403,
        'separation_of_duties',
        'You cannot disable or enable your own account.',
      );
    return inTransaction(this.pool, async (c) => {
      const before = (
        await c.query<{ email: string; status: string }>(
          'SELECT email, status FROM vendor_admins WHERE id = $1 FOR UPDATE',
          [staffId],
        )
      ).rows[0];
      if (!before) throw new LicenseError(404, 'not_found', 'Staff account not found.');
      try {
        await c.query('UPDATE vendor_admins SET status = $2 WHERE id = $1', [staffId, status]);
      } catch (e) {
        throw this.lastSuper(e);
      }
      if (status === 'disabled')
        await c.query(
          'UPDATE vendor_sessions SET revoked_at = now() WHERE admin_id = $1 AND revoked_at IS NULL',
          [staffId],
        );
      await audit(
        c,
        actor,
        status === 'disabled' ? 'vendor.staff.disabled' : 'vendor.staff.enabled',
        null,
        {
          staffId,
          email: before.email,
          reason,
        },
      );
    });
  }

  private superOnly(actor: VendorActor) {
    if (actor.role !== 'super_admin')
      throw new LicenseError(403, 'forbidden', 'Only a Vendor Super Admin can manage staff.');
  }
  private lastSuper(e: unknown) {
    if (e instanceof Error && /last active vendor super admin/.test(e.message))
      return new LicenseError(409, 'last_super_admin', 'The last active Super Admin must stay.');
    return e;
  }

  // ---- customer organisations -----------------------------------------------------------------

  async setCustomerStatus(
    actor: VendorActor,
    customerId: string,
    status: 'active' | 'suspended' | 'archived',
    reason: string,
  ) {
    return inTransaction(this.pool, async (c) => {
      const before = (
        await c.query<{ status: string }>(
          'SELECT status FROM license_customers WHERE id = $1 FOR UPDATE',
          [customerId],
        )
      ).rows[0];
      if (!before) throw new LicenseError(404, 'not_found', 'Customer not found.');
      if (before.status === status) return;
      await c.query(
        'UPDATE license_customers SET status = $2, status_reason = $3, updated_at = now() WHERE id = $1',
        [customerId, status, reason],
      );
      await audit(c, actor, `customer.${status === 'active' ? 'reinstated' : status}`, customerId, {
        from: before.status,
        to: status,
        reason,
      });
    });
  }

  async setCustomerAccount(
    actor: VendorActor,
    customerId: string,
    input: {
      supportRepId: string | null;
      onboardingStatus: 'not_started' | 'installing' | 'training' | 'live';
      renewalStatus: 'none' | 'due_soon' | 'contacted' | 'renewed' | 'lapsed';
    },
  ) {
    return inTransaction(this.pool, async (c) => {
      if (input.supportRepId) {
        const rep = (
          await c.query<{ status: string }>('SELECT status FROM vendor_admins WHERE id = $1', [
            input.supportRepId,
          ])
        ).rows[0];
        if (!rep || rep.status !== 'active')
          throw new LicenseError(
            400,
            'invalid_request',
            'The support representative must be an active staff member.',
          );
      }
      const r = await c.query(
        `UPDATE license_customers SET support_rep_id = $2, onboarding_status = $3, renewal_status = $4, updated_at = now()
          WHERE id = $1`,
        [customerId, input.supportRepId, input.onboardingStatus, input.renewalStatus],
      );
      if (!r.rowCount) throw new LicenseError(404, 'not_found', 'Customer not found.');
      await audit(c, actor, 'customer.account_updated', customerId, input);
    });
  }

  // ---- deployment registry ------------------------------------------------------------------

  async listDeployments(f: {
    customerId?: string;
    channel?: ReleaseChannel;
    status?: 'online' | 'offline' | 'outdated';
  }) {
    const params: unknown[] = [];
    const where = ["i.status = 'active'"];
    if (f.customerId) {
      params.push(f.customerId);
      where.push(`d.customer_id = $${params.length}`);
    }
    if (f.channel) {
      params.push(f.channel);
      where.push(`d.release_channel = $${params.length}`);
    }
    const { rows } = await this.pool.query(
      `SELECT d.*, i.device_id, i.label, i.app_version, i.last_seen_at, i.activated_at, i.license_id,
              l.status AS license_status, l.type AS license_type, l.expires_at, c.business_name
         FROM deployments d JOIN installations i ON i.id = d.installation_id
         JOIN licenses l ON l.id = i.license_id JOIN license_customers c ON c.id = d.customer_id
        WHERE ${where.join(' AND ')} ORDER BY c.business_name, d.branch_code, d.counter_code`,
      params,
    );
    const latest = rows
      .map((r) => r.app_version as string)
      .filter(Boolean)
      .sort(compareVersions)
      .at(-1);
    const now = this.now().getTime();
    const items = rows.map((r) => {
      const lastSeen = r.last_seen_at as Date;
      const online = now - lastSeen.getTime() <= ONLINE_WINDOW_MS;
      const version = r.app_version as string;
      return {
        installationId: r.installation_id as string,
        customerId: r.customer_id as string,
        customerName: r.business_name as string,
        deviceId: r.device_id as string,
        label: r.label as string,
        role: r.role as 'main' | 'client' | 'unknown',
        branchCode: r.branch_code as string,
        counterCode: r.counter_code as string,
        appVersion: version,
        outdated: !!latest && !!version && compareVersions(version, latest) < 0,
        releaseChannel: r.release_channel as ReleaseChannel,
        updateStatus: r.update_status as string,
        licenseId: r.license_id as string,
        licenseStatus: r.license_status as string,
        licenseType: r.license_type as string,
        licenseExpiresAt: r.expires_at ? (r.expires_at as Date).toISOString() : null,
        lastSeenAt: lastSeen.toISOString(),
        online,
        activatedAt: (r.activated_at as Date).toISOString(),
      };
    });
    const filtered =
      f.status === 'online'
        ? items.filter((d) => d.online)
        : f.status === 'offline'
          ? items.filter((d) => !d.online)
          : f.status === 'outdated'
            ? items.filter((d) => d.outdated)
            : items;
    return { latestVersion: latest ?? null, items: filtered };
  }

  async setDeployment(
    actor: VendorActor,
    installationId: string,
    input: {
      releaseChannel: ReleaseChannel;
      role: 'main' | 'client' | 'unknown';
      branchCode: string;
      counterCode: string;
      reason: string;
    },
  ) {
    return inTransaction(this.pool, async (c) => {
      const before = (
        await c.query('SELECT * FROM deployments WHERE installation_id = $1 FOR UPDATE', [
          installationId,
        ])
      ).rows[0];
      if (!before) throw new LicenseError(404, 'not_found', 'Deployment not found.');
      await c.query(
        `UPDATE deployments SET release_channel = $2, role = $3, branch_code = $4, counter_code = $5, updated_at = now()
          WHERE installation_id = $1`,
        [installationId, input.releaseChannel, input.role, input.branchCode, input.counterCode],
      );
      await audit(c, actor, 'deployment.updated', before.customer_id as string, {
        installationId,
        from: { channel: before.release_channel, role: before.role },
        to: { channel: input.releaseChannel, role: input.role },
        reason: input.reason,
      });
    });
  }
}
