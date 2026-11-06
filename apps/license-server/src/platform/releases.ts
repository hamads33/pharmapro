import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { signReleaseManifest } from '@pharmapro/licensing';
import type { ReleaseChannel, ReleaseManifest, SignedReleaseManifest } from '@pharmapro/licensing';
import type { Pool } from '../db/pool';
import { inTransaction } from '../db/tx';
import { LicenseError } from '../licensing/service';
import type { Signer } from '../licensing/signer';
import type { VendorActor } from './service';

/**
 * Release management (Phase 3). Creates releases for an immutable installer artifact, publishes
 * them to a channel, and changes rollout (percentage, pause, withdraw). Every publish or rollout
 * change re-signs the manifest with the RELEASE key (sequence + 1). Production remote updates
 * stay disabled on the desktop: this service only produces signed metadata.
 */
/**
 * Reads the stored installer back from artifact storage (R2/CDN) and reports what is really
 * there. Publishing and re-verification compare it with the size and SHA-512 the release was
 * created with: what customers would download must be byte-for-byte the release that was signed.
 */
export type ArtifactProbe = (url: string) => Promise<{ size: number; sha512: string } | null>;

/** Production probe: streams the object over https and hashes it (never trusts headers). */
export const httpArtifactProbe: ArtifactProbe = async (url) => {
  if (!url.startsWith('https://')) return null;
  const { createHash } = await import('node:crypto');
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(900_000) });
  if (!res.ok || !res.body) return null;
  const h = createHash('sha512');
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    h.update(chunk);
    size += chunk.length;
  }
  return { size, sha512: h.digest('base64') };
};

export interface ReleaseInput {
  channel: ReleaseChannel;
  version: string;
  minFromVersion: string;
  schemaVersion: number;
  protocol: { min: number; max: number };
  artifact: { file: string; url: string; sha512: string; size: number };
  notes: string;
}

interface Row {
  id: string;
  channel: ReleaseChannel;
  version: string;
  min_from_version: string;
  schema_version: number;
  protocol_min: number;
  protocol_max: number;
  artifact_file: string;
  artifact_url: string;
  artifact_sha512: string;
  artifact_size: string | number;
  notes: string;
  status: 'draft' | 'published' | 'paused' | 'withdrawn';
  rollout_percent: number;
  sequence: number;
  signed_manifest: SignedReleaseManifest | null;
  signing_kid: string | null;
  created_by: string;
  created_at: Date;
  published_by: string | null;
  published_at: Date | null;
}

const out = (r: Row) => ({
  id: r.id,
  channel: r.channel,
  version: r.version,
  minFromVersion: r.min_from_version,
  schemaVersion: r.schema_version,
  protocol: { min: r.protocol_min, max: r.protocol_max },
  artifact: {
    file: r.artifact_file,
    url: r.artifact_url,
    sha512: r.artifact_sha512,
    size: Number(r.artifact_size),
  },
  notes: r.notes,
  status: r.status,
  rolloutPercent: r.rollout_percent,
  sequence: r.sequence,
  signingKid: r.signing_kid,
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
  publishedBy: r.published_by,
  publishedAt: r.published_at ? r.published_at.toISOString() : null,
});

export class ReleaseService {
  constructor(
    private readonly pool: Pool,
    /** The RELEASE signing key (separate from licence keys); null = cannot publish. */
    private readonly signer: Signer | null,
    private readonly now: () => Date = () => new Date(),
    /** null = storage verification not configured (development only; logged in audit). */
    private readonly probe: ArtifactProbe | null = null,
  ) {}

  private async probeMatches(r: Row): Promise<{ ok: boolean; detail: string }> {
    if (!this.probe) return { ok: true, detail: 'storage verification not configured' };
    let got: { size: number; sha512: string } | null = null;
    try {
      got = await this.probe(r.artifact_url);
    } catch {
      got = null;
    }
    if (!got) return { ok: false, detail: 'artifact unreachable' };
    if (got.size !== Number(r.artifact_size) || got.sha512 !== r.artifact_sha512)
      return { ok: false, detail: 'stored artifact differs from the release' };
    return { ok: true, detail: 'stored artifact matches' };
  }

  private async row(id: string): Promise<Row> {
    const r = (await this.pool.query<Row>('SELECT * FROM releases WHERE id = $1', [id])).rows[0];
    if (!r) throw new LicenseError(404, 'not_found', 'Release not found.');
    return r;
  }

