import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { formatPaisa, paisa, parseRupees } from '@pharmapro/domain';
import type {
  BranchConnection,
  IpcResult,
  OrganizationStructure,
  ShiftSummary,
} from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { TextField, useFieldErrors } from '../../components/form';
import { Notice } from '../../components/Notice';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';

const money = (p: number) => formatPaisa(paisa(p));

/**
 * Join a branch (M6B): a NEW PC becomes an extra checkout counter of the main counter. Shown on
 * the first-run screen only (a PC with records can never become a counter).
 */
export function JoinBranchForm() {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const errors = useFieldErrors();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const r = await call('joinBranch', { address, code });
    setBusy(false);
    if (r.ok) setDone(r.data.message ?? 'Connected.');
    else {
      errors.set(r.error.fieldErrors ?? {});
      setMessage(r.error.fieldErrors ? null : r.error.message);
    }
  };
  if (done) return <Notice title="Connected to the main counter">{done}</Notice>;
  return (
    <form className="space-y-3" onSubmit={submit} noValidate data-testid="join-branch">
      <p className="text-ink-muted">
        On the main counter, a manager opens <strong>Settings › Organization &amp; branch</strong>,
        adds this counter and shows its pairing code. This PC then keeps no records of its own.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Main counter address"
          value={address}
          onChange={setAddress}
          error={errors.get('address')}
          hint="Shown on the main counter, e.g. 192.168.1.10"
          required
        />
        <TextField
          label="Pairing code"
          value={code}
          onChange={setCode}
          error={errors.get('code')}
          hint="10 letters and digits, valid 10 minutes"
          autoComplete="off"
          required
        />
      </div>
      {message && <Notice tone="warning">{message}</Notice>}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? 'Connecting…' : 'Connect this PC as a counter'}
      </Button>
    </form>
  );
}

