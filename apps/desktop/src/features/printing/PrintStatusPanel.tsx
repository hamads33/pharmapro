import { CircleAlert, CircleCheck, Printer, RefreshCw, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PrintJobView } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import type { ChipTone } from '../../components/Chip';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import { newId } from '../../lib/ids';

const POLL_MS = 700;
const POLL_LIMIT = 120; // ~84 s; the main process times out a silent driver well before that

const STATUS: Record<PrintJobView['status'], { tone: ChipTone; label: string }> = {
  pending: { tone: 'warn', label: 'Not printed yet' },
  processing: { tone: 'accent', label: 'Printing…' },
  completed: { tone: 'ok', label: 'Sent to printer' },
  failed: { tone: 'danger', label: 'Print failed' },
  uncertain: { tone: 'danger', label: 'Check the paper' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};

const copyName = (j: PrintJobView) =>
  j.copyNumber === 1
    ? j.returnId
      ? 'Return receipt'
      : 'Receipt'
    : `Reprint · copy ${j.copyNumber}`;

/**
 * Receipt print status and actions for one sale (or, with `returnId`, one return receipt). Used on the "Sale saved" panel (compact) and in
 * the Sales history detail. Nothing here can create or change a sale: it only asks the main
 * process to print, retry, reprint (a marked copy) or record what a person saw on the printer.
 */
export function PrintStatusPanel({
  saleId,
  returnId = null,
  compact = false,
  onChanged,
}: {
  saleId: string;
  returnId?: string | null;
  compact?: boolean;
  onChanged?: () => void;
}) {
  const [jobs, setJobs] = useState<PrintJobView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [polls, setPolls] = useState(0);
  // One id per intended reprint: a double click repeats the same request (never two copies).
  const reprintId = useRef(newId());

  const load = useCallback(async () => {
    const r = await call('listPrintJobs', { saleId, returnId, filter: 'all', limit: 50 });
    if (r.ok) setJobs([...r.data.items].sort((a, b) => a.copyNumber - b.copyNumber));
    else setMessage(r.error.message);
    return r.ok ? r.data.items : [];
  }, [saleId, returnId]);

  useEffect(() => {
    let cancelled = false;
    void call('listPrintJobs', { saleId, returnId, filter: 'all', limit: 50 }).then((r) => {
      if (!cancelled && r.ok)
        setJobs([...r.data.items].sort((a, b) => a.copyNumber - b.copyNumber));
    });
    return () => {
      cancelled = true;
    };
  }, [saleId, returnId]);

  // While something is printing (e.g. the automatic print after a sale), refresh until it settles.
  const latest = jobs?.at(-1);
  const latestStatus = latest?.status;
  useEffect(() => {
    if (latestStatus && ['completed', 'failed', 'uncertain', 'cancelled'].includes(latestStatus)) {
      window.dispatchEvent(new Event('pos:printer-status'));
    }
  }, [latest?.id, latestStatus]);
  const active = jobs?.some((j) => j.status === 'pending' || j.status === 'processing') ?? false;
  const printing = jobs?.some((j) => j.status === 'processing') ?? false;
  const originalPending = jobs?.find((j) => j.copyNumber === 1)?.status === 'pending';
  useEffect(() => {
    if (!active || polls >= POLL_LIMIT || (originalPending && polls >= 3 && !printing)) return;
    const t = window.setTimeout(() => {
      void load().then(() => setPolls((p) => p + 1));
    }, POLL_MS);
    return () => window.clearTimeout(t);
  }, [active, polls, load, originalPending, printing]);

  const run = async (action: () => Promise<{ ok: boolean; error?: { message: string } }>) => {
    setBusy(true);
    setMessage(null);
    const r = await action();
    if (!r.ok) setMessage(r.error?.message ?? 'Something went wrong.');
    await load();
    setPolls(0);
    setBusy(false);
    onChanged?.();
    return r.ok;
  };

  if (!jobs) return <p className="text-xs text-ink-subtle">Reading receipt status…</p>;
  const original = jobs.find((j) => j.copyNumber === 1);
  const shown = compact ? jobs.filter((j) => j.copyNumber === 1) : jobs;

  return (
    <div className="space-y-2" aria-live="polite">
      {shown.map((job) => (
        <JobRow
          key={job.id}
          job={job}
          busy={busy}
          compact={compact}
          onPrint={() => run(() => call('printJob', { jobId: job.id }))}
          onResolve={(resolution) =>
            run(() => call('resolveUncertainPrint', { jobId: job.id, resolution }))
          }
        />
      ))}
      {!compact && original?.status === 'completed' && (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || printing}
          icon={<RotateCcw aria-hidden className="size-4" />}
          onClick={() =>
            void run(() =>
              call('reprintSale', { saleId, returnId, requestId: reprintId.current }),
            ).then((ok) => {
              if (ok) reprintId.current = newId();
            })
          }
        >
          {returnId ? 'Reprint return receipt' : 'Reprint receipt'}
        </Button>
      )}
      {message && (
        <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-danger-700">
          <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {message}
        </p>
      )}
    </div>
  );
}