  /**
   * Re-read the stored artifact. A mismatch on a live release pauses it immediately (no new
   * offers) and is audited; the release stays paused until a person investigates.
   */
  async verifyArtifact(actor: VendorActor, id: string) {
    const r = await this.row(id);
    const v = await this.probeMatches(r);
    if (!v.ok && r.status === 'published') {
      await this.change(actor, id, 'release.artifact_mismatch_paused', () => ({
        status: 'paused' as const,
        rollout: r.rollout_percent,
        reason: v.detail,
      }));
    } else {
      await inTransaction(this.pool, (c) =>
        this.audit(c, actor, v.ok ? 'release.artifact_verified' : 'release.artifact_mismatch', {
          releaseId: id,
          detail: v.detail,
        }),
      );
    }
    return { ok: v.ok, detail: v.detail, verified: !!this.probe };
  }

  private async audit(
    c: pg.PoolClient,
    actor: VendorActor,
    action: string,
    details: Record<string, unknown>,
  ) {
    await c.query(
      "INSERT INTO license_audit (actor, admin_id, action, details) VALUES ('vendor', $1, $2, $3)",
      [actor.adminId, action, JSON.stringify(details)],
    );
  }

  async list(channel?: ReleaseChannel) {
    const { rows } = await this.pool.query<Row>(
      `SELECT * FROM releases ${channel ? 'WHERE channel = $1' : ''} ORDER BY created_at DESC`,
      channel ? [channel] : [],
    );
    return rows.map(out);
  }

