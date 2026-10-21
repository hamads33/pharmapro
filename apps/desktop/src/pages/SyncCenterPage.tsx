import { CloudOff, RefreshCw } from 'lucide-react';
import type { SyncStatus } from '@pharmapro/contracts';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/PageHeader';
import { MilestoneTag } from '../components/PreviewBadge';
import { StatusIndicator, stateLabel } from '../components/StatusIndicator';
import type { Loadable } from '../lib/useSystemStatus';

export function SyncCenterPage({
  sync,
  onRefresh,
}: {
  sync: Loadable<SyncStatus>;
  onRefresh: () => void;
}) {
  const value = sync.state === 'loaded' ? sync.value : null;
  const rows: Array<[string, string]> = [
    [
      'Connection',
      value ? stateLabel[value.state] : sync.state === 'failed' ? sync.message : 'Checking…',
    ],
    [
      'Waiting to send',
      value?.pendingEvents === null || !value
        ? 'Outbox unavailable'
        : `${value.pendingEvents.toLocaleString('en-US')} completed ${value.pendingEvents === 1 ? 'sale' : 'sales'} (kept safely on this computer)`,
    ],
    ['Last successful sync', value?.lastSuccessAt ?? 'Never'],
    ['Last error', value?.lastError ?? 'None recorded'],
  ];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Sync Center"
        description="Sends completed sales and stock movements to the owner's cloud dashboard in the background. Checkout never waits for it."
        badges={<MilestoneTag milestone="M3" />}
        actions={
          <>
            <Button
              variant="ghost"
              icon={<RefreshCw aria-hidden className="size-4" />}
              onClick={onRefresh}
            >
              Refresh status
            </Button>
            <Button variant="secondary" disabled title="Nothing to send: sync is not set up">
              Retry now
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 px-6 py-5">
          <section className="rounded-xl border border-line bg-surface">
            <div className="flex items-center gap-3 border-b border-line px-5 py-4">
              <div className="flex size-10 items-center justify-center rounded-lg bg-surface-sunken text-ink-muted">
                <CloudOff aria-hidden className="size-5" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold">
                  <StatusIndicator
                    state={value?.state ?? (sync.state === 'failed' ? 'error' : 'checking')}
                    label={value ? `Cloud sync: ${stateLabel[value.state]}` : 'Cloud sync'}
                  />
                </h2>
                <p className="text-[13px] text-ink-subtle">
                  {value?.detail ?? 'Reading status from the desktop service…'}
                </p>
              </div>
            </div>
            <dl className="divide-y divide-line">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[14rem_1fr] px-5 py-2.5 text-sm">
                  <dt className="text-ink-subtle">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <Notice title="How sync will work">
            Each completed sale is saved locally first, together with a queued sync event, in one
            transaction. A background process sends queued events over HTTPS when online; the cloud
            ignores duplicates. Sync is not a backup — backups are configured separately.
          </Notice>
        </div>
      </div>
    </div>
  );
}
