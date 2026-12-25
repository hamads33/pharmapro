import { useEffect, useState } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';
import * as Secure from 'expo-secure-store';
import type { OwnerApi, OwnerMe, Page, BatchRow } from '../api';
import { freshnessLabel, karachiToday } from '../format';
import { C, F } from '../theme';
import { Icon } from '../Icon';
import { Button, Card, Loading, ErrorBox, FadeIn, Segmented, T, Badge } from '../ui';
import { useLoad } from '../useLoad';
import { at, defaults, dismiss, due, expiryCutoff, expiring, ready, scope } from './reminders';
import type { Preferences, Plan } from './reminders';

type Props = { api: OwnerApi; me: OwnerMe };
const web = Platform.OS === 'web';
const listeners = new Set<(k: string) => void>();
async function load(key: string): Promise<Preferences> {
  const raw = web ? sessionStorage.getItem(key) : await Secure.getItemAsync(key);
  if (!raw) return defaults;
  const data = JSON.parse(raw) as Preferences;
  if (!ready(data) || !Array.isArray(data.dismissed))
    throw Error('Could not read the reminders on this phone.');
  return data;
}
async function persist(key: string, data: Preferences) {
  const text = JSON.stringify(data);
  if (web) sessionStorage.setItem(key, text);
  else await Secure.setItemAsync(key, text);
  listeners.forEach((fn) => fn(key));
}
function usePrefs({ api, me }: Props) {
  const key = scope(api.baseUrl, me.account.id);
  const prefs = useLoad(async () => ({ key, settings: await load(key) }), [key]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = (k: string) => {
      if (k === key) void prefs.reload();
    };
    listeners.add(update);
    const timer = setInterval(() => setNow(new Date()), 30000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setNow(new Date());
    });
    return () => {
      listeners.delete(update);
      clearInterval(timer);
      sub.remove();
    };
  }, [key, prefs.reload]);
  const settings = prefs.data?.key === key ? prefs.data.settings : null;
  return { key, prefs, settings, events: settings ? due(settings, now) : [] };
}
async function schedule(key: string, s: Preferences) {
  if (web) return;
  const n = await import('expo-notifications');
  const channelId = 'owner-review';
  const type = n.SchedulableTriggerInputTypes;
  const prefix = key + '.';
  for (const q of await n.getAllScheduledNotificationsAsync()) {
    if (q.identifier.startsWith(prefix)) await n.cancelScheduledNotificationAsync(q.identifier);
  }
  if (!s.phone) return;
  if (Platform.OS === 'android')
    await n.setNotificationChannelAsync(channelId, {
      name: 'Owner reminders',
      importance: n.AndroidImportance.DEFAULT,
    });
  if (!(await n.requestPermissionsAsync()).granted)
    throw Error(
      'Notifications are blocked. Allow notifications in your phone settings, then save again.',
    );
  const list = s.review
    ? [
        ...s.plans,
        { id: 'expiry', time: s.time, date: karachiToday(), repeat: 'daily', active: true },
      ]
    : s.plans;
  for (const p of list) {
    if (!p.active) continue;
    const date = new Date(at(p.date, p.time));
    if (p.repeat === 'once' && date.getTime() <= Date.now()) continue;
    const hour = date.getHours(),
      minute = date.getMinutes();
    await n.scheduleNotificationAsync({
      identifier: prefix + p.id,
      content: { title: 'PharmaPro', body: 'Open the app to review your reminders.' },
      trigger:
        p.repeat === 'once'
          ? { type: type.DATE, date, channelId }
          : p.repeat === 'daily'
            ? { type: type.DAILY, hour, minute, channelId }
            : { type: type.WEEKLY, weekday: date.getDay() + 1, hour, minute, channelId },
    });
  }
}
export function ReminderBell(props: Props & { onPress: () => void }) {
  const { events } = usePrefs(props);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={'Notifications, ' + events.length + ' due'}
      onPress={props.onPress}
      style={st.bell}
    >
      <Icon name="bell" size={20} />
      {events.length > 0 && (
        <View style={st.dot}>
          <T color={C.white} size={11} w="bold">
            {events.length}
          </T>
        </View>
      )}
    </Pressable>
  );
}
function BatchReview({ api, cutoff }: { api: OwnerApi; cutoff: string }) {
  const [page, setPage] = useState(1);
  const query = useLoad(
    () => api.read<Page<BatchRow>>('inventory/batches', { filter: 'in_stock', page, pageSize: 25 }),
    [api, page],
  );
  const data = query.data;
  if (query.error) return <ErrorBox message={query.error} onRetry={query.reload} />;
  if (query.busy || !data) return <Loading />;
  const rows = expiring(data.items, cutoff);
  const status = freshnessLabel(data.freshness);
  return (
    <Card style={st.card}>
      <View style={st.row}>
        <T w="semibold" size={17}>
          Stock to review
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh batches"
          onPress={query.reload}
          hitSlop={10}
        >
          <Icon name="refresh-cw" size={17} />
        </Pressable>
      </View>
      <Badge tone={status.tone}>{status.text}</Badge>
      {data.problems.map((p, i) => (
        <T key={i} color={C.warn}>
          {p}
        </T>
      ))}
      {!rows.length && (
        <T color={C.muted}>
          {page === 1 ? 'No stocked batches within the saved window.' : 'No further matches.'}
        </T>
      )}
      {rows.map((b) => (
        <View key={b.batchId} style={st.line}>
          <T w="medium">{b.productName}</T>
          <T size={13} color={b.daysToExpiry < 0 ? C.bad : C.warn}>
            {b.batchNo} · {b.expiryDate} ·{' '}
            {b.daysToExpiry < 0 ? 'Expired' : b.daysToExpiry + ' days'}
          </T>
        </View>
      ))}
      {page > 1 && (
        <Button label="Previous batches" kind="ghost" onPress={() => setPage(page - 1)} />
      )}
      {rows.length === 25 && data.total > page * 25 && (
        <Button label="Next batches" kind="ghost" onPress={() => setPage(page + 1)} />
      )}
    </Card>
  );
}
function Field({
  label,
  value,
  change,
  placeholder,
  max = 5,
  numeric = false,
}: {
  label: string;
  value: string;
  change: (s: string) => void;
  placeholder: string;
  max?: number;
  numeric?: boolean;
}) {
  return (
    <View style={{ flex: 1, gap: 5 }}>
      <T w="medium" size={13}>
        {label}
      </T>
      <TextInput
        style={st.input}
        accessibilityLabel={label}
        value={value}
        maxLength={max}
        placeholder={placeholder}
        placeholderTextColor={C.subtle}
        keyboardType={numeric ? 'number-pad' : 'default'}
        onChangeText={(v) =>
          change(max === 5 && /^\d{3,4}$/.test(v) ? v.slice(0, 2) + ':' + v.slice(2) : v)
        }
      />
    </View>
  );
}
export function Notifications(props: Props) {
  const { settings, key, prefs, events } = usePrefs(props);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [busy, lock] = useState(false);
  const [message, notice] = useState('');
  const s = draft ?? settings;
  if (prefs.error) return <ErrorBox message={prefs.error} onRetry={prefs.reload} />;
  if (!settings || !s) return <Loading />;
  const saved = settings;
  const valid = ready(s);
  const mode = s.window?.mode ?? 'days';
  const cutoff = expiryCutoff(karachiToday(), saved);
  function update(p: Partial<Preferences>) {
    setDraft({ ...s!, ...p });
    notice('');
  }
  async function save(next: Preferences, clear?: string) {
    if (busy) return;
    lock(true);
    try {
      await persist(key, next);
      if (clear) {
        if (draft) setDraft({ ...draft, dismissed: next.dismissed });
        return;
      }
      setDraft(null);
      notice('Saved on this device.');
      if (next.phone || saved.phone) {
        try {
          await schedule(key, next);
        } catch (e) {
          // Keep the toggle consistent with native state and allow failed cleanup to be retried.
          try {
            await schedule(key, { ...next, phone: false });
            await persist(key, { ...next, phone: false });
          } catch {
            await persist(key, { ...next, phone: true });
            notice('Could not clear all phone alerts. Turn off phone alerts and save again.');
            return;
          }
          notice(
            'Saved in the app. Phone alerts are off. ' +
              (e instanceof Error ? e.message : 'Please retry.'),
          );
        }
      }
    } catch {
      notice('Could not save changes. Try again.');
    } finally {
      lock(false);
    }
  }
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 18, gap: 14, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={prefs.busy} onRefresh={prefs.reload} />}
    >
      <T size={30} w="semibold">
        Notifications
      </T>
      <T color={C.muted}>
        Pakistan time · {web ? 'Saved for this browser tab' : 'Saved on this device'} · Separate
        from desktop reminders
      </T>
      <FadeIn style={{ gap: 14 }}>
        <Card style={[st.card, { backgroundColor: C.night }]}>
          <View style={st.row}>
            <T w="medium" color={C.white} size={18}>
              {events.length ? 'Due now · ' + events.length : 'All caught up'}
            </T>
            <Icon name="bell" color={C.white} />
          </View>
          {events.map((e) => (
            <View key={e.key} style={st.row}>
              <View style={{ flex: 1 }}>
                <T color={C.white} w="medium">
                  {e.title}
                </T>
                <T color={C.line} size={12}>
                  {e.date} · {e.time}
                </T>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void save(dismiss(saved, e.key), e.key)}
                style={st.small}
              >
                <T w="medium">Dismiss</T>
              </Pressable>
            </View>
          ))}
        </Card>
        <View style={{ gap: 14 }} pointerEvents={busy ? 'none' : 'auto'}>
          <Card style={st.card}>
            <View style={st.row}>
              <T size={18} w="semibold">
                Daily expiry review
              </T>
              <Switch
                accessibilityLabel="Daily expiry review"
                value={s.review}
                onValueChange={(review) => update({ review })}
              />
            </View>
            {s.review && (
              <>
                <Segmented<'days' | 'months' | 'date'>
                  value={mode}
                  options={[
                    ['days', 'Days'],
                    ['months', 'Months'],
                    ['date', 'Exact date'],
                  ]}
                  onChange={(m) =>
                    update({
                      days: s.days >= 1 && s.days <= 730 ? s.days : 90,
                      window:
                        m === 'date'
                          ? { mode: 'date', date: valid ? expiryCutoff(karachiToday(), s) : cutoff }
                          : m === 'months'
                            ? { mode: 'months', months: 3 }
                            : undefined,
                    })
                  }
                />
                <View style={st.row}>
                  {s.window?.mode === 'date' ? (
                    <Field
                      label="Include through"
                      value={s.window.date}
                      max={10}
                      placeholder="YYYY-MM-DD"
                      change={(date) => update({ window: { mode: 'date', date } })}
                    />
                  ) : s.window?.mode === 'months' ? (
                    <Field
                      label="Calendar months"
                      value={String(s.window.months || '')}
                      max={2}
                      numeric
                      placeholder="3"
                      change={(v) => {
                        if (/^\d*$/.test(v))
                          update({ window: { mode: 'months', months: Number(v) } });
                      }}
                    />
                  ) : (
                    <Field
                      label="Days ahead"
                      value={String(s.days || '')}
                      placeholder="90"
                      max={3}
                      numeric
                      change={(v) => {
                        if (/^\d*$/.test(v)) update({ days: Number(v) });
                      }}
                    />
                  )}
                  <Field
                    label="Time · 24 hour"
                    value={s.time}
                    placeholder="09:00"
                    change={(time) => update({ time })}
                  />
                </View>
                <T color={C.subtle} size={13}>
                  {valid && 'Through ' + expiryCutoff(karachiToday(), s) + ' inclusive. '}
                  {mode === 'date' ? 'Fixed cutoff. ' : 'Moves daily. '}Daily check-in even if stock
                  is clear. The list uses your saved settings.
                </T>
              </>
            )}
          </Card>
          <Card style={st.card}>
            <T size={18} w="semibold">
              Custom reminders
            </T>
            {!s.plans.length && (
              <T color={C.muted}>Plan supplier calls, stock counts and closing tasks.</T>
            )}
            {s.plans.map((r) => {
              function patch(v: Partial<Plan>) {
                update({ plans: s!.plans.map((p) => (p.id === r.id ? { ...p, ...v } : p)) });
              }
              return (
                <View key={r.id} style={[st.line, { gap: 12 }]}>
                  <View style={st.row}>
                    <Field
                      label="Reminder name"
                      placeholder="Call supplier"
                      max={70}
                      value={r.name}
                      change={(name) => patch({ name })}
                    />
                    <Switch
                      accessibilityLabel="Active"
                      value={r.active}
                      onValueChange={(active) => patch({ active })}
                    />
                  </View>
                  <Segmented<Plan['repeat']>
                    value={r.repeat}
                    options={[
                      ['once', 'Once'],
                      ['daily', 'Daily'],
                      ['weekly', 'Weekly'],
                    ]}
                    onChange={(repeat) => patch({ repeat, date: karachiToday() })}
                  />
                  <View style={st.row}>
                    {r.repeat === 'once' && (
                      <Field
                        label="Date"
                        placeholder="YYYY-MM-DD"
                        value={r.date}
                        change={(date) => patch({ date })}
                        max={10}
                      />
                    )}
                    <Field
                      label="Time · 24 hour"
                      placeholder="17:30"
                      value={r.time}
                      change={(time) => patch({ time })}
                    />
                  </View>
                  {r.repeat === 'weekly' && (
                    <View style={{ flexDirection: 'row', gap: 3 }}>
                      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, i) => {
                        const weekday = (i + 1) % 7;
                        const active = new Date(r.date + 'T00:00:00Z').getUTCDay() === weekday;
                        return (
                          <Pressable
                            key={label}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            style={{
                              flex: 1,
                              minHeight: 44,
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: active ? C.night : C.canvas,
                              borderRadius: 12,
                            }}
                            onPress={() => {
                              const today = new Date(karachiToday() + 'T00:00:00Z');
                              today.setUTCDate(
                                today.getUTCDate() + ((weekday - today.getUTCDay() + 7) % 7),
                              );
                              patch({ date: today.toISOString().slice(0, 10) });
                            }}
                          >
                            <T size={12} w="medium" color={active ? C.white : C.ink}>
                              {label}
                            </T>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    style={{ paddingVertical: 8 }}
                    onPress={() => update({ plans: s.plans.filter((p) => p.id !== r.id) })}
                  >
                    <T color={C.bad} w="medium">
                      Remove reminder
                    </T>
                  </Pressable>
                </View>
              );
            })}
            {s.plans.length < 8 ? (
              <Button
                label="+ Add reminder"
                kind="ghost"
                onPress={() =>
                  update({
                    plans: [
                      ...s.plans,
                      {
                        id: Date.now().toString(36),
                        active: true,
                        name: '',
                        date: karachiToday(),
                        time: '09:00',
                        repeat: 'once',
                      },
                    ],
                  })
                }
              />
            ) : (
              <T color={C.muted}>Eight reminders saved. Remove one to add more.</T>
            )}
          </Card>
          {!web && (
            <Card style={st.card}>
              <View style={st.row}>
                <T w="semibold" size={17}>
                  Phone notifications
                </T>
                <Switch
                  accessibilityLabel="Phone notifications"
                  value={s.phone}
                  onValueChange={(phone) => update({ phone })}
                />
              </View>
              <T color={C.muted}>
                Generic alerts hide private details. They continue after sign-out until switched
                off. Save again after changing time zones.
              </T>
            </Card>
          )}
        </View>
        {!valid ? (
          <T color={C.warn}>
            Use a valid date, 1-24 months or 1–730 days, a name, YYYY-MM-DD and 24-hour HH:MM.
          </T>
        ) : (
          <Button busy={busy} label="Save reminders" onPress={() => void save(s)} />
        )}
        {!!message && <T color={C.muted}>{message}</T>}
        {saved.review && <BatchReview key={cutoff} cutoff={cutoff} api={props.api} />}
      </FadeIn>
    </ScrollView>
  );
}
const st = StyleSheet.create({
  bell: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.surface,
  },
  dot: {
    position: 'absolute',
    right: -2,
    top: -2,
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.ink,
  },
  card: { gap: 12, padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'space-between' },
  line: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 12, gap: 3 },
  input: {
    fontFamily: F.medium,
    color: C.ink,
    fontSize: 15,
    minHeight: 46,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
  },
  small: {
    backgroundColor: C.surface,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