  async create(actor: VendorActor, input: ReleaseInput) {
    if (!input.artifact.file.includes(`-${input.version}-`))
      throw new LicenseError(
        400,
        'invalid_request',
        'The installer file name must carry the release version.',
      );
    if (input.protocol.max < input.protocol.min)
      throw new LicenseError(400, 'invalid_request', 'Protocol range is reversed.');
    return inTransaction(this.pool, async (c) => {
      const id = `rel_${randomBytes(12).toString('base64url')}`;
      try {
        await c.query(
          `INSERT INTO releases (id, channel, version, min_from_version, schema_version, protocol_min, protocol_max,
             artifact_file, artifact_url, artifact_sha512, artifact_size, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            id,
            input.channel,
            input.version,
            input.minFromVersion,
            input.schemaVersion,
            input.protocol.min,
            input.protocol.max,
            input.artifact.file,
            input.artifact.url,
            input.artifact.sha512,
            input.artifact.size,
            input.notes,
            actor.adminId,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw new LicenseError(
            409,
            'exists',
            `Version ${input.version} already exists on ${input.channel}.`,
          );
        throw e;
      }
      await this.audit(c, actor, 'release.created', {
        releaseId: id,
        channel: input.channel,
        version: input.version,
      });
      return id;
    });
  }

  /** Publish a draft with an initial rollout. Stable: Super Admin, not the release's author. */
  async publish(actor: VendorActor, id: string, rolloutPercent: number) {
    const v = await this.probeMatches(await this.row(id));
    if (!v.ok) {
      await inTransaction(this.pool, (c) =>
        this.audit(c, actor, 'release.publish_refused', { releaseId: id, detail: v.detail }),
      );
      throw new LicenseError(
        409,
        'artifact_mismatch',
        `The stored installer cannot be published: ${v.detail}.`,
      );
    }
    return this.change(actor, id, 'release.published', (r) => {
      if (r.status !== 'draft')
        throw new LicenseError(409, 'conflict', 'Only a draft can be published.');
      if (r.channel === 'stable') {
        if (actor.role !== 'super_admin')
          throw new LicenseError(
            403,
            'forbidden',
            'Only a Vendor Super Admin publishes to Stable.',
          );
        if (r.created_by === actor.adminId)
          throw new LicenseError(
            403,
            'separation_of_duties',
            'A different Super Admin must publish a Stable release you created.',
          );
      }
      return { status: 'published' as const, rollout: rolloutPercent, publish: true };
    });
  }

  async setRollout(actor: VendorActor, id: string, percent: number) {
    return this.change(actor, id, 'release.rollout_changed', (r) => {
      if (r.status === 'draft' || r.status === 'withdrawn')
        throw new LicenseError(409, 'conflict', `A ${r.status} release has no rollout.`);
      if (r.channel === 'stable' && actor.role !== 'super_admin')
        throw new LicenseError(
          403,
          'forbidden',
          'Only a Vendor Super Admin changes a Stable rollout.',
        );
      return { status: r.status, rollout: percent };
    });
  }

  /** Pause stops new offers (installed computers keep the version). Any release manager may pause. */
  async pause(actor: VendorActor, id: string) {
    return this.change(actor, id, 'release.paused', (r) => {
      if (r.status !== 'published')
        throw new LicenseError(409, 'conflict', 'Only a published release can be paused.');
      return { status: 'paused' as const, rollout: r.rollout_percent };
    });
  }

  async resume(actor: VendorActor, id: string) {
    return this.change(actor, id, 'release.resumed', (r) => {
      if (r.status !== 'paused')
        throw new LicenseError(409, 'conflict', 'Only a paused release can be resumed.');
      if (r.channel === 'stable' && actor.role !== 'super_admin')
        throw new LicenseError(
          403,
          'forbidden',
          'Only a Vendor Super Admin resumes a Stable release.',
        );
      return { status: 'published' as const, rollout: r.rollout_percent };
    });
  }

  /**
   * Withdraw: stop all new downloads and offers. Computers that already upgraded are NOT
   * downgraded (their database may have a newer schema); recovery is a newer fixed release.
   */
  async withdraw(actor: VendorActor, id: string, reason: string) {
    return this.change(actor, id, 'release.withdrawn', (r) => {
      if (r.status === 'draft' || r.status === 'withdrawn')
        throw new LicenseError(409, 'conflict', `A ${r.status} release cannot be withdrawn.`);
      return { status: 'withdrawn' as const, rollout: 0, reason };
    });
  }

  /** The newest published (or paused / withdrawn) signed manifest of a channel. Public data. */
  async currentManifest(channel: ReleaseChannel): Promise<SignedReleaseManifest | null> {
    const { rows } = await this.pool.query<{ signed_manifest: SignedReleaseManifest }>(
      `SELECT signed_manifest FROM releases WHERE channel = $1 AND status <> 'draft'
        ORDER BY sequence DESC LIMIT 1`,
      [channel],
    );
    return rows[0]?.signed_manifest ?? null;
  }

  private async change(
    actor: VendorActor,
    id: string,
    action: string,
    decide: (r: Row) => {
      status: Row['status'];
      rollout: number;
      publish?: boolean;
      reason?: string;
    },
  ) {
    if (!this.signer)
      throw new LicenseError(
        503,
        'unavailable',
        'No release-signing key is configured on this server.',
      );
    const signer = this.signer;
    return inTransaction(this.pool, async (c) => {
      const r = (await c.query<Row>('SELECT * FROM releases WHERE id = $1 FOR UPDATE', [id]))
        .rows[0];
      if (!r) throw new LicenseError(404, 'not_found', 'Release not found.');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['release-channel:' + r.channel]);
      const sequence = Number(
        (
          await c.query(
            'SELECT coalesce(max(sequence),0)+1 AS next FROM releases WHERE channel=$1',
            [r.channel],
          )
        ).rows[0].next,
      );
      const d = decide(r);
      if (!Number.isInteger(d.rollout) || d.rollout < 0 || d.rollout > 100)
        throw new LicenseError(400, 'invalid_request', 'Rollout must be 0–100 %.');
      const now = this.now();
      const publishedAt = now;
      const manifest: ReleaseManifest = {
        schema: 'pharmapro.release',
        v: 1,
        appId: 'pk.pharmapro.pos',
        kid: signer.kid,
        releaseId: r.id,
        channel: r.channel,
        version: r.version,
        minFromVersion: r.min_from_version,
        schemaVersion: r.schema_version,
        protocol: { min: r.protocol_min, max: r.protocol_max },
        artifact: {
          os: 'win32',
          arch: 'x64',
          file: r.artifact_file,
          url: r.artifact_url,
          sha512: r.artifact_sha512,
          size: Number(r.artifact_size),
        },
        rollout: {
          percent: d.rollout,
          paused: d.status === 'paused',
          withdrawn: d.status === 'withdrawn',
        },
        sequence: sequence,
        publishedAt: publishedAt.toISOString(),
        expiresAt: new Date(now.getTime() + 24 * 3600_000).toISOString(),
        notes: r.notes,
      };
      const signed = signReleaseManifest(manifest, signer);
      await c.query(
        `UPDATE releases SET status = $2, rollout_percent = $3, sequence = $4, signed_manifest = $5, signing_kid = $6,
           published_by = COALESCE(published_by, $7), published_at = COALESCE(published_at, $8), updated_at = now()
         WHERE id = $1`,
        [
          r.id,
          d.status,
          d.rollout,
          sequence,
          JSON.stringify(signed),
          signer.kid,
          d.publish ? actor.adminId : null,
          d.publish ? now : null,
        ],
      );
      await this.audit(c, actor, action, {
        releaseId: r.id,
        channel: r.channel,
        version: r.version,
        rollout: d.rollout,
        sequence: sequence,
        ...(d.reason ? { reason: d.reason } : {}),
      });
      return out((await c.query<Row>('SELECT * FROM releases WHERE id = $1', [r.id])).rows[0]!);
    });
  }
}