function JobRow({
  job,
  busy,
  compact,
  onPrint,
  onResolve,
}: {
  job: PrintJobView;
  busy: boolean;
  compact: boolean;
  onPrint: () => void;
  onResolve: (r: 'printed' | 'not_printed') => void;
}) {
  const s = STATUS[job.status];
  const icon =
    job.status === 'completed' ? (
      <CircleCheck aria-hidden className="size-3.5" />
    ) : job.status === 'processing' ? (
      <RefreshCw aria-hidden className="size-3.5 animate-spin" />
    ) : job.status === 'failed' || job.status === 'uncertain' ? (
      <CircleAlert aria-hidden className="size-3.5" />
    ) : (
      <Printer aria-hidden className="size-3.5" />
    );
  return (
    <div className={cx(!compact && 'rounded-lg border border-line px-3 py-2')}>
      <div className="flex flex-wrap items-center gap-2">
        {!compact && <span className="text-[13px] font-semibold text-ink">{copyName(job)}</span>}
        <Chip tone={s.tone} icon={icon}>
          {compact
            ? `${job.returnId ? 'Return receipt' : 'Receipt'}: ${s.label.toLowerCase()}`
            : s.label}
        </Chip>
        {job.simulated && <Chip tone="neutral">Simulated printer — no paper</Chip>}
        {!compact && job.status === 'completed' && job.completedAt && (
          <span className="text-xs text-ink-subtle">
            {formatDateTime(job.completedAt)}
            {job.printerName && ` · ${job.printerName}`}
            {job.requestedByName && ` · by ${job.requestedByName}`}
          </span>
        )}
      </div>
      {job.lastError && job.status !== 'completed' && (
        <p className="mt-1 text-xs text-ink-muted" title={job.lastError}>
          {/* The sale screen shows the first sentence only, so the actions stay in view. */}
          {compact ? job.lastError.split(/(?<=\.) /)[0] : job.lastError}
        </p>
      )}
      {job.status === 'pending' && !compact && (
        <p className="mt-1 text-xs text-ink-subtle">
          The {job.returnId ? 'return' : 'sale'} is saved. Print the receipt when the printer is
          ready.
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {(job.status === 'pending' || job.status === 'failed') && (
          <Button
            size="sm"
            variant={job.status === 'failed' ? 'primary' : 'secondary'}
            disabled={busy}
            icon={<Printer aria-hidden className="size-4" />}
            onClick={onPrint}
          >
            {job.status === 'failed' ? 'Print again' : 'Print receipt'}
          </Button>
        )}
        {job.status === 'uncertain' && (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onResolve('printed')}
            >
              It printed
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onResolve('not_printed')}
            >
              It did not print
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
