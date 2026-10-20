import { RefreshCw } from 'lucide-react';
import { formatKarachiTime } from '@pharmapro/domain';
import type { ApiConnection } from '../lib/useApiHealth';
import { API_BASE_URL } from '../lib/useApiHealth';
import { Dot } from './ui';

export function describeConnection(c: ApiConnection): {
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
  label: string;
  detail: string;
} {
  switch (c.state) {
    case 'checking':
      return { tone: 'neutral', label: 'Checking cloud API…', detail: API_BASE_URL };
    case 'unreachable':
      return {
        tone: 'danger',
        label: 'Cloud API unreachable',
        detail: `No response from ${API_BASE_URL}`,
      };
    case 'invalid':
      return {
        tone: 'danger',
        label: 'Unexpected API response',
        detail: 'The server did not return a PharmaPro health report',
      };
    case 'reachable': {
      const db = c.health.checks.database;
      if (db.status === 'up')
        return {
          tone: 'ok',
          label: 'Cloud API online',
          detail: `Database up · ${db.latencyMs} ms`,
        };
      if (db.status === 'down')
        return { tone: 'danger', label: 'Cloud database down', detail: db.detail };
      return {
        tone: 'warn',
        label: 'Cloud database not set up',
        detail: 'API is running without a database',
      };
    }
  }
}

export function ConnectionStatus({
  connection,
  onRefresh,
}: {
  connection: ApiConnection;
  onRefresh: () => void;
}) {
  const d = describeConnection(connection);
  return (
    <div className="flex items-center gap-2" data-testid="api-status">
      <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px]">
        <Dot tone={d.tone} />
        <span className="font-medium text-ink">{d.label}</span>
        {connection.state !== 'checking' && (
          <span className="hidden text-xs text-ink-subtle sm:inline">
            · checked {formatKarachiTime(connection.checkedAt)}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onRefresh}
        aria-label="Check connection again"
        title="Check connection again"
        className="rounded-lg border border-line bg-surface p-2 text-ink-muted hover:bg-surface-muted"
      >
        <RefreshCw aria-hidden className="size-4" />
      </button>
    </div>
  );
}
