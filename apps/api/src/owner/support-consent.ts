import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { Pool } from '../db/pool';

export const GrantInput = z
  .object({
    operatorId: z.uuid(),
    scopes: z
      .array(z.enum(['accounts', 'overview']))
      .min(1)
      .max(2),
    minutes: z.number().int().min(5).max(60),
    purpose: z.string().trim().min(5).max(500),
    requestId: z.uuid().optional(),
  })
  .strict();

export class ConsentError extends Error {}
export class SupportConsent {
  constructor(
    private readonly pool: Pool,
    private readonly customerId: string,
  ) {}

  async request(input: {
    customerId: string;
    installationId: string;
    operatorId: string;
    operatorName: string;
    reason: string;
    scopes: string[];
    minutes: number;
  }) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const installation = (await c.query('SELECT installation_id FROM sync_installation')).rows[0]
        ?.installation_id;
      if (input.customerId !== this.customerId || input.installationId !== installation)
        throw new ConsentError('Support installation refused.');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'support-request:' + input.operatorId,
      ]);
      const count = (
        await c.query(
          "SELECT count(*) AS n FROM owner_support_access_requests WHERE operator_id=$1 AND created_at>now()-interval '15 minutes'",
          [input.operatorId],
        )
      ).rows[0].n;
      if (Number(count) >= 3)
        throw new ConsentError('Too many pending support requests; wait before retrying.');
      const id = randomUUID();
      const r = await c.query(
        `INSERT INTO owner_support_access_requests(id,customer_id,installation_id,operator_id,operator_name,purpose,scopes,minutes)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id AS "requestId",expires_at AS "expiresAt"`,
        [
          id,
          this.customerId,
          installation,
          input.operatorId,
          input.operatorName,
          input.reason,
          [...new Set(input.scopes)],
          input.minutes,
        ],
      );
      await this.audit(
        'request.created',
        null,
        null,
        input.operatorId,
        `Support request ${id} awaits owner review.`,
        c,
      );
      await c.query('COMMIT');
      return r.rows[0];
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async audit(
    action: string,
    grantId: string | null,
    accountId: string | null,
    operatorId: string | null,
    detail: string,
    db: Pick<pg.PoolClient, 'query'> = this.pool,
  ) {
    await db.query(
      'INSERT INTO owner_support_audit(action,grant_id,account_id,operator_id,detail) VALUES($1,$2,$3,$4,$5)',
      [action, grantId, accountId, operatorId, detail],
    );
  }

  async create(accountId: string, sessionHash: Buffer, input: z.infer<typeof GrantInput>) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      // Recheck the authorizing session under row locks, including concurrent account changes.
      const a = await c.query(
        `SELECT a.id FROM owner_accounts a JOIN owner_sessions s ON s.account_id=a.id
        WHERE a.id=$1 AND s.id_hash=$2 AND a.status='active' AND a.mfa_enabled
        AND s.revoked_at IS NULL AND s.expires_at>now() AND s.last_seen_at>now()-interval '8 hours'
        FOR SHARE OF a,s`,
        [accountId, sessionHash],
      );
      const installation = (await c.query('SELECT installation_id FROM sync_installation')).rows[0];
      if (!a.rowCount || !installation)
        throw new ConsentError(
          'An active owner with two-step verification and a paired installation is required.',
        );
      const id = randomUUID();
      if (input.requestId) {
        const req = (
          await c.query(
            `SELECT *,expires_at>clock_timestamp() AS valid FROM owner_support_access_requests WHERE id=$1 FOR UPDATE`,
            [input.requestId],
          )
        ).rows[0];
        if (
          !req ||
          !req.valid ||
          req.customer_id !== this.customerId ||
          req.installation_id !== installation.installation_id ||
          req.operator_id !== input.operatorId ||
          req.purpose !== input.purpose ||
          input.minutes > req.minutes ||
          input.scopes.some((scope) => !req.scopes.includes(scope)) ||
          (
            await c.query('SELECT id FROM owner_support_grants WHERE request_id=$1', [
              input.requestId,
            ])
          ).rowCount
        )
          throw new ConsentError(
            'Support request expired, already approved or differs from the owner review.',
          );
      }
      const r = await c.query(
        `INSERT INTO owner_support_grants(id,account_id,customer_id,installation_id,operator_id,scopes,expires_at,purpose,request_id)
        VALUES($1,$2,$3,$4,$5,$6,now()+$7*interval '1 minute',$8,$9) RETURNING id,installation_id AS "installationId",expires_at AS "expiresAt",scopes,purpose`,
        [
          id,
          accountId,
          this.customerId,
          installation.installation_id,
          input.operatorId,
          [...new Set(input.scopes)],
          input.minutes,
          input.purpose,
          input.requestId ?? null,
        ],
      );
      await this.audit(
        'grant.created',
        id,
        accountId,
        input.operatorId,
        'Owner explicitly approved scoped support.',
        c,
      );
      await c.query('COMMIT');
      return r.rows[0];
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async list(accountId: string) {
    return {
      requests: (
        await this.pool.query(
          `SELECT r.id,r.operator_id AS "operatorId",r.operator_name AS "operatorName",r.purpose,r.scopes,r.minutes,r.expires_at AS "expiresAt" FROM owner_support_access_requests r WHERE r.expires_at>now() AND NOT EXISTS(SELECT 1 FROM owner_support_grants g WHERE g.request_id=r.id) ORDER BY r.created_at DESC LIMIT 100`,
        )
      ).rows,
      grants: (
        await this.pool.query(
          `SELECT id,installation_id AS "installationId",operator_id AS "operatorId",scopes,purpose,created_at AS "startsAt",request_id AS "requestId",
      expires_at AS "expiresAt",revoked_at AS "revokedAt" FROM owner_support_grants WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`,
          [accountId],
        )
      ).rows,
      audit: (
        await this.pool.query(
          'SELECT at,action,grant_id AS "grantId",operator_id AS "operatorId",detail FROM owner_support_audit WHERE account_id=$1 OR account_id IS NULL ORDER BY id DESC LIMIT 100',
          [accountId],
        )
      ).rows,
    };
  }

  async revoke(accountId: string, id: string) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(
        'SELECT id,operator_id FROM owner_support_grants WHERE id=$1 AND account_id=$2 FOR UPDATE',
        [id, accountId],
      );
      if (!r.rowCount) throw new ConsentError('Support grant not found.');
      await c.query(
        'UPDATE owner_support_grants SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1',
        [id],
      );
      await this.audit(
        'grant.revoked',
        id,
        accountId,
        r.rows[0].operator_id,
        'Owner revoked support access.',
        c,
      );
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async read<T>(
    b: {
      grantId: string;
      customerId: string;
      installationId: string;
      operatorId: string;
      ownerId?: string;
      action: 'accounts' | 'overview';
      reason: string;
    },
    fn: (owner: { id: string; email: string; displayName: string }) => Promise<T>,
  ) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      // Lock account before grant, matching the account-security invalidation trigger's order.
      const owner = (
        await c.query(
          `SELECT a.id,a.email,a.display_name AS "displayName",a.status,a.mfa_enabled
        FROM owner_accounts a JOIN owner_support_grants g ON g.account_id=a.id WHERE g.id=$1 FOR SHARE OF a`,
          [b.grantId],
        )
      ).rows[0];
      const g = (
        await c.query(
          'SELECT *, created_at<=clock_timestamp() AND expires_at>clock_timestamp() AS valid FROM owner_support_grants WHERE id=$1 FOR UPDATE',
          [b.grantId],
        )
      ).rows[0];
      const installation = (await c.query('SELECT installation_id FROM sync_installation')).rows[0]
        ?.installation_id;
      const invalid =
        !g ||
        !owner ||
        owner.status !== 'active' ||
        !owner.mfa_enabled ||
        g.revoked_at ||
        !g.valid ||
        !g.purpose ||
        g.purpose !== b.reason ||
        g.customer_id !== this.customerId ||
        b.customerId !== this.customerId ||
        g.installation_id !== b.installationId ||
        installation !== b.installationId ||
        g.operator_id !== b.operatorId ||
        !g.scopes.includes(b.action) ||
        (b.ownerId && b.ownerId !== owner.id);
      if (invalid) {
        await this.audit(
          g && !g.valid ? 'grant.expired' : 'access.denied',
          b.grantId,
          g?.account_id ?? null,
          b.operatorId,
          'Grant, scope, owner or installation refused.',
          c,
        );
        await c.query('COMMIT');
        throw new ConsentError('Owner support consent refused.');
      }
      const result = await fn({ id: owner.id, email: owner.email, displayName: owner.displayName });
      if (
        !(
          await c.query(
            'SELECT expires_at>clock_timestamp() AS valid FROM owner_support_grants WHERE id=$1',
            [b.grantId],
          )
        ).rows[0]?.valid
      ) {
        await this.audit(
          'grant.expired',
          b.grantId,
          owner.id,
          b.operatorId,
          'Grant expired during read.',
          c,
        );
        await c.query('COMMIT');
        throw new ConsentError('Support grant expired.');
      }
      await this.audit(
        'access.' + b.action,
        b.grantId,
        owner.id,
        b.operatorId,
        'Scoped read under active owner consent.',
        c,
      );
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
}