/** Main counter: turn counter connections on/off, add counters, show pairing codes, revoke. */
export function CounterConnections({
  org,
  onChanged,
}: {
  org: OrganizationStructure;
  onChanged: (o: OrganizationStructure) => void;
}) {
  const [lan, setLan] = useState<IpcResult<'getLanStatus'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<IpcResult<'createPairingCode'> | null>(null);
  const [newCounter, setNewCounter] = useState({ code: '', name: '' });
  const errors = useFieldErrors();
  const load = useCallback(() => {
    void call('getLanStatus').then((r) => (r.ok ? setLan(r.data) : setError(r.error.message)));
  }, []);
  useEffect(load, [load]);
  if (!org.access.permissions.includes('counter.manage')) return null;

  const toggle = async () => {
    const r = await call('setLanEnabled', { enabled: !lan?.enabled });
    if (r.ok) {
      setLan(r.data);
      setError(null);
    } else setError(r.error.message);
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const r = await call('createCounter', {
      ...newCounter,
      code: newCounter.code.trim() || nextFree,
    });
    if (r.ok) {
      onChanged(r.data);
      setNewCounter({ code: '', name: '' });
      errors.set({});
    } else errors.set(r.error.fieldErrors ?? { name: r.error.message });
  };
  const pair = async (counterId: string) => {
    const r = await call('createPairingCode', { counterId });
    if (r.ok) setPairing(r.data);
    else setError(r.error.message);
  };
  const revoke = async (counterId: string) => {
    const reason = window.prompt('Why is this counter being removed? (recorded)');
    if (!reason || reason.trim().length < 3) return;
    const r = await call('revokeCounter', { counterId, reason });
    if (r.ok) onChanged(r.data);
    else setError(r.error.message);
  };
  const clients = org.counters.filter(
    (c) => c.branchId === org.localBranchId && c.kind === 'client',
  );
  const used = new Set(
    org.counters.filter((c) => c.branchId === org.localBranchId).map((c) => c.code),
  );
  let free = 2;
  while (used.has(String(free))) free++;
  const nextFree = String(free);

  return (
    <section className="rounded-2xl bg-surface shadow-md" data-testid="counter-connections">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Extra checkout counters</h2>
        {lan && (
          <Button
            size="sm"
            variant={lan.enabled ? 'secondary' : 'primary'}
            onClick={() => void toggle()}
          >
            {lan.enabled ? 'Turn off counter connections' : 'Turn on counter connections'}
          </Button>
        )}
      </div>
      <div className="space-y-3 px-5 py-4 text-sm">
        <p className="text-ink-muted">
          Extra PCs at this branch sell through this PC, which keeps the only records. If this PC is
          off, the other counters pause sales (nothing is recorded twice or lost).
        </p>
        {lan && (
          <p data-testid="lan-status">
            {lan.listening ? (
              <>
                <Chip tone="ok">On</Chip> Address for counters:{' '}
                <strong className="tabular">
                  {lan.addresses.join(', ') || 'no network'} (port {lan.port})
                </strong>
              </>
            ) : (
              <>
                <Chip>Off</Chip> No counter can connect.
              </>
            )}
          </p>
        )}
        {(error || lan?.error) && <Notice tone="warning">{error ?? lan?.error}</Notice>}
        {pairing && (
          <Notice title="Pairing code (valid 10 minutes, one use)">
            <p
              className="text-2xl font-semibold tracking-widest tabular"
              data-testid="pairing-code"
            >
              {pairing.code}
            </p>
            <p className="mt-1">
              On the new PC choose “Connect this PC to a branch’s main counter” and enter address{' '}
              <strong>{pairing.addresses[0] ?? '—'}</strong> and this code.
            </p>
            <p className="mt-1 break-all text-xs text-ink-subtle">
              This PC’s certificate: {pairing.fingerprint.match(/.{1,4}/g)?.join(' ')}
            </p>
          </Notice>
        )}
        <ul className="divide-y divide-line">
          {clients.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">
                {c.name} (no. {c.code})
              </span>
              <Chip
                tone={c.status === 'active' ? 'ok' : c.status === 'revoked' ? 'danger' : 'warn'}
              >
                {c.status === 'active'
                  ? 'Paired'
                  : c.status === 'revoked'
                    ? 'Removed'
                    : 'Not paired yet'}
              </Chip>
              {c.status !== 'revoked' && (
                <span className="ml-auto flex gap-2">
                  <Button size="sm" onClick={() => void pair(c.id)} disabled={!lan?.listening}>
                    {c.status === 'active' ? 'Pair a replacement PC' : 'Show pairing code'}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void revoke(c.id)}>
                    Remove
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        <form className="flex flex-wrap items-start gap-2" onSubmit={add} noValidate>
          <TextField
            label="Counter no."
            hint="No. 1 is this main counter"
            placeholder={nextFree}
            value={newCounter.code}
            onChange={(code) => setNewCounter((v) => ({ ...v, code }))}
            error={errors.get('code')}
            fieldClassName="w-28"
          />
          <TextField
            label="Name"
            value={newCounter.name}
            onChange={(name) => setNewCounter((v) => ({ ...v, name }))}
            error={errors.get('name')}
            fieldClassName="w-56"
          />
          <Button type="submit" className="mt-[26px]">
            Add counter
          </Button>
        </form>
      </div>
    </section>
  );
}

/** Shift and cash drawer at THIS counter (Q-87). */
export function ShiftSection() {
  const [shift, setShift] = useState<ShiftSummary | null | undefined>(undefined);
  const [float, setFloat] = useState('');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [approver, setApprover] = useState({ username: '', password: '' });
  const [needsApproval, setNeedsApproval] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [closed, setClosed] = useState<ShiftSummary | null>(null);
  const load = useCallback(() => {
    void call('getCurrentShift').then((r) =>
      r.ok ? setShift(r.data.shift) : setMessage(r.error.message),
    );
  }, []);
  useEffect(load, [load]);

  const open = async (e: FormEvent) => {
    e.preventDefault();
    const amount = parseRupees(float || '0');
    if (amount === null) return setMessage('Enter the cash in the drawer, e.g. 5000');
    const r = await call('openShift', { openingFloatPaisa: amount });
    if (r.ok) {
      setShift(r.data);
      setClosed(null);
      setMessage(null);
    } else setMessage(r.error.message);
  };
  const close = async (e: FormEvent) => {
    e.preventDefault();
    const amount = parseRupees(counted);
    if (amount === null || !shift) return setMessage('Enter the cash you counted, e.g. 12500');
    const r = await call('closeShift', {
      shiftId: shift.id,
      countedCashPaisa: amount,
      note,
      approval: needsApproval ? approver : null,
    });
    if (r.ok) {
      setClosed(r.data);
      setShift(null);
      setMessage(null);
      setNeedsApproval(false);
    } else {
      if (r.error.fieldErrors?.['approval']) setNeedsApproval(true);
      setMessage(r.error.message);
    }
  };

  return (
    <section className="rounded-2xl bg-surface shadow-md" data-testid="shift">
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">Shift &amp; cash drawer</h2>
      </div>
      <div className="space-y-3 px-5 py-4 text-sm">
        {closed && (
          <Notice title="Shift closed">
            Expected {money(closed.expectedCashPaisa)}, counted{' '}
            {money(closed.countedCashPaisa ?? 0)}, difference {money(closed.variancePaisa ?? 0)}
            {closed.approvedByName ? ` (approved by ${closed.approvedByName})` : ''}.
          </Notice>
        )}
        {shift === null && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={open} noValidate>
            <TextField
              label="Cash in the drawer now (Rs)"
              value={float}
              onChange={setFloat}
              inputMode="decimal"
              fieldClassName="w-56"
            />
            <Button type="submit" variant="primary">
              Open my shift
            </Button>
          </form>
        )}
        {shift && (
          <>
            <dl className="grid grid-cols-[12rem_1fr] gap-y-1.5" data-testid="shift-summary">
              <dt className="text-ink-subtle">Counter</dt>
              <dd>
                {shift.counterName} (no. {shift.counterCode}) · {shift.cashierName}
              </dd>
              <dt className="text-ink-subtle">Opened</dt>
              <dd>{formatDateTime(shift.openedAt)}</dd>
              <dt className="text-ink-subtle">Opening cash</dt>
              <dd className="tabular">{money(shift.openingFloatPaisa)}</dd>
              <dt className="text-ink-subtle">Cash sales</dt>
              <dd className="tabular">
                {money(shift.cashSalesPaisa)} ({shift.saleCount})
              </dd>
              <dt className="text-ink-subtle">Refunds</dt>
              <dd className="tabular">
                − {money(shift.refundsPaisa)} ({shift.refundCount})
              </dd>
              <dt className="font-semibold">Expected in drawer</dt>
              <dd className="font-semibold tabular">{money(shift.expectedCashPaisa)}</dd>
            </dl>
            <form className="space-y-2" onSubmit={close} noValidate>
              <div className="flex flex-wrap items-end gap-2">
                <TextField
                  label="Cash counted (Rs)"
                  value={counted}
                  onChange={setCounted}
                  inputMode="decimal"
                  fieldClassName="w-48"
                />
                <TextField label="Note" value={note} onChange={setNote} fieldClassName="w-72" />
              </div>
              {needsApproval && (
                <div className="flex flex-wrap items-end gap-2">
                  <TextField
                    label="Manager username"
                    value={approver.username}
                    onChange={(username) => setApprover((a) => ({ ...a, username }))}
                    fieldClassName="w-48"
                  />
                  <TextField
                    label="Manager password"
                    type="password"
                    value={approver.password}
                    onChange={(password) => setApprover((a) => ({ ...a, password }))}
                    fieldClassName="w-48"
                  />
                </div>
              )}
              <Button type="submit">Close my shift</Button>
            </form>
          </>
        )}
        {message && <Notice tone="warning">{message}</Notice>}
        <p className="text-xs text-ink-subtle">
          A difference larger than {money(shift?.varianceApprovalPaisa ?? 50_000)} needs a manager’s
          approval and a note.
        </p>
      </div>
    </section>
  );
}

/** Footer indicator on a LAN counter: is the main counter reachable? */
export function BranchConnectionChip() {
  const [c, setC] = useState<BranchConnection | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () =>
      void call('getBranchConnection').then((r) => {
        if (alive && r.ok) setC(r.data);
      });
    tick();
    const id = window.setInterval(tick, 10_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  if (!c || c.mode !== 'client') return null;
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5 truncate"
      data-testid="branch-connection"
      role="status"
    >
      <span
        aria-hidden
        className={`size-2 rounded-full ${c.state === 'connected' ? 'bg-ok-600' : 'bg-danger-600'}`}
      />
      {c.state === 'connected'
        ? `Main counter connected${c.roundTripMs !== null ? ` · ${c.roundTripMs} ms` : ''}`
        : c.state === 'revoked'
          ? 'This counter was removed from the branch'
          : 'Main counter unreachable — sales paused on this counter'}
    </span>
  );
}
