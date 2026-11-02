import { formatDateTime } from '../lib/format';
import { Kbd } from './Kbd';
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
              text: `Offline ready · schema v${database.value.schemaVersion}`,
            }
          : database.value.state === 'remote'
            ? {
                state: 'ready' as const,
                text: `${database.value.counterName} · branch records on the main counter (${database.value.mainAddress})`,
              }
            : { state: 'error' as const, text: database.value.message };

  return (
    <footer className="flex h-8 shrink-0 items-center gap-5 border-t border-line bg-surface px-4 text-xs text-ink-muted">
      <span
        className="inline-flex min-w-0 items-center gap-1.5"
        data-testid="db-status"
        title={
          sync.state === 'loaded'
            ? sync.value.lastSuccessAt
              ? `Last cloud sync ${formatDateTime(sync.value.lastSuccessAt)}`
              : 'Cloud sync not set up. Sales work fully offline.'
            : undefined
        }
      >
        <StatusDot state={db.state} className="size-2" />
        <span className="truncate">{db.text}</span>
      </span>
      <BranchConnectionChip />
      <span className="ml-auto tabular">
        {app.state === 'loaded' ? `v${app.value.appVersion}` : ''}
      </span>
      <button
        type="button"
        onClick={onShowShortcuts}
        className="inline-flex items-center gap-1 rounded px-1 font-medium text-ink-muted transition-colors duration-150 hover:text-ink"
      >
        <Kbd>F1</Kbd> Shortcuts
      </button>
    </footer>
  );
}
