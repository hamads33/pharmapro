import { formatDateTime } from '../lib/format';
import { Database } from 'lucide-react';
import type { AppInfo, LocalDatabaseStatus, SyncStatus } from '@pharmapro/contracts';
import type { Loadable } from '../lib/useSystemStatus';
import { StatusDot } from './StatusIndicator';
import { BranchConnectionChip } from '../features/lan/LanPanels';

export function StatusFooter({
  app,
  database,
  sync,
  onShowShortcuts,
}: {
  app: Loadable<AppInfo>;
  database: Loadable<LocalDatabaseStatus>;
  sync: Loadable<SyncStatus>;
  onShowShortcuts: () => void;
}) {
  const db =
    database.state === 'loading'
      ? { state: 'checking' as const, text: 'Local database: checking…' }
      : database.state === 'failed'
        ? { state: 'error' as const, text: `Local database: ${database.message}` }
        : database.value.state === 'ready'
          ? {
              state: 'ready' as const,
              text: `Local database ready · schema v${database.value.schemaVersion}`,
            }
          : database.value.state === 'remote'
            ? {
                state: 'ready' as const,
                text: `${database.value.counterName} · branch records on the main counter (${database.value.mainAddress})`,
              }
            : { state: 'error' as const, text: database.value.message };

  const lastSync =
    sync.state === 'loaded'
      ? sync.value.lastSuccessAt
        ? `Last sync ${formatDateTime(sync.value.lastSuccessAt)} · ${(sync.value.pendingEvents ?? 0).toLocaleString('en-US')} waiting`
        : sync.value.connection
          ? 'Cloud sync paired · not synced yet'
          : 'Cloud sync not set up · never synced'
      : 'Cloud sync status unavailable';

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-surface px-4 text-xs text-ink-subtle">
      <span className="inline-flex items-center gap-1.5 font-medium text-ink-muted">
        <span aria-hidden className="size-2 rounded-full bg-ok-600" />
        Offline cash sales on · receipts print after each sale is saved
      </span>
      <span className="inline-flex min-w-0 items-center gap-1.5" data-testid="db-status">
        <Database aria-hidden className="size-3.5" />
        <StatusDot state={db.state} className="size-2" />
        <span className="truncate">{db.text}</span>
      </span>
      <BranchConnectionChip />
      <span className="ml-auto hidden truncate lg:inline">{lastSync}</span>
      <span className="hidden tabular xl:inline">
        {app.state === 'loaded' ? `v${app.value.appVersion}` : ''}
      </span>
      <button
        type="button"
        onClick={onShowShortcuts}
        className="rounded px-1 font-medium text-ink-muted hover:text-ink"
      >
        F1 Shortcuts
      </button>
    </footer>
  );
}
