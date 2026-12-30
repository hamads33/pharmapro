import { Bell, CalendarClock, CalendarDays, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ReminderSettings, expiryCutoff } from '@pharmapro/contracts';
import { Button } from '../../components/Button';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { useToast } from '../../components/Toast';

const event = 'pharmapro-reminders';
function storage(user: string) {
  return 'dismissed-reminders-' + user;
}
function read(user: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(storage(user)) || '[]') as string[];
  } catch {
    return [];
  }
}
function useCenter() {
  const center = useIpcQuery('getNotifications', {});
  const reload = center.reload;
  useEffect(() => {
    const timer = window.setInterval(reload, 30000);
    window.addEventListener(event, reload);
    window.addEventListener('focus', reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(event, reload);
      window.removeEventListener('focus', reload);
    };
  }, [reload]);
  return center;
}
export function NotificationBell({ userId, open }: { userId: string; open: () => void }) {
  const center = useCenter();
  const toast = useToast();
  const shown = useRef(new Set<string>());
  const due = useMemo(
    () => center.data?.due.filter((r) => !read(userId).includes(r.key)) ?? [],
    [center.data, userId],
  );
  useEffect(() => {
    const fresh = due.filter((r) => !shown.current.has(r.key));
    if (!fresh.length) return;
    for (const item of fresh) shown.current.add(item.key);
    toast(
      'warn',
      fresh.length === 1
        ? fresh[0]!.title
        : fresh.length + ' reminders due. Open Notifications to review.',
    );
  }, [due, toast]);
  return (
    <button
      onClick={open}
      aria-label={'Notifications, ' + due.length + ' due'}
      title="Notifications"
      className="relative flex size-11 items-center justify-center rounded-full bg-surface hover:bg-surface-muted"
    >
      <Bell className="size-5" />
      {!!due.length && (
        <span className="absolute -right-1 -top-1 rounded-full bg-night px-1.5 text-xs text-on-night">
          {due.length}
        </span>
      )}
    </button>
  );
}
const field = 'h-10 min-w-0 rounded-xl border border-line-strong bg-surface px-3 text-sm text-ink';
const card = 'space-y-3 rounded-2xl border border-line bg-surface p-4';
const calendarDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const pakistanTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function AlertPreview({ today, settings }: { today: string; settings: ReminderSettings }) {
  if (!settings.enabled)
    return (
      <p className="text-sm text-ink-muted">
        Daily expiry checks are off. Custom reminders still follow their own schedules.
      </p>
    );
  const tomorrow = pakistanTime.format(new Date()) >= settings.time;
  const check = tomorrow ? expiryCutoff(today, { days: 1 }) : today;
  const cutoff = expiryCutoff(check, settings);
  const time = new Date(check + 'T' + settings.time + ':00Z').toLocaleTimeString('en-US', {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  });
  const months = settings.window?.mode === 'months' ? settings.window.months : 0;
  return (
    <div role="status" className="space-y-2 rounded-xl bg-surface-sunken p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex gap-2">
          <CalendarClock className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
          <div>
            <p className="text-xs text-ink-muted">
              Next daily check · {tomorrow ? 'Tomorrow' : 'Today'}
            </p>
            <p className="text-sm font-semibold">
              {calendarDate.format(Date.parse(check))} · {time} PKT
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <CalendarDays className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
          <div>
            <p className="text-xs text-ink-muted">In-stock batches expiring on or before</p>
            <p className="text-sm font-semibold">{calendarDate.format(Date.parse(cutoff))}</p>
          </div>
        </div>
      </div>
      <p className="text-xs text-ink-muted">
        {months % 1 !== 0 && 'Half a month adds 15 days. '}
        {settings.window?.mode === 'date'
          ? 'This date stays fixed.'
          : 'The cutoff moves daily.'}{' '}
        You’ll see an alert only when stock matches.
      </p>
    </div>
  );
}
export function NotificationSettings() {
  const center = useCenter();
  const { user } = useAuth();
  const toast = useToast();
  const [edit, set] = useState<ReminderSettings | null>(null);
  const [busy, lock] = useState(false);
  const data = center.data;
  if (!data)
    return <p>{center.status === 'error' ? center.error.message : 'Loading notifications…'}</p>;
  const s = edit ?? data.settings;
  const due = data.due.filter((r) => !read(user.id).includes(r.key));
  const mode = s.window?.mode ?? 'days';
  const valid = ReminderSettings.safeParse(s).success;
  const validWindow = ReminderSettings.safeParse({ ...s, custom: [] }).success;
  async function save() {
    if (!valid || busy) return;
    lock(true);
    try {
      const r = await call('saveReminders', s);
      if (!r.ok) {
        toast('error', r.error.message);
        return;
      }
      set(null);
      window.dispatchEvent(new Event(event));
      toast('ok', 'Notification settings saved');
    } finally {
      lock(false);
    }
  }
  function dismiss(key: string) {
    localStorage.setItem(storage(user.id), JSON.stringify([...read(user.id).slice(-499), key]));
    window.dispatchEvent(new Event(event));
  }
  return (
    <>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-xl bg-surface p-3 shadow-sm">
        <div>
          <h2 className="text-xl font-semibold">Notifications</h2>
          <p className="text-xs text-ink-muted">
            Pakistan time · In-app alerts while an admin is signed in
          </p>
        </div>
        <Button variant="primary" disabled={!edit || !valid || busy} onClick={() => void save()}>
          Save settings
        </Button>
      </div>
      {!valid && (
        <p role="alert">
          {validWindow
            ? 'Enter a name, date and time for each reminder.'
            : 'Choose an alert time and a valid date, 1–730 days or 0.5–24 months in half-month steps.'}
        </p>
      )}
      {edit && edit.revision !== data.settings.revision && (
        <Button onClick={() => set(null)}>Load newer settings and discard edits</Button>
      )}
      {!!due.length && (
        <section className={card}>
          <strong>Due now · {due.length}</strong>
          {due.map((r) => (
            <div key={r.key} className="flex items-center justify-between gap-2">
              <div className="min-w-0 break-words text-sm">
                {r.title}
                <small className="block text-ink-muted">{r.when}</small>
              </div>
              <Button size="sm" onClick={() => dismiss(r.key)}>
                Dismiss
              </Button>
            </div>
          ))}
        </section>
      )}
      <fieldset className={card} disabled={busy}>
        <div className="flex items-center justify-between">
          <strong>Expiry alerts</strong>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={(e) => set({ ...s, enabled: e.target.checked })}
            />
            Daily check
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Alert window
            <select
              className={field}
              value={mode}
              onChange={(e) => {
                const base = { ...s };
                delete base.window;
                const next = {
                  ...base,
                  days: s.days >= 1 && s.days <= 730 && Number.isInteger(s.days) ? s.days : 90,
                };
                set(
                  e.target.value === 'months'
                    ? { ...next, window: { mode: 'months', months: 3 } }
                    : e.target.value === 'date'
                      ? {
                          ...next,
                          window: {
                            mode: 'date',
                            date: validWindow ? expiryCutoff(data.today, s) : data.today,
                          },
                        }
                      : next,
                );
              }}
            >
              <option value="days">Days</option>
              <option value="months">Calendar months</option>
              <option value="date">Exact date</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {s.window?.mode === 'date' ? (
              <>
                Include expiry through
                <input
                  type="date"
                  className={field}
                  value={s.window.date}
                  onChange={(e) => set({ ...s, window: { mode: 'date', date: e.target.value } })}
                />
              </>
            ) : s.window?.mode === 'months' ? (
              <>
                Months before expiry
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  max={24}
                  className={field}
                  value={s.window.months || ''}
                  onChange={(e) =>
                    set({ ...s, window: { mode: 'months', months: Number(e.target.value) } })
                  }
                />
              </>
            ) : (
              <>
                Days before expiry
                <input
                  type="number"
                  min={1}
                  max={730}
                  className={field}
                  value={s.days || ''}
                  onChange={(e) => set({ ...s, days: Number(e.target.value) })}
                />
              </>
            )}
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Alert time
            <input
              type="time"
              className={field}
              value={s.time}
              onChange={(e) => set({ ...s, time: e.target.value })}
            />
          </label>
        </div>
        {validWindow && <AlertPreview today={data.today} settings={s} />}
        {data.total > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">
              Review {data.total} batches in the saved alert window
            </summary>
            {data.batches.map((b, i) => (
              <div key={i} className="flex justify-between gap-2 border-b border-line py-2 text-sm">
                <span>
                  {b.name} · {b.batch}
                </span>
                <span className="shrink-0">
                  {b.expiry < data.today ? 'Expired ' : ''}
                  {b.expiry}
                </span>
              </div>
            ))}
            {data.total > 100 && <p>Showing the first 100 by expiry date.</p>}
          </details>
        )}
      </fieldset>
      <fieldset className={card} disabled={busy}>
        <div className="flex items-center justify-between">
          <strong>Custom reminders</strong>
          <Button
            size="sm"
            disabled={s.custom.length >= 50}
            icon={<Plus className="size-4" />}
            onClick={() =>
              set({
                ...s,
                custom: [
                  {
                    id: crypto.randomUUID(),
                    enabled: true,
                    date: data.today,
                    title: '',
                    time: '09:00',
                    repeat: 'once',
                  },
                  ...s.custom,
                ],
              })
            }
          >
            Add reminder
          </Button>
        </div>
        {!s.custom.length && (
          <p className="text-sm text-ink-muted">
            Schedule supplier follow-ups, stock checks or closing tasks.
          </p>
        )}
        {s.custom.map((r) => {
          const patch = (v: Partial<typeof r>) =>
            set({ ...s, custom: s.custom.map((x) => (x.id === r.id ? { ...x, ...v } : x)) });
          return (
            <div key={r.id} className="space-y-2 border-t border-line pt-3">
              <div className="flex items-center gap-2">
                <input
                  className={field + ' flex-1'}
                  aria-label="Reminder name"
                  placeholder="e.g. Call supplier about pending delivery"
                  maxLength={120}
                  value={r.title}
                  onChange={(e) => patch({ title: e.target.value })}
                />
                <label className="flex gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => patch({ enabled: e.target.checked })}
                  />
                  Active
                </label>
                <Button
                  size="sm"
                  variant="danger"
                  aria-label="Remove reminder"
                  onClick={() => set({ ...s, custom: s.custom.filter((x) => x.id !== r.id) })}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <label className="flex flex-col gap-1">
                  Start date
                  <input
                    type="date"
                    className={field}
                    value={r.date}
                    onChange={(e) => patch({ date: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Reminder time
                  <input
                    className={field}
                    type="time"
                    value={r.time}
                    onChange={(e) => patch({ time: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  Repeat
                  <select
                    className={field}
                    value={r.repeat}
                    onChange={(e) => patch({ repeat: e.target.value as typeof r.repeat })}
                  >
                    <option value="once">Once</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </label>
              </div>
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
