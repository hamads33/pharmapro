import { Clock3, PauseCircle, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { TextField } from '../../components/form';
import { useToast } from '../../components/Toast';
import { call } from '../../lib/bridge';
import { cx } from '../../lib/cx';
import { formatDateTime } from '../../lib/format';
import type { CheckoutSession } from './useCheckoutSession';

/**
 * One slim strip above the scan field, only when there is something the cashier must know:
 * a paused clock (blocks sales), their restored bill, or someone else's parked bill.
 */
export function CheckoutNoticeStrip({
  session,
  isAdmin,
}: {
  session: CheckoutSession;
  isAdmin: boolean;
}) {
  const [clockOpen, setClockOpen] = useState(false);
  const [parkedSeen, setParkedSeen] = useState(false);
  const { clock, notices } = session;

  const items: ReactNode[] = [];
  if (clock?.state === 'rolled_back') {
    items.push(
      <StripItem key="clock" tone="danger" icon={<Clock3 aria-hidden className="size-4" />}>
        <span className="line-clamp-2 min-w-0">
          <strong className="font-semibold">Sales paused:</strong> the computer clock is{' '}
          {clock.behindMinutes.toLocaleString('en-US')} min behind the last recorded activity (
          {formatDateTime(clock.highWaterUtc)}), so expiry dates cannot be checked.
        </span>
        {isAdmin ? (
          <Button size="sm" variant="secondary" onClick={() => setClockOpen(true)}>
            Check clock…
          </Button>
        ) : (
          <span className="shrink-0 font-medium">Ask an administrator</span>
        )}
      </StripItem>,
    );
  }
  if (notices.restored) {
    const { lineCount, dropped } = notices.restored;
    items.push(
      <StripItem
        key="restored"
        tone="ok"
        icon={<RotateCcw aria-hidden className="size-4" />}
        onDismiss={session.dismissRestored}
      >
        <span className="line-clamp-2 min-w-0">
          <strong className="font-semibold">Your unfinished bill is back</strong> ({lineCount}{' '}
          {lineCount === 1 ? 'line' : 'lines'}, prices refreshed).
          {dropped.length > 0 &&
            ` Removed: ${dropped.map((d) => `${d.productName} ${d.reason}`).join('; ')}.`}
        </span>
      </StripItem>,
    );
  }
  if (notices.otherParked.length > 0 && !parkedSeen) {
    items.push(
      <StripItem
        key="parked"
        tone="neutral"
        icon={<PauseCircle aria-hidden className="size-4" />}
        onDismiss={() => setParkedSeen(true)}
      >
        <span className="line-clamp-2 min-w-0">
          {notices.otherParked
            .map(
              (p) =>
                `${p.cashierName} has an unfinished bill (${p.lineCount} ${p.lineCount === 1 ? 'line' : 'lines'})`,
            )
            .join(' · ')}{' '}
          — kept for them, not part of your bill.
        </span>
      </StripItem>,
    );
  }

  return (
    <>
      {items.length > 0 && <div className="shrink-0">{items}</div>}
      {isAdmin && (
        <ClockDialog open={clockOpen} session={session} onClose={() => setClockOpen(false)} />
      )}
    </>
  );
}

const stripTones = {
  danger: 'border-transparent bg-surface-sunken text-danger-700',
  ok: 'border-transparent bg-surface-sunken text-ok-700',
  neutral: 'border-line bg-surface-muted text-ink-muted',
} as const;

function StripItem({
  tone,
  icon,
  children,
  onDismiss,
}: {
  tone: keyof typeof stripTones;
  icon: ReactNode;
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        'flex min-h-9 items-center gap-2.5 border-b px-5 py-1 text-[13px]',
        stripTones[tone],
      )}
    >
      <span className="shrink-0">{icon}</span>
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="shrink-0 rounded p-1 hover:bg-black/5"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function ClockDialog({
  open,
  session,
  onClose,
}: {
  open: boolean;
  session: CheckoutSession;
  onClose: () => void;
}) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = session.clock;

  const confirm = async () => {
    setBusy(true);
    const r = await call('confirmClock', { confirmCorrect: true, note });
    setBusy(false);
    if (!r.ok) {
      setError(r.error.fieldErrors?.['note'] ?? r.error.message);
      return;
    }
    await session.refreshClock();
    toast('ok', 'Clock confirmed. Sales are open again.');
    setNote('');
    setError(null);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Check the computer clock"
      width="max-w-lg"
      initialFocus="#clock-note"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void confirm()} disabled={busy}>
            {busy ? 'Saving…' : 'The clock is correct now'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-muted">
        {clock && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-surface-muted px-3.5 py-2.5">
            <dt>This computer says</dt>
            <dd className="font-semibold text-ink tabular">{formatDateTime(clock.nowUtc)}</dd>
            <dt>Last recorded activity</dt>
            <dd className="font-semibold text-ink tabular">{formatDateTime(clock.highWaterUtc)}</dd>
          </dl>
        )}
        <p>
          Compare with a phone or another reliable clock. If the computer is wrong, fix the date and
          time in Windows first (Settings › Time &amp; language) and turn on automatic time.
        </p>
        <p>
          Confirm only when the computer shows the correct Pakistan date and time. Your name and
          note are recorded.
        </p>
        <TextField
          id="clock-note"
          label="What did you check?"
          value={note}
          onChange={(v) => {
            setNote(v);
            setError(null);
          }}
          error={error ?? undefined}
          placeholder="e.g. Matched my phone's time"
        />
      </div>
    </Dialog>
  );
}
