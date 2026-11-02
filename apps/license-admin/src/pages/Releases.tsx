import { useCallback, useEffect, useState } from 'react';
import { ApiError, fmt, get, post } from '../lib/api';
import { Button, Card, Field, Message, Pill, Select } from '../ui';

type Channel = 'internal' | 'pilot' | 'stable';
interface Release {
  id: string;
  channel: Channel;
  version: string;
  minFromVersion: string;
  schemaVersion: number;
  protocol: { min: number; max: number };
  artifact: { file: string; url: string; sha512: string; size: number };
  notes: string;
  status: 'draft' | 'published' | 'paused' | 'withdrawn';
  rolloutPercent: number;
  sequence: number;
  createdBy: string;
  createdAt: string;
  publishedBy: string | null;
  publishedAt: string | null;
}

const empty = {
  channel: 'internal' as Channel,
  version: '',
  minFromVersion: '0.1.0',
  schemaVersion: '17',
  protocolMin: '1',
  protocolMax: '1',
  url: '',
  sha512: '',
  size: '',
  notes: '',
};

/**
 * Releases (Phase 3): signed update metadata per channel, staged rollout, pause and withdraw.
 * Customer remote updates stay DISABLED in shipped builds; this page produces signed metadata
 * that only development-trust computers act on. Stable needs a second Super Admin to publish.
 */
export function ReleasesPage({
  canManage,
  canPublishStable,
}: {
  canManage: boolean;
  canPublishStable: boolean;
}) {
  const [items, setItems] = useState<Release[] | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState(empty);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => {
    get<{ releases: Release[] }>('/vendor/v1/releases').then(
      (r) => setItems(r.releases),
      (e: unknown) =>
        setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Could not load releases.' }),
    );
  }, []);
  useEffect(load, [load]);

  const act = async (path: string, body: unknown, done: string) => {
    setMsg(null);
    try {
      await post(path, body);
      setMsg({ ok: true, text: done });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Failed.' });
    }
    load();
  };
  const create = async () => {
    const file = decodeURIComponent(form.url.split('/').pop() ?? '');
    await act(
      '/vendor/v1/releases',
      {
        channel: form.channel,
        version: form.version.trim(),
        minFromVersion: form.minFromVersion.trim(),
        schemaVersion: Number(form.schemaVersion),
        protocol: { min: Number(form.protocolMin), max: Number(form.protocolMax) },
        artifact: {
          file,
          url: form.url.trim(),
          sha512: form.sha512.trim(),
          size: Number(form.size),
        },
        notes: form.notes,
      },
      `Draft ${form.version} created. Upload is verified when it is published.`,
    );
    setCreating(false);
    setForm(empty);
  };
  const may = (r: Release) => canManage && (r.channel !== 'stable' || canPublishStable);
  const set = (k: keyof typeof empty) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Releases</h1>
          <p className="text-sm text-ink-subtle">
            Signed update information per channel. Customer computers do not install remote updates
            yet; only development-trust computers act on these.
          </p>
        </div>
        {canManage && (
          <Button variant="primary" onClick={() => setCreating((c) => !c)}>
            {creating ? 'Cancel' : 'New release'}
          </Button>
        )}
      </div>
      <Message m={msg} />
      {creating && (
        <Card title="New release (draft)">
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Channel"
              value={form.channel}
              onChange={set('channel') as (v: Channel) => void}
              options={[
                ['internal', 'Internal'],
                ['pilot', 'Pilot'],
                ...(canPublishStable ? ([['stable', 'Stable']] as Array<[Channel, string]>) : []),
              ]}
            />
            <Field
              label="Version"
              value={form.version}
              onChange={set('version')}
              placeholder="0.1.40"
              required
            />
            <Field
              label="Upgrades from version (minimum)"
              value={form.minFromVersion}
              onChange={set('minFromVersion')}
            />
            <Field
              label="Database schema"
              value={form.schemaVersion}
              onChange={set('schemaVersion')}
            />
            <Field
              label="Counter protocol min"
              value={form.protocolMin}
              onChange={set('protocolMin')}
            />
            <Field
              label="Counter protocol max"
              value={form.protocolMax}
              onChange={set('protocolMax')}
            />
            <Field
              label="Installer URL (https, immutable)"
              value={form.url}
              onChange={set('url')}
              mono
            />
            <Field label="Size (bytes)" value={form.size} onChange={set('size')} mono />
          </div>
          <div className="mt-3 space-y-3">
            <Field
              label="SHA-512 (base64, from latest.yml)"
              value={form.sha512}
              onChange={set('sha512')}
              mono
            />
            <Field label="Release notes" value={form.notes} onChange={set('notes')} />
            <Button variant="primary" onClick={() => void create()}>
              Create draft
            </Button>
          </div>
        </Card>
      )}
      <Card>
        {!items ? (
          <p className="text-sm text-ink-subtle">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-ink-subtle">No releases yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-ink-subtle">
              <tr>
                <th className="py-2">Version</th>
                <th>Channel</th>
                <th>Status</th>
                <th>Rollout</th>
                <th>Protocol</th>
                <th>Published</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="py-2 font-medium">
                    {r.version}
                    <div className="text-xs text-ink-subtle">{r.artifact.file}</div>
                  </td>
                  <td>{r.channel}</td>
                  <td>
                    <Pill value={r.status} />
                  </td>
                  <td>{r.status === 'draft' ? '—' : `${r.rolloutPercent}%`}</td>
                  <td>
                    {r.protocol.min}–{r.protocol.max}
                  </td>
                  <td className="text-xs">{r.publishedAt ? fmt(r.publishedAt) : '—'}</td>
                  <td className="space-x-1 whitespace-nowrap text-right">
                    {r.status === 'draft' && may(r) && (
                      <Button
                        onClick={() =>
                          void act(
                            `/vendor/v1/releases/${r.id}/publish`,
                            { rolloutPercent: 10 },
                            `Published ${r.version} to 10 %.`,
                          )
                        }
                      >
                        Publish 10 %
                      </Button>
                    )}
                    {r.status === 'published' && may(r) && r.rolloutPercent < 100 && (
                      <Button
                        onClick={() =>
                          void act(
                            `/vendor/v1/releases/${r.id}/rollout`,
                            { percent: Math.min(100, r.rolloutPercent < 50 ? 50 : 100) },
                            'Rollout widened.',
                          )
                        }
                      >
                        Widen to {r.rolloutPercent < 50 ? 50 : 100} %
                      </Button>
                    )}
                    {r.status === 'published' && canManage && (
                      <Button
                        onClick={() =>
                          void act(
                            `/vendor/v1/releases/${r.id}/pause`,
                            {},
                            'Paused: no new offers.',
                          )
                        }
                      >
                        Pause
                      </Button>
                    )}
                    {r.status === 'paused' && may(r) && (
                      <Button
                        onClick={() =>
                          void act(`/vendor/v1/releases/${r.id}/resume`, {}, 'Resumed.')
                        }
                      >
                        Resume
                      </Button>
                    )}
                    {r.status !== 'draft' && r.status !== 'withdrawn' && canManage && (
                      <>
                        <Button
                          onClick={() =>
                            void act(
                              `/vendor/v1/releases/${r.id}/verify`,
                              {},
                              'Stored installer re-checked.',
                            )
                          }
                        >
                          Verify file
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => {
                            const reason = window.prompt('Why is this release withdrawn? (final)');
                            if (reason && reason.trim().length >= 3)
                              void act(
                                `/vendor/v1/releases/${r.id}/withdraw`,
                                { reason: reason.trim() },
                                'Withdrawn.',
                              );
                          }}
                        >
                          Withdraw
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
