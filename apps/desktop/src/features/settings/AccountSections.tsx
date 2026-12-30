import { Check, KeyRound, LifeBuoy, Minus, Plus, ScrollText, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { UserSummary } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { SelectField, TextField, useFieldErrors } from '../../components/form';
import { ListTable } from '../../components/ListTable';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatDateTime } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';

function Card({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-surface shadow-md">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function UsersSection() {
  const { isAdmin, user } = useAuth();
  const toast = useToast();
  const users = useIpcQuery('listUsers', undefined);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<UserSummary | null>(null);
  const org = useIpcQuery('getOrganization', undefined);
  const branchId = org.data?.localBranchId ?? null;

  if (!isAdmin) {
    return (
      <Card title="Users & roles">
        <Notice>Only an administrator can manage staff accounts.</Notice>
      </Card>
    );
  }

  const setRole = async (u: UserSummary, role: string) => {
    if (!branchId) return;
    const r = await call('setUserBranchRole', {
      userId: u.id,
      branchId,
      role: role === '' ? null : (role as 'cashier' | 'branch_manager'),
    });
    if (r.ok) {
      toast(
        'ok',
        `${u.displayName}: ${role === '' ? 'no access at this branch' : ROLE_LABEL[role]}`,
      );
      users.reload();
    } else toast('warn', r.error.message);
  };

  const toggle = async (u: UserSummary) => {
    const r = await call('setUserActive', { userId: u.id, isActive: !u.isActive });
    if (r.ok) {
      toast('ok', `${r.data.displayName} is now ${r.data.isActive ? 'active' : 'deactivated'}`);
      users.reload();
    } else toast('warn', r.error.message);
  };

  return (
    <Card
      title="Users & roles"
      aside={
        <Button
          size="sm"
          variant="primary"
          icon={<Plus aria-hidden className="size-4" />}
          onClick={() => setCreating(true)}
        >
          Add user
        </Button>
      }
    >
      <p className="mb-3 text-[13px] text-ink-subtle">
        <strong className="font-semibold text-ink-muted">Cashiers</strong> can sign in, use checkout
        and view products and stock.{' '}
        <strong className="font-semibold text-ink-muted">Administrators</strong> can also change
        products, prices, suppliers, purchases, stock and users.
      </p>
      <div className="flex h-72 flex-col">
        <ListTable
          caption="Users"
          rows={users.data?.items ?? []}
          rowKey={(u) => u.id}
          loading={users.status === 'loading'}
          columns={[
            {
              key: 'name',
              header: 'Name',
              render: (u) => (
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {u.displayName}{' '}
                    {u.id === user.id && <span className="font-normal text-ink-subtle">(you)</span>}
                  </p>
                  <p className="truncate text-xs text-ink-subtle">{u.username}</p>
                </div>
              ),
            },
            {
              key: 'role',
              header: 'Role here',
              width: '12rem',
              render: (u) =>
                u.role === 'admin' ? (
                  <Chip tone="accent" icon={<ShieldCheck aria-hidden />}>
                    Administrator
                  </Chip>
                ) : (
                  <select
                    aria-label={`Role of ${u.displayName}`}
                    className="h-8 w-full rounded-full border border-line bg-surface px-3 text-[13px] font-medium"
                    value={u.branchRole ?? ''}
                    disabled={!branchId}
                    onChange={(e) => void setRole(u, e.target.value)}
                  >
                    <option value="cashier">Cashier</option>
                    <option value="branch_manager">Branch manager</option>
                    <option value="">No access at this branch</option>
                  </select>
                ),
            },
            {
              key: 'status',
              header: 'Status',
              width: '7rem',
              render: (u) =>
                u.isActive ? <Chip tone="ok">Active</Chip> : <Chip>Deactivated</Chip>,
            },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              width: '15rem',
              render: (u) => (
                <div className="flex justify-end gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<KeyRound aria-hidden className="size-4" />}
                    onClick={() => setResetting(u)}
                  >
                    Reset password
                  </Button>
                  {u.id !== user.id && (
                    <Button
                      size="sm"
                      variant={u.isActive ? 'danger' : 'secondary'}
                      onClick={() => void toggle(u)}
                    >
                      {u.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
          empty={<EmptyState title="No users">Add the first cashier.</EmptyState>}
        />
      </div>
      <CreateUserDialog
        open={creating}
        onClose={() => setCreating(false)}
        onSaved={(u) => {
          toast('ok', `Added ${u.role === 'admin' ? 'administrator' : 'cashier'} ${u.displayName}`);
          setCreating(false);
          users.reload();
        }}
      />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <PermissionMatrix />
    </Card>
  );
}

function CreateUserDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (u: UserSummary) => void;
}) {
  const [form, setForm] = useState({
    displayName: '',
    username: '',
    role: 'cashier' as 'cashier' | 'admin',
    password: '',
    confirmPassword: '',
  });
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();
  const set = (key: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [key]: v }));
    errors.clear(key);
  };
  const save = async () => {
    setBusy(true);
    const r = await call('createUser', form);
    setBusy(false);
    if (r.ok) {
      setForm({
        displayName: '',
        username: '',
        role: 'cashier',
        password: '',
        confirmPassword: '',
      });
      onSaved(r.data);
    } else errors.set(r.error.fieldErrors ?? { username: r.error.message });
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add user"
      initialFocus="input"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving…' : 'Add user'}
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Full name"
          required
          value={form.displayName}
          onChange={set('displayName')}
          error={errors.get('displayName')}
          fieldClassName="col-span-2"
        />
        <TextField
          label="Username"
          required
          value={form.username}
          onChange={set('username')}
          error={errors.get('username')}
        />
        <SelectField
          label="Role"
          value={form.role}
          onChange={(v) => setForm((f) => ({ ...f, role: v as 'cashier' | 'admin' }))}
          options={[
            { value: 'cashier', label: 'Cashier' },
            { value: 'admin', label: 'Administrator' },
          ]}
        />
        <TextField
          label="Password"
          type="password"
          required
          value={form.password}
          onChange={set('password')}
          error={errors.get('password')}
          hint="At least 8 characters"
        />
        <TextField
          label="Confirm password"
          type="password"
          required
          value={form.confirmPassword}
          onChange={set('confirmPassword')}
          error={errors.get('confirmPassword')}
        />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserSummary | null; onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();
  const save = async () => {
    if (!user) return;
    setBusy(true);
    const r = await call('resetUserPassword', {
      userId: user.id,
      password,
      confirmPassword: confirm,
    });
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { password: r.error.message });
    toast('ok', `New password set for ${user.displayName}`);
    setPassword('');
    setConfirm('');
    onClose();
  };
  return (
    <Dialog
      open={user !== null}
      onClose={onClose}
      title={`Reset password — ${user?.displayName ?? ''}`}
      width="max-w-md"
      initialFocus="input"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            Set new password
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField
          label="New password"
          type="password"
          value={password}
          onChange={setPassword}
          error={errors.get('password')}
          hint="At least 8 characters. Tell the person in private."
        />
        <TextField
          label="Confirm new password"
          type="password"
          value={confirm}
          onChange={setConfirm}
          error={errors.get('confirmPassword')}
        />
      </div>
    </Dialog>
  );
}

const ROLE_LABEL: Record<string, string> = {
  cashier: 'Cashier',
  branch_manager: 'Branch manager',
  admin: 'Administrator',
};

/** What each role may do. Mirrors the checks in the main process (the source of truth). */
const MATRIX: Array<{ group: string; rows: Array<[string, boolean, boolean, boolean]> }> = [
  {
    group: 'Counter',
    rows: [
      ['Sell, take payment, print receipts', true, true, true],
      ['Open and close own shift', true, true, true],
      ['Returns and refunds (with approval)', true, true, true],
      ['Approve a cash-drawer variance', false, true, true],
    ],
  },
  {
    group: 'Stock & buying',
    rows: [
      ['View products, stock and expiry', true, true, true],
      ['Add or edit products and prices', false, false, true],
      ['Purchases, suppliers and stock adjustments', false, false, true],
    ],
  },
  {
    group: 'Branch & people',
    rows: [
      ['Manage counters and pairing', false, true, true],
      ['Assign cashiers', false, true, true],
      ['Assign branch managers, add users, reset passwords', false, false, true],
      ['Branding, backup, licence and organization', false, false, true],
    ],
  },
];

function PermissionMatrix() {
  const cell = (on: boolean, label: string) =>
    on ? (
      <span
        aria-label={`${label}: allowed`}
        className="inline-flex size-6 items-center justify-center rounded-full bg-surface-sunken text-ok-700"
      >
        <Check aria-hidden className="size-3.5" strokeWidth={3} />
      </span>
    ) : (
      <span
        aria-label={`${label}: not allowed`}
        className="inline-flex size-6 items-center justify-center rounded-full bg-surface-sunken text-ink-subtle"
      >
        <Minus aria-hidden className="size-3.5" />
      </span>
    );
  return (
    <div
      className="mt-5 overflow-hidden rounded-2xl border border-line"
      data-testid="permission-matrix"
    >
      <table className="w-full text-[13px]">
        <caption className="bg-surface-sunken px-4 py-3 text-left text-[13px] font-semibold">
          Roles &amp; permissions
        </caption>
        <thead>
          <tr className="border-b border-line text-xs text-ink-subtle">
            <th className="px-4 py-2 text-left font-medium">Permission</th>
            {['Cashier', 'Branch manager', 'Administrator'].map((r) => (
              <th key={r} className="w-32 px-2 py-2 text-center font-medium">
                {r}
              </th>
            ))}
          </tr>
        </thead>
        {MATRIX.map((g) => (
          <tbody key={g.group}>
            <tr>
              <th
                colSpan={4}
                className="bg-surface-muted px-4 pt-3 pb-1 text-left text-[11px] font-semibold tracking-wider text-ink-subtle uppercase"
              >
                {g.group}
              </th>
            </tr>
            {g.rows.map(([label, c, m, a]) => (
              <tr key={label} className="border-t border-line/60">
                <td className="px-4 py-2">{label}</td>
                <td className="text-center">{cell(c, `Cashier, ${label}`)}</td>
                <td className="text-center">{cell(m, `Branch manager, ${label}`)}</td>
                <td className="text-center">{cell(a, `Administrator, ${label}`)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** Administrator recovery phrase: create (shown once) or replace. */
export function RecoveryPhraseCard() {
  const { user } = useAuth();
  const status = useIpcQuery('getRecoveryStatus', undefined);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const create = async () => {
    setBusy(true);
    const r = await call('createRecoveryPhrase');
    setBusy(false);
    if (!r.ok) return toast('warn', r.error.message);
    setShown(r.data.phrase);
    status.reload();
  };
  return (
    <Card
      title="Recovery phrase"
      aside={<LifeBuoy aria-hidden className="size-4 text-ink-subtle" />}
    >
      <p className="mb-3 max-w-2xl text-[13px] text-ink-subtle">
        Save your username and one-time phrase together in a safe place. Use Forgot password? to
        reset your login offline. Creating a new phrase cancels the old one.
      </p>
      {shown ? (
        <div className="space-y-3">
          <p className="font-medium select-all">Administrator username · {user.username}</p>
          <p
            data-testid="recovery-phrase"
            className="rounded-2xl bg-night px-5 py-4 font-mono text-lg tracking-[0.2em] text-on-night select-all"
          >
            {shown}
          </p>
          <Notice tone="warning">
            This is the only time the phrase is shown. Write it down now.
          </Notice>
          <Button variant="secondary" onClick={() => setShown(null)}>
            I have written it down
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {status.data?.hasPhrase ? (
            <Chip tone="ok">Set up {formatDateTime(status.data.createdAt!)}</Chip>
          ) : (
            <Chip tone="warn">Not set up</Chip>
          )}
          <Button variant="primary" disabled={busy} onClick={() => void create()}>
            {status.data?.hasPhrase ? 'Replace recovery phrase' : 'Create recovery phrase'}
          </Button>
        </div>
      )}
    </Card>
  );
}

export function MyAccountSection() {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);
  const errors = useFieldErrors();
  const set = (key: keyof typeof form) => (v: string) => {
    setForm((f) => ({ ...f, [key]: v }));
    errors.clear(key);
  };
  const save = async () => {
    setBusy(true);
    const r = await call('changeOwnPassword', form);
    setBusy(false);
    if (!r.ok) return errors.set(r.error.fieldErrors ?? { currentPassword: r.error.message });
    setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    toast('ok', 'Your password was changed');
  };
  return (
    <Card title="My account">
      <dl className="mb-4 grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
        <dt className="text-ink-subtle">Name</dt>
        <dd className="font-medium">{user.displayName}</dd>
        <dt className="text-ink-subtle">Username</dt>
        <dd className="font-medium">{user.username}</dd>
        <dt className="text-ink-subtle">Role</dt>
        <dd className="font-medium">{user.role === 'admin' ? 'Administrator' : 'Cashier'}</dd>
      </dl>
      <form
        className="grid max-w-xl grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Current password"
          type="password"
          value={form.currentPassword}
          onChange={set('currentPassword')}
          error={errors.get('currentPassword')}
          fieldClassName="col-span-2"
        />
        <TextField
          label="New password"
          type="password"
          value={form.newPassword}
          onChange={set('newPassword')}
          error={errors.get('newPassword')}
        />
        <TextField
          label="Confirm new password"
          type="password"
          value={form.confirmPassword}
          onChange={set('confirmPassword')}
          error={errors.get('confirmPassword')}
        />
        <div className="col-span-2">
          <Button type="submit" variant="secondary" disabled={busy}>
            Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ActivityLogSection() {
  const { isAdmin } = useAuth();
  const [entity, setEntity] = useState<string>('');
  const log = useIpcQuery('listAuditLog', { entityType: entity || null, limit: 300 });
  if (!isAdmin) {
    return (
      <Card title="Activity log">
        <Notice>Only an administrator can view the activity log.</Notice>
      </Card>
    );
  }
  return (
    <Card
      title="Activity log"
      aside={
        <select
          aria-label="Filter activity"
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
          className="h-8 rounded-full border border-line bg-surface px-2 text-[13px]"
        >
          <option value="">All activity</option>
          <option value="product">Products</option>
          <option value="purchase">Purchases</option>
          <option value="batch">Stock</option>
          <option value="supplier">Suppliers</option>
          <option value="user">Users & sign-in</option>
        </select>
      }
    >
      <p className="mb-3 text-[13px] text-ink-subtle">
        Append-only record of sign-ins and every change to products, prices, stock, purchases and
        users. Entries cannot be edited or deleted.
      </p>
      <div className="flex h-[26rem] flex-col">
        <ListTable
          caption="Activity log"
          total={log.data?.total}
          rows={log.data?.items ?? []}
          rowKey={(r) => String(r.id)}
          loading={log.status === 'loading' && !log.data}
          columns={[
            {
              key: 'when',
              header: 'When',
              width: '11rem',
              render: (r) => (
                <span className="text-[13px] tabular">{formatDateTime(r.occurredAt)}</span>
              ),
            },
            {
              key: 'who',
              header: 'User',
              width: '9rem',
              render: (r) => <span className="text-[13px]">{r.userName ?? '—'}</span>,
            },
            {
              key: 'what',
              header: 'Activity',
              render: (r) => (
                <span className="line-clamp-2 text-[13px]" title={r.summary}>
                  {r.summary}
                </span>
              ),
            },
          ]}
          empty={
            <EmptyState icon={<ScrollText aria-hidden />} title="No activity yet">
              Activity appears here as staff work.
            </EmptyState>
          }
        />
      </div>
    </Card>
  );
}

export function StockIntegrityCheck() {
  const { isAdmin } = useAuth();
  const [result, setResult] = useState<string | null>(null);
  if (!isAdmin) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        variant="secondary"
        onClick={async () => {
          const r = await call('checkStockIntegrity');
          setResult(
            !r.ok
              ? r.error.message
              : r.data.mismatches.length > 0
                ? `${r.data.mismatches.length} batch(es) do not match the ledger. Contact support before continuing.`
                : r.data.returnsProblems.length > 0
                  ? `Returns do not reconcile: ${r.data.returnsProblems.join('; ')}. Contact support before continuing.`
                  : `Stock ledger reconciles: ${r.data.checkedBatches} batches checked, returns and refunds match, no differences.`,
          );
        }}
      >
        Check stock ledger
      </Button>
      {result && (
        <p role="status" className="text-[13px] text-ink-muted">
          {result}
        </p>
      )}
    </div>
  );
}
