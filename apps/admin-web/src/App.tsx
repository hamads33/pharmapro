import {
  CalendarClock,
  ChartColumn,
  Clock,
  Cloud,
  Boxes,
  LayoutDashboard,
  MonitorSmartphone,
  ReceiptText,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { ConnectionStatus, describeConnection } from './components/ConnectionStatus';
import { Callout, cx, Dot, Empty, KpiShell, Panel } from './components/ui';
import { useApiHealth } from './lib/useApiHealth';
import type { ApiConnection } from './lib/useApiHealth';

type PageId = 'overview' | 'sales' | 'stock' | 'alerts' | 'sync';

const NAV: Array<{ id: PageId; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'sales', label: 'Sales', icon: ReceiptText },
  { id: 'stock', label: 'Stock', icon: Boxes },
  { id: 'alerts', label: 'Low stock & expiry', icon: CalendarClock },
  { id: 'sync', label: 'Sync & device', icon: MonitorSmartphone },
];

/** Owner dashboard (read-only). In M0 there is no synced data, so every view says so. */
export function App() {
  const [page, setPage] = useState<PageId>('overview');
  const { connection, refresh } = useApiHealth();

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-10 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden
              className="flex size-8 items-center justify-center rounded-lg bg-accent-600 text-white"
            >
              <svg
                viewBox="0 0 20 20"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              >
                <path d="M10 4v12M4 10h12" />
              </svg>
            </div>
            <div className="leading-tight">
              <p className="text-[15px] font-semibold text-ink">PharmaPro</p>
              <p className="text-xs text-ink-subtle">Owner dashboard · read-only</p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <ConnectionStatus connection={connection} onRefresh={refresh} />
            <span
              className="hidden rounded-lg border border-dashed border-line-strong px-2.5 py-1.5 text-xs text-ink-subtle md:inline"
              title="Owner sign-in (DASH-01) is built in M3"
            >
              Sign-in not yet available
            </span>
          </div>
        </div>
        <nav
          aria-label="Dashboard sections"
          className="mx-auto max-w-7xl overflow-x-auto px-2 sm:px-4"
        >
          <ul className="flex gap-1">
            {NAV.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={page === item.id ? 'page' : undefined}
                  onClick={() => setPage(item.id)}
                  className={cx(
                    'relative flex h-10 items-center gap-2 px-3 text-sm font-medium whitespace-nowrap',
                    page === item.id ? 'text-accent-700' : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <item.icon aria-hidden className="size-4" />
                  {item.label}
                  {page === item.id && (
                    <span
                      aria-hidden
                      className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent-600"
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6">
        <Freshness connection={connection} />
        {page === 'overview' && <Overview connection={connection} />}
        {page === 'sales' && (
          <PageShell
            title="Sales"
            description="Synced bills and daily totals from the pharmacy desktop."
          >
            <Panel title="Synced sales">
              <Empty icon={<ReceiptText aria-hidden />} title="No sales have been synced">
                The checkout desktop has not sent any sales. Bills appear here after cloud sync is
                built (M3) and the desktop has connected.
              </Empty>
            </Panel>
          </PageShell>
        )}
        {page === 'stock' && (
          <PageShell
            title="Stock"
            description="Snapshot of stock on hand as last reported by the desktop. The dashboard never changes stock."
          >
            <Panel title="Stock snapshot">
              <Empty icon={<Boxes aria-hidden />} title="No stock snapshot yet">
                Stock is recorded on the desktop (M1) and reported here once sync exists (M3).
              </Empty>
            </Panel>
          </PageShell>
        )}
        {page === 'alerts' && (
          <PageShell
            title="Low stock & expiry"
            description="Medicines to reorder and batches close to expiry, from the last synced snapshot."
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Low stock">
                <Empty icon={<Boxes aria-hidden />} title="No data">
                  Nothing has been synced yet.
                </Empty>
              </Panel>
              <Panel title="Expiring soon">
                <Empty icon={<CalendarClock aria-hidden />} title="No data">
                  Nothing has been synced yet.
                </Empty>
              </Panel>
            </div>
          </PageShell>
        )}
        {page === 'sync' && <SyncPage connection={connection} />}
      </main>
    </div>
  );
}

function PageShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-0.5 text-sm text-ink-subtle">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** Sync freshness as reported by the API (M3A); null when the API cannot say. */
function syncOf(connection: ApiConnection) {
  if (connection.state !== 'reachable') return null;
  const s = connection.health.checks.sync;
  return s.status === 'not_configured' ? null : s;
}
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');

function Freshness({ connection }: { connection: ApiConnection }) {
  if (connection.state === 'unreachable' || connection.state === 'invalid') {
    return (
      <Callout tone="warning" title="Cannot reach the PharmaPro cloud API">
        Figures cannot be loaded. This does not affect billing at the pharmacy, which works offline.
        Check the API address or try again later.
      </Callout>
    );
  }
  const sync = syncOf(connection);
  if (sync && sync.status !== 'not_enrolled')
    return (
      <Callout
        tone={sync.status === 'receiving' ? 'info' : 'warning'}
        title={
          sync.status === 'receiving'
            ? 'Receiving data from the checkout desktop'
            : sync.status === 'inconsistent'
              ? 'Cloud data failed a consistency check: do not rely on it'
              : 'Cloud data may be out of date'
        }
      >
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <Clock aria-hidden className="size-3.5" /> Last data from checkout desktop:{' '}
            <strong className="font-semibold text-ink">{when(sync.lastBatchAt)}</strong>
          </span>
          <span>{sync.detail} Business pages arrive in M3B.</span>
        </span>
      </Callout>
    );
  return (
    <Callout tone="info" title="No data has been synced from the pharmacy yet">
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <Clock aria-hidden className="size-3.5" /> Last sync from checkout desktop:{' '}
          <strong className="font-semibold text-ink">never</strong>
        </span>
        <span>
          Everything here will show the time it was last synced, and stale data will be flagged.
        </span>
      </span>
    </Callout>
  );
}

function Overview({ connection }: { connection: ApiConnection }) {
  const sync = syncOf(connection);
  return (
    <PageShell
      title="Overview"
      description="Business summary from the last synced data. Read-only: sales and stock are recorded only at the pharmacy."
    >
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiShell label="Sales today" note="No synced sales" />
        <KpiShell label="Bills today" note="No synced sales" />
        <KpiShell label="Low-stock items" note="No stock snapshot" />
        <KpiShell label="Batches expiring in 90 days" note="No stock snapshot" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title="Sales trend">
          <Empty icon={<ChartColumn aria-hidden />} title="No sales to chart">
            A daily sales chart appears once synced sales exist. Dashes above mean “no data”, not
            zero.
          </Empty>
        </Panel>
        <Panel title="Checkout desktop">
          <dl className="divide-y divide-line text-sm">
            {[
              ['Sync', sync ? sync.status.replace('_', ' ') : 'Not paired'],
              ['Last data received', sync ? when(sync.lastBatchAt) : 'Never'],
              ['Queued at desktop', 'Shown in the desktop Sync Center'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-ink-subtle">{k}</dt>
                <dd className="text-right font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </PageShell>
  );
}

function SyncPage({ connection }: { connection: ApiConnection }) {
  const d = describeConnection(connection);
  const health = connection.state === 'reachable' ? connection.health : null;
  const sync = syncOf(connection);
  const rows: Array<[string, ReactNode]> = [
    [
      'Cloud API',
      <span key="api" className="inline-flex items-center gap-2">
        <Dot tone={d.tone} /> {d.label}
      </span>,
    ],
    ['Detail', d.detail],
    ['API version', health?.version ?? '—'],
    ['Database', health ? health.checks.database.status.replace('_', ' ') : '—'],
    ['Desktop sync', sync ? sync.status.replace('_', ' ') : health ? 'Not available' : '—'],
    ['Detail (sync)', sync?.detail ?? '—'],
    ['Last data received', sync ? when(sync.lastBatchAt) : '—'],
    [
      'Initial upload',
      sync ? (sync.initialSyncComplete ? 'Complete' : 'In progress or not started') : '—',
    ],
    [
      'Last comparison with desktop',
      sync?.lastReconciliation
        ? `${sync.lastReconciliation.matched ? 'Matched' : 'DID NOT MATCH'} · ${when(sync.lastReconciliation.checkedAt)}`
        : 'Never',
    ],
  ];
  return (
    <PageShell
      title="Sync & device"
      description="Connection between the pharmacy desktop and the cloud. Status is read live from the API."
    >
      <Panel title="Status" action={<Cloud aria-hidden className="size-4 text-ink-subtle" />}>
        <dl className="divide-y divide-line text-sm">
          {rows.map(([k, v]) => (
            <div
              key={k}
              className="grid grid-cols-[9rem_1fr] gap-3 px-4 py-2.5 sm:grid-cols-[12rem_1fr]"
            >
              <dt className="text-ink-subtle">{k}</dt>
              <dd className="font-medium break-words text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </PageShell>
  );
}
