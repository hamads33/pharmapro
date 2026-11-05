import { createHmac, randomBytes } from 'node:crypto';
import type pg from 'pg';
import {
  decodeRequestText,
  deviceVerify,
  generateLicenseKey,
  hashLicenseKey,
  licenseKeyHint,
  normalizeLicenseKey,
  signLicense,
  verifyActivationRequest,
} from '@pharmapro/licensing';
import type {
  ActivationRequestBody,
  ActivationRequestFile,
  EntitlementPayload,
  GracePolicy,
  LicenseType,
  SignedLicense,
} from '@pharmapro/licensing';
import type { Pool } from '../db/pool';
import type { VendorRole } from '../auth/permissions';
import { inTransaction } from '../db/tx';
import type { Signer } from './signer';

/**
 * Vendor licensing service (M5). Every decision about a licence is made here, from the database:
 * nothing a client sends (customer, dates, device counts, entitlement type) is trusted.
 */

export class LicenseError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const DAY = 86_400_000;
const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString('base64url')}`;

/**
 * Proposed defaults, pending the owner's commercial decision (DECISIONS_PENDING Q-73…Q-76).
 * Every licence stores its own terms, so changing these affects only new licences.
 */
export const DEFAULT_TERMS: Record<LicenseType, { days: number | null; policy: GracePolicy }> = {
  trial: { days: 14, policy: { renewalWarningDays: 3, graceDays: 0, emergencyDays: 0 } },
  monthly: { days: 31, policy: { renewalWarningDays: 7, graceDays: 30, emergencyDays: 7 } },
  annual: { days: 365, policy: { renewalWarningDays: 30, graceDays: 30, emergencyDays: 7 } },
  lifetime: { days: null, policy: { renewalWarningDays: 0, graceDays: 30, emergencyDays: 7 } },
};

export type Actor =
  { kind: 'vendor'; adminId: string; role: VendorRole } | { kind: 'device' } | { kind: 'system' };

interface LicenseRow {
  id: string;
  customer_id: string;
  key_hint: string;
  type: LicenseType;
  status: 'active' | 'suspended' | 'revoked';
  max_devices: number;
  max_branches: number;
  valid_from: Date;
  expires_at: Date | null;
  renewal_warning_days: number;
  grace_days: number;
  emergency_days: number;
  created_at: Date;
}
interface InstallationRow {
  id: string;
  license_id: string;
  device_id: string;
  device_public_key: string;
  label: string;
  app_version: string;
  status: 'active' | 'released';
  restricted: boolean;
  restriction_reason: string | null;
  restriction_changed_at: Date | null;
  activated_at: Date;
  released_at: Date | null;
  release_reason: string | null;
  last_seen_at: Date;
  sequence: number;
}

export type ActivationOutcome =
  | { ok: true; license: SignedLicense; reused: boolean }
  | { ok: false; code: ActivationRefusal; message: string };

export type ActivationRefusal =
  | 'invalid_request'
  | 'invalid_key'
  | 'request_reused'
  | 'suspended'
  | 'revoked'
  | 'expired'
  | 'device_limit'
  | 'trial_used';

/** Plain-language messages shown to pharmacies (never raw database or crypto errors). */
export const REFUSAL_MESSAGES: Record<ActivationRefusal, string> = {
  invalid_request:
    'This activation request could not be read or is too old. Create a new request on the pharmacy computer.',
  invalid_key: 'This licence key was not accepted. Check it, or contact PharmaPro support.',
  request_reused:
    'This activation request has already been used by another computer. Create a new request on this computer.',
  suspended: 'This licence is suspended. Contact PharmaPro support.',
  revoked: 'This licence has been cancelled. Contact PharmaPro support.',
  expired: 'This licence has expired. Contact PharmaPro support to renew it.',
  device_limit:
    'This licence is already active on another computer. If this computer replaces it, request a transfer.',
  trial_used:
    'A trial has already been used on this computer. Contact PharmaPro support for a licence.',
};

export class LicensingService {
  constructor(
    private readonly pool: Pool,
    private readonly signer: (db: pg.PoolClient) => Promise<Signer>,
    private readonly opts: { now?: () => Date; ipKey: Buffer },
  ) {}

  private now() {
    return this.opts.now ? this.opts.now() : new Date();
  }

  ipHash(ip: string | null): string | null {
    return ip ? createHmac('sha256', this.opts.ipKey).update(ip).digest('hex').slice(0, 32) : null;
  }

  private async audit(
    c: pg.PoolClient | Pool,
    actor: Actor,
    action: string,
    refs: { customerId?: string | null; licenseId?: string | null; deviceId?: string | null },
    details: Record<string, unknown> = {},
    ip: string | null = null,
  ) {
    await c.query(
      `INSERT INTO license_audit (actor, admin_id, action, customer_id, license_id, device_id, details, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        actor.kind,
        actor.kind === 'vendor' ? actor.adminId : null,
        action,
        refs.customerId ?? null,
        refs.licenseId ?? null,
        refs.deviceId ?? null,
        JSON.stringify(details),
        this.ipHash(ip),
      ],
    );
  }

  // -------------------------------------------------------------------------------------------
  // Entitlements
  // -------------------------------------------------------------------------------------------

  /** Signs the CURRENT database state of a licence for one installation (sequence + 1). */
  private async issueEntitlement(
    c: pg.PoolClient,
    lic: LicenseRow,
    ins: InstallationRow,
    requestId: string | null,
  ): Promise<SignedLicense> {
    const signer = await this.signer(c);
    const { rows } = await c.query<{ sequence: number }>(
      'UPDATE installations SET sequence = sequence + 1, last_seen_at = $2 WHERE id = $1 RETURNING sequence',
      [ins.id, this.now()],
    );
    const { rows: cust } = await c.query<{ business_name: string }>(
      'SELECT business_name FROM license_customers WHERE id = $1',
      [lic.customer_id],
    );
    const payload: EntitlementPayload = {
      schema: 'pharmapro.license',
      version: 1,
      kid: signer.kid,
      licenseId: lic.id,
      customerId: lic.customer_id,
      customerName: cust[0]!.business_name,
      product: 'pharmapro-pos',
      type: lic.type,
      status: ins.status === 'released' ? 'released' : ins.restricted ? 'suspended' : lic.status,
      ...((ins.restricted || ins.status === 'released') &&
      /^\d+\.\d+\.\d+$/.test(ins.app_version) &&
      (Number(ins.app_version.split('.')[0]) > 0 ||
        Number(ins.app_version.split('.')[1]) > 1 ||
        (Number(ins.app_version.split('.')[1]) === 1 && Number(ins.app_version.split('.')[2]) >= 1))
        ? {
            installationRestriction: {
              reason:
                ins.status === 'released'
                  ? 'This computer was unpaired by the vendor.'
                  : (ins.restriction_reason ?? 'Installation restricted by the vendor.'),
            },
          }
        : {}),
      maxDevices: lic.max_devices,
      maxBranches: lic.max_branches,
      deviceId: ins.device_id,
      devicePublicKey: ins.device_public_key,
      issuedAt: this.now().toISOString(),
      activatedAt: ins.activated_at.toISOString(),
      validFrom: lic.valid_from.toISOString(),
      expiresAt: lic.expires_at ? lic.expires_at.toISOString() : null,
      policy: {
        renewalWarningDays: lic.renewal_warning_days,
        graceDays: lic.grace_days,
        emergencyDays: lic.emergency_days,
      },
      sequence: rows[0]!.sequence,
      requestId,
    };
    return signLicense(payload, signer);
  }

  // -------------------------------------------------------------------------------------------
  // Activation (online and offline share this path)
  // -------------------------------------------------------------------------------------------

  /**
   * Activates the device in a signed activation request. Idempotent per request id; at most
   * max_devices active installations per licence even under concurrency (the licence row is
   * locked); a device that is already active is re-issued its entitlement (reinstalling the app
   * or deleting the pharmacy database does not use another activation).
   */
  async activate(
    input: unknown,
    o: { channel: 'online' | 'offline'; actor: Actor; ip?: string | null; licenseId?: string },
  ): Promise<ActivationOutcome> {
    const checked = verifyActivationRequest(input, this.now());
    if (!checked.ok) {
      await this.audit(
        this.pool,
        o.actor,
        'activation.invalid_request',
        {},
        { reason: checked.reason, channel: o.channel },
        o.ip ?? null,
      );
      return refuse('invalid_request');
    }
    const req = checked.body;
    return inTransaction(this.pool, async (c) => {
      // Serialises retries of the same request (two clicks, a retry after a lost response).
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [req.requestId]);
      const prior = (
        await c.query<{ device_id: string; outcome: string; response: SignedLicense | null }>(
          'SELECT device_id, outcome, response FROM activation_requests WHERE request_id = $1',
          [req.requestId],
        )
      ).rows[0];
      if (prior && prior.device_id !== req.deviceId) {
        await this.audit(
          c,
          o.actor,
          'activation.request_reused',
          {},
          { requestId: req.requestId, channel: o.channel },
          o.ip ?? null,
        );
        return refuse('request_reused');
      }
      if (prior?.outcome === 'issued') return { ok: true, license: prior.response!, reused: true };

      const lic = await this.lockLicenseFor(c, req, o.licenseId);
      const record = async (
        outcome: 'issued' | 'refused',
        licenseId: string | null,
        reason: string | null,
        response: SignedLicense | null,
      ) =>
        c.query(
          `INSERT INTO activation_requests (request_id, channel, device_id, license_id, outcome, reason, response)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (request_id) DO UPDATE SET outcome = EXCLUDED.outcome, reason = EXCLUDED.reason,
             response = EXCLUDED.response, license_id = EXCLUDED.license_id`,
          [
            req.requestId,
            o.channel,
            req.deviceId,
            licenseId,
            outcome,
            reason,
            response ? JSON.stringify(response) : null,
          ],
        );
      const refused = async (code: ActivationRefusal, l: LicenseRow | null) => {
        await record('refused', l?.id ?? null, code, null);
        await this.audit(
          c,
          o.actor,
          'activation.refused',
          { customerId: l?.customer_id, licenseId: l?.id, deviceId: req.deviceId },
          { reason: code, channel: o.channel, requestId: req.requestId },
          o.ip ?? null,
        );
        return refuse(code);
      };
      if (!lic) return refused('invalid_key', null);
      if (lic.status === 'revoked') return refused('revoked', lic);
      if (lic.status === 'suspended') return refused('suspended', lic);
      if (lic.expires_at && lic.expires_at.getTime() <= this.now().getTime())
        return refused('expired', lic);

      let ins = (
        await c.query<InstallationRow>(
          'SELECT * FROM installations WHERE license_id = $1 AND device_id = $2',
          [lic.id, req.deviceId],
        )
      ).rows[0];
      if (!ins || ins.status === 'released') {
        const active = Number(
          (
            await c.query<{ n: string }>(
              "SELECT count(*) AS n FROM installations WHERE license_id = $1 AND status = 'active'",
              [lic.id],
            )
          ).rows[0]!.n,
        );
        if (active >= lic.max_devices) return refused('device_limit', lic);
        if (lic.type === 'trial') {
          const t = await c.query<{ license_id: string }>(
            `INSERT INTO trial_devices (device_id, license_id) VALUES ($1, $2)
             ON CONFLICT (device_id) DO UPDATE SET device_id = trial_devices.device_id RETURNING license_id`,
            [req.deviceId, lic.id],
          );
          if (t.rows[0]!.license_id !== lic.id) return refused('trial_used', lic);
        }
        if (ins) {
          ins = (
            await c.query<InstallationRow>(
              `UPDATE installations SET status = 'active', released_at = NULL, release_reason = NULL,
                 activated_at = $2, label = $3, app_version = $4 WHERE id = $1 RETURNING *`,
              [ins.id, this.now(), req.label, req.appVersion],
            )
          ).rows[0]!;
        } else {
          ins = (
            await c.query<InstallationRow>(
              `INSERT INTO installations (id, license_id, device_id, device_public_key, label, app_version, status, activated_at)
               VALUES ($1, $2, $3, $4, $5, $6, 'active', $7) RETURNING *`,
              [
                newId('ins'),
                lic.id,
                req.deviceId,
                req.devicePublicKey,
                req.label,
                req.appVersion,
                this.now(),
              ],
            )
          ).rows[0]!;
        }
      } else if (ins.device_public_key !== req.devicePublicKey) {
        // Same device id with another key is impossible unless the hash collides; refuse.
        return refused('request_reused', lic);
      }
      const license = await this.issueEntitlement(
        c,
        lic,
        ins,
        o.channel === 'offline' ? req.requestId : null,
      );
      await record('issued', lic.id, null, license);
      await this.audit(
        c,
        o.actor,
        'activation.issued',
        { customerId: lic.customer_id, licenseId: lic.id, deviceId: req.deviceId },
        {
          channel: o.channel,
          requestId: req.requestId,
          label: req.label,
          appVersion: req.appVersion,
        },
        o.ip ?? null,
      );
      return { ok: true, license, reused: false };
    });
  }

  /** The licence an activation request is for: the key it carries, or the vendor's choice. */
  private async lockLicenseFor(
    c: pg.PoolClient,
    req: ActivationRequestBody,
    licenseId?: string,
  ): Promise<LicenseRow | null> {
    if (licenseId) {
      const r = await c.query<LicenseRow>('SELECT * FROM licenses WHERE id = $1 FOR UPDATE', [
        licenseId,
      ]);
      return r.rows[0] ?? null;
    }
    const key = req.licenseKey ? normalizeLicenseKey(req.licenseKey) : null;
    if (!key) return null;
    const r = await c.query<LicenseRow>('SELECT * FROM licenses WHERE key_hash = $1 FOR UPDATE', [
      hashLicenseKey(key),
    ]);
    return r.rows[0] ?? null;
  }

  /**
   * Status refresh from an activated device: proves possession of the device key (signature
   * over licence, device and a fresh timestamp, checked against the key stored at activation,
   * never one sent by the client) and returns the current signed entitlement — including
   * suspension, revocation, renewal and "released" (transferred away).
   */
  async refresh(
    input: {
      licenseId: string;
      deviceId: string;
      at: string;
      signature: string;
      appVersion?: string;
    },
    ip: string | null,
  ): Promise<SignedLicense> {
    const at = Date.parse(input.at);
    if (!Number.isFinite(at) || Math.abs(at - this.now().getTime()) > 10 * 60_000)
      throw new LicenseError(
        400,
        'clock',
        'This computer’s clock is too far from the correct time. Correct the Windows date and time, then try again.',
      );
    return inTransaction(this.pool, async (c) => {
      const lic = (
        await c.query<LicenseRow>('SELECT * FROM licenses WHERE id = $1 FOR UPDATE', [
          input.licenseId,
        ])
      ).rows[0];
      const ins = lic
        ? (
            await c.query<InstallationRow>(
              'SELECT * FROM installations WHERE license_id = $1 AND device_id = $2',
              [lic.id, input.deviceId],
            )
          ).rows[0]
        : undefined;
      if (
        !lic ||
        !ins ||
        !deviceVerify(
          ins.device_public_key,
          'refresh',
          `${input.licenseId}:${input.deviceId}:${input.at}${input.appVersion ? `:${input.appVersion}` : ''}`,
          input.signature,
        )
      ) {
        await this.audit(
          c,
          { kind: 'device' },
          'refresh.refused',
          { licenseId: lic?.id ?? null, deviceId: input.deviceId },
          {},
          ip,
        );
        throw new LicenseError(
          404,
          'unknown_installation',
          'This computer is not activated for this licence.',
        );
      }
      if (input.appVersion) {
        ins.app_version = input.appVersion;
        await c.query('UPDATE installations SET app_version=$2 WHERE id=$1', [
          ins.id,
          input.appVersion,
        ]);
      }
      const license = await this.issueEntitlement(c, lic, ins, null);
      await this.audit(
        c,
        { kind: 'device' },
        'refresh.issued',
        { customerId: lic.customer_id, licenseId: lic.id, deviceId: ins.device_id },
        { status: lic.status, released: ins.status === 'released' },
        ip,
      );
      return license;
    });
  }

  /**
   * A replacement computer asks to take over the licence (desktop "Request transfer"). The
   * request proves possession of the new device key and carries the licence key; it is queued
   * for a vendor decision. Nothing changes until the vendor approves.
   */
  async requestTransfer(
    input: unknown,
    reason: string,
    ip: string | null,
  ): Promise<{ id: string; status: string }> {
    const checked = verifyActivationRequest(input, this.now());
    if (!checked.ok)
      throw new LicenseError(400, 'invalid_request', REFUSAL_MESSAGES.invalid_request);
    const req = checked.body;
    return inTransaction(this.pool, async (c) => {
      const lic = await this.lockLicenseFor(c, req);
      if (!lic) throw new LicenseError(400, 'invalid_key', REFUSAL_MESSAGES.invalid_key);
      if (lic.status !== 'active')
        throw new LicenseError(409, lic.status, REFUSAL_MESSAGES[lic.status]);
      const existing = (
        await c.query<{ id: string; status: string }>(
          "SELECT id, status FROM device_transfers WHERE license_id = $1 AND to_device_id = $2 AND status = 'requested'",
          [lic.id, req.deviceId],
        )
      ).rows[0];
      if (existing) return existing;
      const id = newId('trf');
      await c.query(
        `INSERT INTO device_transfers (id, license_id, to_device_id, to_device_public_key, requested_via, status, reason)
         VALUES ($1, $2, $3, $4, 'desktop', 'requested', $5)`,
        [
          id,
          lic.id,
          req.deviceId,
          req.devicePublicKey,
          (reason || 'Replacement computer').slice(0, 500),
        ],
      );
      await this.audit(
        c,
        { kind: 'device' },
        'transfer.requested',
        { customerId: lic.customer_id, licenseId: lic.id, deviceId: req.deviceId },
        { transferId: id, label: req.label },
        ip,
      );
      return { id, status: 'requested' };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Vendor operations (callers check the vendor admin's role first)
  // -------------------------------------------------------------------------------------------

  async createCustomer(actor: Actor & { kind: 'vendor' }, input: CustomerInput) {
    return inTransaction(this.pool, async (c) => {
      const id = newId('cus');
      const { rows } = await c.query(
        `INSERT INTO license_customers (id, business_name, contact_name, phone, email, city, address, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [
          id,
          input.businessName,
          input.contactName,
          input.phone,
          input.email,
          input.city,
          input.address,
          actor.adminId,
        ],
      );
      await this.audit(
        c,
        actor,
        'customer.created',
        { customerId: id },
        { businessName: input.businessName },
      );
      return customerOut(rows[0]);
    });
  }

  async updateCustomer(actor: Actor & { kind: 'vendor' }, id: string, input: CustomerInput) {
    return inTransaction(this.pool, async (c) => {
      const before = (
        await c.query('SELECT * FROM license_customers WHERE id = $1 FOR UPDATE', [id])
      ).rows[0];
      if (!before) throw new LicenseError(404, 'not_found', 'Customer not found.');
      const { rows } = await c.query(
        `UPDATE license_customers SET business_name = $2, contact_name = $3, phone = $4, email = $5, city = $6,
           address = $7, updated_at = now() WHERE id = $1 RETURNING *`,
        [
          id,
          input.businessName,
          input.contactName,
          input.phone,
          input.email,
          input.city,
          input.address,
        ],
      );
      const changed = Object.keys(input).filter(
        (k) =>
          String(customerOut(before)[k as keyof ReturnType<typeof customerOut>]) !==
          String(input[k as keyof typeof input]),
      );
      await this.audit(c, actor, 'customer.updated', { customerId: id }, { fields: changed });
      return customerOut(rows[0]);
    });
  }

  async addNote(actor: Actor & { kind: 'vendor' }, customerId: string, body: string) {
    return inTransaction(this.pool, async (c) => {
      const exists = await c.query('SELECT 1 FROM license_customers WHERE id = $1', [customerId]);
      if (!exists.rowCount) throw new LicenseError(404, 'not_found', 'Customer not found.');
      await c.query(
        'INSERT INTO customer_notes (customer_id, admin_id, body) VALUES ($1, $2, $3)',
        [customerId, actor.adminId, body],
      );
      await this.audit(c, actor, 'customer.note_added', { customerId });
    });
  }

  async listCustomers(f: { q?: string; status?: string; expiringWithinDays?: number }) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (f.q) {
      params.push(`%${f.q.toLowerCase()}%`);
      where.push(`(lower(c.business_name) LIKE $${params.length} OR lower(c.contact_name) LIKE $${params.length}
        OR c.phone LIKE $${params.length} OR lower(c.email) LIKE $${params.length} OR lower(c.city) LIKE $${params.length}
        OR c.id = $${params.length + 1}
        OR EXISTS (SELECT 1 FROM licenses l2 WHERE l2.customer_id = c.id AND (l2.id = $${params.length + 1} OR l2.key_hint = upper($${params.length + 1}))))`);
      params.push(f.q.trim());
    }
    if (f.status) {
      params.push(f.status);
      where.push(`c.status = $${params.length}`);
    }
    if (f.expiringWithinDays !== undefined) {
      params.push(new Date(this.now().getTime() + f.expiringWithinDays * DAY));
      where.push(
        `EXISTS (SELECT 1 FROM licenses l3 WHERE l3.customer_id = c.id AND l3.status = 'active' AND l3.expires_at IS NOT NULL AND l3.expires_at <= $${params.length})`,
      );
    }
    const { rows } = await this.pool.query(
      `SELECT c.*,
         (SELECT count(*) FROM licenses l WHERE l.customer_id = c.id)::int AS license_count,
         (SELECT min(l.expires_at) FROM licenses l WHERE l.customer_id = c.id AND l.status = 'active') AS next_expiry,
         (SELECT count(*) FROM installations i JOIN licenses l ON l.id = i.license_id WHERE l.customer_id = c.id AND i.status = 'active')::int AS active_devices
       FROM license_customers c ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY lower(c.business_name) LIMIT 200`,
      params,
    );
    return rows.map((r) => ({
      ...customerOut(r),
      licenseCount: r.license_count as number,
      nextExpiry: r.next_expiry ? (r.next_expiry as Date).toISOString() : null,
      activeDevices: r.active_devices as number,
    }));
  }

  async getCustomer(id: string) {
    const c = (await this.pool.query('SELECT * FROM license_customers WHERE id = $1', [id]))
      .rows[0];
    if (!c) throw new LicenseError(404, 'not_found', 'Customer not found.');
    const licenses = await Promise.all(
      (
        await this.pool.query<LicenseRow>(
          'SELECT * FROM licenses WHERE customer_id = $1 ORDER BY created_at DESC',
          [id],
        )
      ).rows.map((l) => this.licenseDetail(l)),
    );
    const notes = (
      await this.pool.query(
        `SELECT n.id, n.body, n.created_at, a.display_name FROM customer_notes n JOIN vendor_admins a ON a.id = n.admin_id
         WHERE n.customer_id = $1 ORDER BY n.created_at DESC`,
        [id],
      )
    ).rows.map((n) => ({
      id: Number(n.id),
      body: n.body as string,
      at: (n.created_at as Date).toISOString(),
      by: n.display_name as string,
    }));
    return {
      customer: customerOut(c),
      licenses,
      notes,
      history: await this.auditLog({ customerId: id }),
    };
  }

  async getLicense(id: string) {
    const l = (await this.pool.query<LicenseRow>('SELECT * FROM licenses WHERE id = $1', [id]))
      .rows[0];
    if (!l) throw new LicenseError(404, 'not_found', 'Licence not found.');
    return this.licenseDetail(l);
  }

  private async licenseDetail(l: LicenseRow) {
    const installations = (
      await this.pool.query<InstallationRow>(
        'SELECT * FROM installations WHERE license_id = $1 ORDER BY activated_at DESC',
        [l.id],
      )
    ).rows.map((i) => ({
      id: i.id,
      deviceId: i.device_id,
      label: i.label,
      appVersion: i.app_version,
      status: i.status,
      restricted: i.restricted,
      restrictionReason: i.restriction_reason,
      restrictionChangedAt: i.restriction_changed_at?.toISOString() ?? null,
      activatedAt: i.activated_at.toISOString(),
      releasedAt: i.released_at?.toISOString() ?? null,
      releaseReason: i.release_reason,
      lastSeenAt: i.last_seen_at.toISOString(),
    }));
    const changes = (
      await this.pool.query(
        `SELECT s.*, a.display_name FROM license_status_changes s LEFT JOIN vendor_admins a ON a.id = s.admin_id
         WHERE s.license_id = $1 ORDER BY s.created_at DESC, s.id DESC`,
        [l.id],
      )
    ).rows.map((s) => ({
      change: s.change as string,
      fromStatus: s.from_status as string | null,
      toStatus: s.to_status as string,
      fromExpiry: s.from_expiry ? (s.from_expiry as Date).toISOString() : null,
      toExpiry: s.to_expiry ? (s.to_expiry as Date).toISOString() : null,
      reason: s.reason as string,
      by: (s.display_name as string | null) ?? 'system',
      at: (s.created_at as Date).toISOString(),
    }));
    const transfers = (
      await this.pool.query(
        'SELECT * FROM device_transfers WHERE license_id = $1 ORDER BY requested_at DESC',
        [l.id],
      )
    ).rows.map(transferOut);
    return {
      id: l.id,
      customerId: l.customer_id,
      keyHint: l.key_hint,
      type: l.type,
      status: l.status,
      maxDevices: l.max_devices,
      maxBranches: l.max_branches,
      validFrom: l.valid_from.toISOString(),
      expiresAt: l.expires_at?.toISOString() ?? null,
      policy: {
        renewalWarningDays: l.renewal_warning_days,
        graceDays: l.grace_days,
        emergencyDays: l.emergency_days,
      },
      activeDevices: installations.filter((i) => i.status === 'active').length,
      createdAt: l.created_at.toISOString(),
      installations,
      changes,
      transfers,
    };
  }

  /** Issues a licence (or trial). Returns the licence key ONCE; only its hash is stored. */
  async issueLicense(actor: Actor & { kind: 'vendor' }, input: IssueInput) {
    const terms = DEFAULT_TERMS[input.type];
    const validFrom = input.validFrom ? new Date(input.validFrom) : this.now();
    const expiresAt =
      input.type === 'lifetime'
        ? null
        : input.expiresAt
          ? new Date(input.expiresAt)
          : new Date(validFrom.getTime() + (input.durationDays ?? terms.days!) * DAY);
    if (expiresAt && expiresAt.getTime() <= validFrom.getTime())
      throw new LicenseError(400, 'invalid_terms', 'The end date must be after the start date.');
    const policy = input.policy ?? terms.policy;
    const key = generateLicenseKey();
    return inTransaction(this.pool, async (c) => {
      const cust = await c.query(
        "SELECT 1 FROM license_customers WHERE id = $1 AND status = 'active'",
        [input.customerId],
      );
      if (!cust.rowCount) throw new LicenseError(404, 'not_found', 'Active customer not found.');
      const id = newId('lic');
      await c.query(
        `INSERT INTO licenses (id, customer_id, key_hash, key_hint, type, status, max_devices, max_branches, valid_from,
           expires_at, renewal_warning_days, grace_days, emergency_days, created_by)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          id,
          input.customerId,
          hashLicenseKey(key),
          licenseKeyHint(key),
          input.type,
          input.maxDevices ?? 1,
          input.maxBranches ?? 1,
          validFrom,
          expiresAt,
          policy.renewalWarningDays,
          policy.graceDays,
          policy.emergencyDays,
          actor.adminId,
        ],
      );
      await c.query(
        `INSERT INTO license_status_changes (license_id, change, to_status, to_expiry, reason, admin_id)
         VALUES ($1, 'issued', 'active', $2, $3, $4)`,
        [id, expiresAt, input.reason || `${input.type} licence issued`, actor.adminId],
      );
      await this.audit(
        c,
        actor,
        input.type === 'trial' ? 'license.trial_issued' : 'license.issued',
        { customerId: input.customerId, licenseId: id },
        {
          type: input.type,
          expiresAt: expiresAt?.toISOString() ?? null,
          maxDevices: input.maxDevices ?? 1,
          maxBranches: input.maxBranches ?? 1,
        },
      );
      return { licenseId: id, licenseKey: key };
    });
  }

  private async lockLicense(c: pg.PoolClient, id: string) {
    const l = (await c.query<LicenseRow>('SELECT * FROM licenses WHERE id = $1 FOR UPDATE', [id]))
      .rows[0];
    if (!l) throw new LicenseError(404, 'not_found', 'Licence not found.');
    return l;
  }

  /** Renewal: extends the term (from the current end, or from today if already ended). */
  async renew(
    actor: Actor & { kind: 'vendor' },
    id: string,
    input: { expiresAt?: string; extendDays?: number; reason: string },
  ) {
    await inTransaction(this.pool, async (c) => {
      const l = await this.lockLicense(c, id);
      if (l.type === 'lifetime')
        throw new LicenseError(409, 'lifetime', 'Lifetime licences do not need renewal.');
      if (l.status === 'revoked')
        throw new LicenseError(
          409,
          'revoked',
          'A revoked licence cannot be renewed; issue a new one.',
        );
      const base = Math.max(l.expires_at!.getTime(), this.now().getTime());
      const to = input.expiresAt
        ? new Date(input.expiresAt)
        : new Date(base + (input.extendDays ?? 0) * DAY);
      if (to.getTime() <= l.expires_at!.getTime())
        throw new LicenseError(
          400,
          'invalid_terms',
          'The new end date must be later than the current one.',
        );
      await c.query('UPDATE licenses SET expires_at = $2, updated_at = now() WHERE id = $1', [
        id,
        to,
      ]);
      await this.statusChange(c, actor, l, 'renewed', l.status, to, input.reason);
    });
    return this.getLicense(id);
  }

  /** Trial → paid (or any type change) on the same licence: devices and data stay as they are. */
  async convert(
    actor: Actor & { kind: 'vendor' },
    id: string,
    input: { type: LicenseType; expiresAt?: string; durationDays?: number; reason: string },
  ) {
    await inTransaction(this.pool, async (c) => {
      const l = await this.lockLicense(c, id);
      if (l.status === 'revoked')
        throw new LicenseError(409, 'revoked', 'A revoked licence cannot be converted.');
      const terms = DEFAULT_TERMS[input.type];
      const to =
        input.type === 'lifetime'
          ? null
          : input.expiresAt
            ? new Date(input.expiresAt)
            : new Date(this.now().getTime() + (input.durationDays ?? terms.days!) * DAY);
      await c.query(
        `UPDATE licenses SET type = $2, expires_at = $3, renewal_warning_days = $4, grace_days = $5, emergency_days = $6,
           updated_at = now() WHERE id = $1`,
        [
          id,
          input.type,
          to,
          terms.policy.renewalWarningDays,
          terms.policy.graceDays,
          terms.policy.emergencyDays,
        ],
      );
      await this.statusChange(
        c,
        actor,
        l,
        'converted',
        l.status,
        to,
        `${l.type} → ${input.type}: ${input.reason}`,
      );
    });
    return this.getLicense(id);
  }

  async setStatus(
    actor: Actor & { kind: 'vendor' },
    id: string,
    to: 'active' | 'suspended' | 'revoked',
    reason: string,
  ) {
    await inTransaction(this.pool, async (c) => {
      const l = await this.lockLicense(c, id);
      if (l.status === to)
        throw new LicenseError(409, 'unchanged', `The licence is already ${to}.`);
      if (l.status === 'revoked')
        throw new LicenseError(
          409,
          'revoked',
          'A revoked licence cannot be reinstated; issue a new licence.',
        );
      await c.query('UPDATE licenses SET status = $2, updated_at = now() WHERE id = $1', [id, to]);
      await this.statusChange(
        c,
        actor,
        l,
        to === 'active' ? 'reinstated' : to,
        to,
        l.expires_at,
        reason,
      );
    });
    return this.getLicense(id);
  }

  async changeTerms(
    actor: Actor & { kind: 'vendor' },
    id: string,
    input: { maxDevices: number; maxBranches: number; reason: string },
  ) {
    await inTransaction(this.pool, async (c) => {
      const l = await this.lockLicense(c, id);
      const active = Number(
        (
          await c.query<{ n: string }>(
            "SELECT count(*) AS n FROM installations WHERE license_id = $1 AND status = 'active'",
            [id],
          )
        ).rows[0]!.n,
      );
      if (input.maxDevices < active)
        throw new LicenseError(
          409,
          'devices_in_use',
          `${active} computers are active; release some before lowering the limit.`,
        );
      await c.query(
        'UPDATE licenses SET max_devices = $2, max_branches = $3, updated_at = now() WHERE id = $1',
        [id, input.maxDevices, input.maxBranches],
      );
      await this.statusChange(
        c,
        actor,
        l,
        'terms_changed',
        l.status,
        l.expires_at,
        `${input.reason} (devices ${l.max_devices} → ${input.maxDevices}, branches ${l.max_branches} → ${input.maxBranches})`,
      );
    });
    return this.getLicense(id);
  }

  private async statusChange(
    c: pg.PoolClient,
    actor: Actor & { kind: 'vendor' },
    l: LicenseRow,
    change: string,
    toStatus: string,
    toExpiry: Date | null,
    reason: string,
  ) {
    await c.query(
      `INSERT INTO license_status_changes (license_id, change, from_status, to_status, from_expiry, to_expiry, reason, admin_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [l.id, change, l.status, toStatus, l.expires_at, toExpiry, reason, actor.adminId],
    );
    await this.audit(
      c,
      actor,
      `license.${change}`,
      { customerId: l.customer_id, licenseId: l.id },
      {
        fromStatus: l.status,
        toStatus,
        fromExpiry: l.expires_at?.toISOString() ?? null,
        toExpiry: toExpiry?.toISOString() ?? null,
        reason,
      },
    );
  }

  /**
   * Supervised release of a computer (original PC broken, stolen, replaced). Requires a recorded
   * identity check. The released device learns it on its next refresh; a computer that stays
   * offline keeps its signed entitlement until that expires (documented limit).
   */
  async releaseInstallation(
    actor: Actor & { kind: 'vendor' },
    installationId: string,
    reason: string,
    identityCheck: string,
  ) {
    return inTransaction(this.pool, async (c) => {
      const ins = (
        await c.query<InstallationRow>('SELECT * FROM installations WHERE id = $1 FOR UPDATE', [
          installationId,
        ])
      ).rows[0];
      if (!ins) throw new LicenseError(404, 'not_found', 'Computer not found.');
      if (ins.status === 'released')
        throw new LicenseError(409, 'unchanged', 'This computer was already released.');
      const l = await this.lockLicense(c, ins.license_id);
      await c.query(
        "UPDATE installations SET status = 'released', released_at = $2, release_reason = $3 WHERE id = $1",
        [ins.id, this.now(), reason],
      );
      await this.audit(
        c,
        actor,
        'installation.released',
        { customerId: l.customer_id, licenseId: l.id, deviceId: ins.device_id },
        { reason, identityCheck },
      );
    });
  }

  async restrictInstallation(
    actor: Actor & { kind: 'vendor' },
    id: string,
    restricted: boolean,
    reason: string,
  ) {
    return inTransaction(this.pool, async (c) => {
      const ins = (
        await c.query<InstallationRow>('SELECT * FROM installations WHERE id=$1 FOR UPDATE', [id])
      ).rows[0];
      if (!ins) throw new LicenseError(404, 'not_found', 'Computer not found.');
      if (ins.status !== 'active')
        throw new LicenseError(409, 'released', 'An unpaired computer cannot be restricted.');
      if (ins.restricted === restricted)
        throw new LicenseError(409, 'unchanged', 'This restriction is already set.');
      const lic = await this.lockLicense(c, ins.license_id);
      await c.query(
        'UPDATE installations SET restricted=$2,restriction_reason=$3,restriction_changed_at=$4 WHERE id=$1',
        [id, restricted, reason, this.now()],
      );
      await this.audit(
        c,
        actor,
        restricted ? 'installation.restricted' : 'installation.unrestricted',
        { customerId: lic.customer_id, licenseId: lic.id, deviceId: ins.device_id },
        { reason, delivery: 'next signed licence refresh', minimumVersion: '0.1.1' },
      );
      return {
        ok: true,
        delivery:
          'Applies on the next signed licence check. Desktop 0.1.1 or later is required for enforcement in advisory mode.',
      };
    });
  }

  async decideTransfer(
    actor: Actor & { kind: 'vendor' },
    transferId: string,
    input: { approve: boolean; identityCheck: string; releaseInstallationId?: string },
  ) {
    return inTransaction(this.pool, async (c) => {
      const t = (
        await c.query('SELECT * FROM device_transfers WHERE id = $1 FOR UPDATE', [transferId])
      ).rows[0];
      if (!t) throw new LicenseError(404, 'not_found', 'Transfer request not found.');
      if (t.status !== 'requested')
        throw new LicenseError(409, 'decided', 'This request was already decided.');
      const l = await this.lockLicense(c, t.license_id as string);
      let released: string | null = null;
      if (input.approve) {
        const active = (
          await c.query<InstallationRow>(
            "SELECT * FROM installations WHERE license_id = $1 AND status = 'active' ORDER BY activated_at",
            [l.id],
          )
        ).rows;
        const from = input.releaseInstallationId
          ? active.find((i) => i.id === input.releaseInstallationId)
          : active.length === 1
            ? active[0]
            : undefined;
        if (active.length >= l.max_devices && !from)
          throw new LicenseError(
            400,
            'choose_device',
            'Choose which computer this licence moves away from.',
          );
        if (from) {
          await c.query(
            "UPDATE installations SET status = 'released', released_at = $2, release_reason = $3 WHERE id = $1",
            [from.id, this.now(), `transfer ${transferId}`],
          );
          released = from.id;
        }
      }
      await c.query(
        `UPDATE device_transfers SET status = $2, identity_check = $3, decided_at = $4, decided_by = $5, from_installation_id = $6 WHERE id = $1`,
        [
          transferId,
          input.approve ? 'approved' : 'rejected',
          input.identityCheck,
          this.now(),
          actor.adminId,
          released,
        ],
      );
      await this.audit(
        c,
        actor,
        input.approve ? 'transfer.approved' : 'transfer.rejected',
        { customerId: l.customer_id, licenseId: l.id, deviceId: t.to_device_id as string },
        { transferId, releasedInstallation: released, identityCheck: input.identityCheck },
      );
    });
  }

  async listTransfers(status?: string) {
    const { rows } = await this.pool.query(
      `SELECT t.*, l.customer_id, c.business_name FROM device_transfers t JOIN licenses l ON l.id = t.license_id
       JOIN license_customers c ON c.id = l.customer_id ${status ? 'WHERE t.status = $1' : ''} ORDER BY t.requested_at DESC LIMIT 200`,
      status ? [status] : [],
    );
    return rows.map((r) => ({
      ...transferOut(r),
      customerId: r.customer_id as string,
      customerName: r.business_name as string,
    }));
  }

  /** Offline activation by the vendor: answers a request file with a signed .pplic. */
  async offlineActivate(
    actor: Actor & { kind: 'vendor' },
    requestText: string,
    licenseId?: string,
  ): Promise<ActivationOutcome> {
    const file: ActivationRequestFile | null = decodeRequestText(requestText);
    return this.activate(file ?? requestText, {
      channel: 'offline',
      actor,
      ...(licenseId ? { licenseId } : {}),
    });
  }

  /** Current signed entitlement of one computer (offline renewal / status delivery). */
  async entitlementFor(actor: Actor & { kind: 'vendor' }, installationId: string) {
    return inTransaction(this.pool, async (c) => {
      const ins = (
        await c.query<InstallationRow>('SELECT * FROM installations WHERE id = $1', [
          installationId,
        ])
      ).rows[0];
      if (!ins) throw new LicenseError(404, 'not_found', 'Computer not found.');
      const l = await this.lockLicense(c, ins.license_id);
      const license = await this.issueEntitlement(c, l, ins, null);
      await this.audit(
        c,
        actor,
        'entitlement.exported',
        { customerId: l.customer_id, licenseId: l.id, deviceId: ins.device_id },
        { status: l.status, released: ins.status === 'released' },
      );
      return license;
    });
  }

  async auditLog(f: { customerId?: string; licenseId?: string; limit?: number }) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (f.customerId) {
      params.push(f.customerId);
      where.push(`a.customer_id = $${params.length}`);
    }
    if (f.licenseId) {
      params.push(f.licenseId);
      where.push(`a.license_id = $${params.length}`);
    }
    params.push(Math.min(f.limit ?? 200, 500));
    const { rows } = await this.pool.query(
      `SELECT a.id, a.at, a.actor, a.action, a.customer_id, a.license_id, a.device_id, a.details, v.display_name
       FROM license_audit a LEFT JOIN vendor_admins v ON v.id = a.admin_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.at DESC, a.id DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({
      id: Number(r.id),
      at: (r.at as Date).toISOString(),
      actor: r.actor as string,
      by:
        (r.display_name as string | null) ??
        (r.actor === 'device' ? 'pharmacy computer' : 'system'),
      action: r.action as string,
      customerId: r.customer_id as string | null,
      licenseId: r.license_id as string | null,
      deviceId: r.device_id as string | null,
      details: r.details as Record<string, unknown>,
    }));
  }

  /** Retention (privacy): clears client address hashes after 90 days; drops old refused requests. */
  async purge(olderThanDays = 90) {
    const cutoff = new Date(this.now().getTime() - olderThanDays * DAY);
    const a = await this.pool.query(
      'UPDATE license_audit SET ip_hash = NULL WHERE at < $1 AND ip_hash IS NOT NULL',
      [cutoff],
    );
    const r = await this.pool.query(
      "DELETE FROM activation_requests WHERE outcome = 'refused' AND created_at < $1",
      [new Date(this.now().getTime() - 180 * DAY)],
    );
    return { auditAddressesCleared: a.rowCount ?? 0, refusedRequestsDeleted: r.rowCount ?? 0 };
  }
}

const refuse = (code: ActivationRefusal): ActivationOutcome => ({
  ok: false,
  code,
  message: REFUSAL_MESSAGES[code],
});

export interface CustomerInput {
  businessName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  address: string;
}

export interface IssueInput {
  customerId: string;
  type: LicenseType;
  validFrom?: string;
  expiresAt?: string;
  durationDays?: number;
  maxDevices?: number;
  maxBranches?: number;
  policy?: GracePolicy;
  reason?: string;
}

function customerOut(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    businessName: r.business_name as string,
    contactName: r.contact_name as string,
    phone: r.phone as string,
    email: r.email as string,
    city: r.city as string,
    address: r.address as string,
    status: r.status as 'active' | 'suspended' | 'archived',
    statusReason: (r.status_reason as string | null) ?? null,
    supportRepId: (r.support_rep_id as string | null) ?? null,
    onboardingStatus: (r.onboarding_status as string) ?? 'not_started',
    renewalStatus: (r.renewal_status as string) ?? 'none',
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

function transferOut(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    licenseId: r.license_id as string,
    toDeviceId: r.to_device_id as string | null,
    fromInstallationId: r.from_installation_id as string | null,
    requestedVia: r.requested_via as string,
    status: r.status as string,
    reason: r.reason as string,
    identityCheck: r.identity_check as string | null,
    requestedAt: (r.requested_at as Date).toISOString(),
    decidedAt: r.decided_at ? (r.decided_at as Date).toISOString() : null,
  };
}
