import type pg from 'pg';
import { SYNC_LIMITS, SYNC_PROTOCOL_VERSION, SYNC_SPEC_VERSION } from '@pharmapro/contracts';
import type {
  SyncBatchRequest,
  SyncErrorCode,
  SyncEvent,
  SyncTableSpec,
} from '@pharmapro/contracts';
import {
  hashSecret,
  newDeviceId,
  newPairingCode,
  newSecret,
  normalizePairingCode,
  sameHash,
  sha256Hex,
  stableStringify,
} from './crypto';
import { validateEvent } from './validate';

export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    readonly status: number,
    message: string,
    readonly extra: { expectedSeq?: number; seq?: number } = {},
  ) {
    super(message);
  }
}

export interface DeviceRow {
  id: string;
  installation_id: string;
  name: string;
  status: 'active' | 'revoked';
  secret_hash: Buffer;
  pending_secret_hash: Buffer | null;
}

const q = (ident: string) => `"${ident}"`;

/** Test hook: called after each stored event inside the ingestion transaction. */
export type IngestHook = (seq: number) => Promise<void> | void;

export class SyncService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly hooks: { afterEvent?: IngestHook } = {},
  ) {}

  // -------------------------------------------------------------------------------------------
  // Pairing, enrollment, credentials (operator CLI + device endpoints)
  // -------------------------------------------------------------------------------------------

  /** Operator: creates a one-time pairing code (shown once; only its hash is stored). */
  async createPairingCode(
    minutes: number = SYNC_LIMITS.pairingCodeMinutes,
  ): Promise<{ code: string; expiresAt: Date }> {
    const code = newPairingCode();
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    await this.pool.query(
      'INSERT INTO sync_pairing_codes (code_hash, expires_at) VALUES ($1, $2)',
      [hashSecret(normalizePairingCode(code)), expiresAt],
    );
    return { code, expiresAt };
  }

  async enroll(input: {
    pairingCode: string;
    installationId: string;
    deviceName: string;
    appVersion: string;
  }): Promise<{ deviceId: string; token: string; expectedSeq: number }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const code = await client.query<{ expires_at: Date; used_at: Date | null }>(
        'SELECT expires_at, used_at FROM sync_pairing_codes WHERE code_hash = $1 FOR UPDATE',
        [hashSecret(normalizePairingCode(input.pairingCode))],
      );
      const c = code.rows[0];
      if (!c || c.used_at || c.expires_at.getTime() < Date.now())
        throw new SyncError(
          'pairing_failed',
          401,
          'The pairing code is wrong, expired or already used.',
        );
      await client.query('LOCK TABLE sync_installation IN SHARE ROW EXCLUSIVE MODE');
      const inst = await client.query<{ installation_id: string; accepted_through_seq: number }>(
        'SELECT installation_id, accepted_through_seq FROM sync_installation',
      );
      const existing = inst.rows[0];
      if (existing && existing.installation_id !== input.installationId)
        throw new SyncError(
          'installation_mismatch',
          409,
          'This cloud already holds data from a different checkout installation. Only one installation is supported.',
        );
      const active = await client.query('SELECT 1 FROM sync_devices WHERE status = $1', ['active']);
      if (active.rowCount)
        throw new SyncError(
          'already_enrolled',
          409,
          'A device is already paired. Revoke it on the server before pairing again.',
        );
      if (!existing)
        await client.query(
          'INSERT INTO sync_installation (installation_id, app_version) VALUES ($1, $2)',
          [input.installationId, input.appVersion],
        );
      const deviceId = newDeviceId();
      const secret = newSecret();
      await client.query(
        `INSERT INTO sync_devices (id, installation_id, name, secret_hash, status) VALUES ($1, $2, $3, $4, 'active')`,
        [deviceId, input.installationId, input.deviceName, hashSecret(secret)],
      );
      await client.query(
        'UPDATE sync_pairing_codes SET used_at = now(), device_id = $2 WHERE code_hash = $1',
        [hashSecret(normalizePairingCode(input.pairingCode)), deviceId],
      );
      await client.query('COMMIT');
      return {
        deviceId,
        token: `${deviceId}.${secret}`,
        expectedSeq: (existing?.accepted_through_seq ?? 0) + 1,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Verifies a device token. A pending (rotated) secret is promoted on first use. */
  async authenticate(deviceId: string, secret: string): Promise<DeviceRow> {
    const r = await this.pool.query<DeviceRow>('SELECT * FROM sync_devices WHERE id = $1', [
      deviceId,
    ]);
    const d = r.rows[0];
    const h = hashSecret(secret);
    if (!d) throw new SyncError('unauthorized', 401, 'Unknown device.');
    const current = sameHash(d.secret_hash, h);
    const pending = sameHash(d.pending_secret_hash, h);
    if (!current && !pending)
      throw new SyncError('unauthorized', 401, 'Invalid device credential.');
    if (d.status !== 'active') throw new SyncError('revoked', 403, 'This device has been revoked.');
    if (pending) {
      await this.pool.query(
        `UPDATE sync_devices SET secret_hash = pending_secret_hash, pending_secret_hash = NULL, rotated_at = now()
          WHERE id = $1 AND pending_secret_hash = $2`,
        [deviceId, h],
      );
      d.secret_hash = h;
      d.pending_secret_hash = null;
    }
    await this.pool.query('UPDATE sync_devices SET last_seen_at = now() WHERE id = $1', [deviceId]);
    return d;
  }

  /** Issues a new secret; the old one keeps working until the new one is first used. */
  async rotate(device: DeviceRow): Promise<string> {
    const secret = newSecret();
    await this.pool.query(
      'UPDATE sync_devices SET pending_secret_hash = $2 WHERE id = $1 AND status = $3',
      [device.id, hashSecret(secret), 'active'],
    );
    return `${device.id}.${secret}`;
  }

  async revoke(deviceId: string | 'active'): Promise<number> {
    const r = await this.pool.query(
      `UPDATE sync_devices SET status = 'revoked', revoked_at = now(), pending_secret_hash = NULL
        WHERE status = 'active' AND ($1 = 'active' OR id::text = $1)`,
      [deviceId],
    );
    return r.rowCount ?? 0;
  }

  async listDevices() {
    const r = await this.pool.query(
      'SELECT id, name, status, enrolled_at, revoked_at, rotated_at, last_seen_at FROM sync_devices ORDER BY enrolled_at',
    );
    return r.rows;
  }

  async deviceState(device: DeviceRow) {
    const r = await this.pool.query<{ accepted_through_seq: number }>(
      'SELECT accepted_through_seq FROM sync_installation WHERE installation_id = $1',
      [device.installation_id],
    );
    return {
      deviceId: device.id,
      status: device.status,
      acceptedThroughSeq: r.rows[0]?.accepted_through_seq ?? 0,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Ingestion
  // -------------------------------------------------------------------------------------------

  private async recordRejected(device: DeviceRow, code: string, reason: string, event?: SyncEvent) {
    await this.pool
      .query(
        'INSERT INTO sync_rejected_events (device_id, seq, event_id, code, reason, event) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          device.id,
          event?.seq ?? null,
          event?.eventId ?? null,
          code,
          reason.slice(0, 1000),
          event ? JSON.stringify(event).slice(0, SYNC_LIMITS.maxEventBytes * 2) : null,
        ],
      )
      .catch(() => undefined);
  }

  static eventHash(e: SyncEvent): string {
    return sha256Hex(
      stableStringify({
        eventId: e.eventId,
        table: e.table,
        op: e.op,
        key: e.key,
        data: e.data,
        origin: e.origin,
        createdAt: e.createdAt,
      }),
    );
  }

  /**
   * Stores one batch in ONE transaction: every event or none. Duplicates (retries after a lost
   * response) are verified byte-for-byte by hash and skipped. A gap is refused. The installation
   * row is locked, so concurrent retries of the same batch are serialised and stored once.
   */
  async ingest(device: DeviceRow, batch: SyncBatchRequest) {
    if (batch.protocol !== SYNC_PROTOCOL_VERSION || batch.specVersion !== SYNC_SPEC_VERSION) {
      await this.recordRejected(
        device,
        'unsupported_version',
        `protocol ${batch.protocol} / spec ${batch.specVersion}`,
      );
      throw new SyncError(
        'unsupported_version',
        422,
        `This cloud service supports sync protocol ${SYNC_PROTOCOL_VERSION}, table spec ${SYNC_SPEC_VERSION}. Update the server or the desktop.`,
      );
    }
    if (batch.installationId !== device.installation_id)
      throw new SyncError(
        'installation_mismatch',
        409,
        'This device belongs to a different installation.',
      );
    const events = batch.events;
    for (let i = 1; i < events.length; i++)
      if (events[i]!.seq !== events[0]!.seq + i)
        throw new SyncError(
          'invalid_request',
          400,
          'Events must be in order with consecutive sequence numbers.',
        );
    const specs: SyncTableSpec[] = [];
    for (const e of events) {
      const v = validateEvent(e);
      if (!v.ok) {
        await this.recordRejected(device, 'rejected_event', v.reason, e);
        throw new SyncError('rejected_event', 422, `Event ${e.seq} was rejected: ${v.reason}`, {
          seq: e.seq,
        });
      }
      specs.push(v.spec);
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inst = await client.query<{ accepted_through_seq: number }>(
        'SELECT accepted_through_seq FROM sync_installation WHERE installation_id = $1 FOR UPDATE',
        [device.installation_id],
      );
      const dev = await client.query<{ status: string }>(
        'SELECT status FROM sync_devices WHERE id = $1 FOR SHARE',
        [device.id],
      );
      if (dev.rows[0]?.status !== 'active')
        throw new SyncError('revoked', 403, 'This device has been revoked.');
      const accepted = inst.rows[0]!.accepted_through_seq;
      if (events[0]!.seq > accepted + 1)
        throw new SyncError('sequence_gap', 409, `The cloud expects event ${accepted + 1} next.`, {
          expectedSeq: accepted + 1,
        });

      let stored = 0;
      let duplicates = 0;
      for (const [i, e] of events.entries()) {
        const hash = SyncService.eventHash(e);
        if (e.seq <= accepted) {
          const prior = await client.query<{ payload_hash: string }>(
            'SELECT payload_hash FROM sync_events WHERE installation_id = $1 AND seq = $2',
            [device.installation_id, e.seq],
          );
          if (prior.rows[0]?.payload_hash !== hash)
            throw new SyncError(
              'event_conflict',
              409,
              `Event ${e.seq} differs from the one already stored.`,
              {
                seq: e.seq,
              },
            );
          duplicates++;
          continue;
        }
        const ins = await client.query(
          `INSERT INTO sync_events (installation_id, seq, event_id, table_name, op, row_key, data, origin, payload_hash,
             local_created_at, device_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (event_id) DO NOTHING`,
          [
            device.installation_id,
            e.seq,
            e.eventId,
            e.table,
            e.op,
            e.key,
            e.data === null ? null : JSON.stringify(e.data),
            e.origin,
            hash,
            e.createdAt,
            device.id,
          ],
        );
        if (ins.rowCount === 0)
          throw new SyncError(
            'event_conflict',
            409,
            `Event id of ${e.seq} was already used by another event.`,
            {
              seq: e.seq,
            },
          );
        await this.project(client, specs[i]!, e);
        stored++;
        await this.hooks.afterEvent?.(e.seq);
      }
      const through = Math.max(accepted, events.at(-1)!.seq);
      await client.query(
        `UPDATE sync_installation SET accepted_through_seq = $2, last_batch_at = now(), snapshot_through_seq = $3,
            local_schema_version = $4, app_version = $5 WHERE installation_id = $1`,
        [
          device.installation_id,
          through,
          batch.snapshotThroughSeq,
          batch.localSchemaVersion,
          batch.appVersion,
        ],
      );
      await client.query(
        'INSERT INTO sync_batches (device_id, first_seq, last_seq, stored, duplicates) VALUES ($1, $2, $3, $4, $5)',
        [device.id, events[0]!.seq, events.at(-1)!.seq, stored, duplicates],
      );
      await client.query('COMMIT');
      return { acceptedThroughSeq: through, stored, duplicates };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof SyncError && error.code === 'event_conflict')
        await this.recordRejected(
          device,
          error.code,
          error.message,
          events.find((e) => e.seq === error.extra.seq),
        );
      if (error instanceof SyncError) throw error;
      // A projection that fails (e.g. a constraint) is a rejected event, kept for investigation.
      const reason = error instanceof Error ? error.message : String(error);
      // SQLSTATE class 22 (data exception) / 23 (constraint): the data, not the connection.
      if (/^(22|23)/.test((error as { code?: string }).code ?? '')) {
        await this.recordRejected(device, 'rejected_event', reason);
        throw new SyncError(
          'rejected_event',
          422,
          `The cloud could not store this batch: ${reason}`,
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /** Applies one accepted event to its projection. */
  private async project(client: pg.PoolClient, spec: SyncTableSpec, e: SyncEvent) {
    const table = q(`store_${spec.name}`);
    const key = q(spec.key);
    if (e.op === 'delete') {
      await client.query(`DELETE FROM ${table} WHERE ${key}::text = $1 AND _seq < $2`, [
        e.key,
        e.seq,
      ]);
      return;
    }
    const cols = Object.keys(spec.columns);
    const values = cols.map((c) => (e.data as Record<string, unknown>)[c] ?? null);
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(', ');
    const colList = cols.map(q).join(', ');
    if (e.op === 'upsert') {
      await client.query(
        `INSERT INTO ${table} (${colList}, _seq) VALUES (${placeholders}, $${cols.length + 1})
         ON CONFLICT (${key}) DO UPDATE SET ${cols.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')},
           _seq = EXCLUDED._seq, _synced_at = now() WHERE ${table}._seq < EXCLUDED._seq`,
        [...values, e.seq],
      );
      return;
    }
    const ins = await client.query(
      `INSERT INTO ${table} (${colList}, _seq) VALUES (${placeholders}, $${cols.length + 1})
       ON CONFLICT (${key}) DO NOTHING`,
      [...values, e.seq],
    );
    if (ins.rowCount === 0) {
      // Same immutable record again (e.g. after a re-snapshot): it must be identical.
      const existing = await client.query(
        `SELECT ${colList} FROM ${table} WHERE ${key}::text = $1`,
        [e.key],
      );
      const row = existing.rows[0] as Record<string, unknown>;
      const differs = cols.some((c, i) => (row[c] ?? null) !== values[i]);
      if (differs)
        throw new SyncError(
          'event_conflict',
          409,
          `${spec.name} ${e.key} is immutable and already stored with different values.`,
          {
            seq: e.seq,
          },
        );
      return;
    }
    if (spec.name === 'stock_movements') await this.applyMovement(client, e);
  }

  /** The cloud computes balances from movements and records (never hides) any disagreement. */
  private async applyMovement(client: pg.PoolClient, e: SyncEvent) {
    const m = e.data as {
      id: number;
      batch_id: string;
      product_id: string;
      quantity_base: number;
      balance_after_base: number;
    };
    const prev = await client.query<{ quantity_base: number; last_movement_id: number }>(
      'SELECT quantity_base, last_movement_id FROM store_batch_balances WHERE batch_id = $1 FOR UPDATE',
      [m.batch_id],
    );
    const before = prev.rows[0]?.quantity_base ?? 0;
    const after = before + m.quantity_base;
    const issue = (problem: string) =>
      client.query(
        'INSERT INTO sync_integrity_issues (seq, table_name, row_key, problem) VALUES ($1, $2, $3, $4)',
        [e.seq, 'stock_movements', e.key, problem],
      );
    if (prev.rows[0] && m.id <= prev.rows[0].last_movement_id)
      await issue(
        `movement ${m.id} arrived after movement ${prev.rows[0].last_movement_id} of the same batch`,
      );
    if (after !== m.balance_after_base)
      await issue(
        `batch ${m.batch_id}: cloud balance ${after} but the desktop recorded ${m.balance_after_base}`,
      );
    if (after < 0) await issue(`batch ${m.batch_id}: balance below zero (${after})`);
    await client.query(
      `INSERT INTO store_batch_balances (batch_id, product_id, quantity_base, movement_count, last_movement_id)
       VALUES ($1, $2, $3, 1, $4)
       ON CONFLICT (batch_id) DO UPDATE SET quantity_base = $3, movement_count = store_batch_balances.movement_count + 1,
         last_movement_id = greatest(store_batch_balances.last_movement_id, $4)`,
      [m.batch_id, m.product_id, after, m.id],
    );
  }
}
