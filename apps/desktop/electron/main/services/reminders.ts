import { ReminderSettings, expiryCutoff } from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import { one, all, transaction, run } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import type { ActionContext } from './context';
import { writeAudit } from './audit';
import { AppError } from '../errors';
const key = 'admin_reminders_v1';
function read(db: LocalDatabase): ReminderSettings {
  const row = one<{ value: string }>(db, 'SELECT value FROM app_meta WHERE key=?', key);
  return row
    ? ReminderSettings.parse(JSON.parse(row.value))
    : { revision: 0, enabled: true, days: 90, time: '09:00', custom: [] };
}
export function saveReminders(db: LocalDatabase, ctx: ActionContext, input: ReminderSettings) {
  return transaction(db, () => {
    if (read(db).revision !== input.revision)
      throw new AppError('BLOCKED', 'Settings changed on another screen. Reopen Notifications.');
    if (one(db, 'SELECT 1 FROM branch_update_lock'))
      throw new AppError('BLOCKED', 'Branch paused for maintenance.');
    const next = { ...input, revision: input.revision + 1 };
    run(
      db,
      'INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
      key,
      JSON.stringify(next),
      ctx.now.toISOString(),
    );
    writeAudit(db, {
      userId: ctx.actor.id,
      at: ctx.now,
      action: 'reminders.saved',
      summary: 'Updated expiry alerts and reminders',
    });
    return next;
  });
}
export function notificationCenter(db: LocalDatabase, now: Date) {
  const settings = read(db);
  const today = karachiToday(now);
  const time = now.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Karachi',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const due: { key: string; title: string; when: string }[] = [];
  const where =
    ' FROM stock_batches b JOIN stock_balances s ON s.batch_id=b.id JOIN products p ON p.id=b.product_id WHERE s.quantity_base>0 AND b.expiry_date<=?';
  const cutoff = expiryCutoff(today, settings);
  const args = [cutoff];
  const total = settings.enabled
    ? one<{ n: number }>(db, 'SELECT count(*) AS n' + where, ...args)!.n
    : 0;
  const batches = total
    ? all<{ name: string; batch: string; expiry: string }>(
        db,
        "SELECT p.brand_name || ' ' || p.strength AS name,b.batch_no AS batch,b.expiry_date AS expiry" +
          where +
          ' ORDER BY b.expiry_date,p.brand_name LIMIT 100',
        ...args,
      )
    : [];
  if (total && time >= settings.time)
    due.push({
      key:
        'expiry/' + today + '/' + settings.time + '/' + (settings.window ? cutoff : settings.days),
      title:
        total +
        (total === 1 ? ' stocked batch' : ' stocked batches') +
        ' expiring on or before ' +
        cutoff,
      when: today + ' ' + settings.time,
    });
  for (const r of settings.custom) {
    if (!r.enabled || r.date > today) continue;
    let date = r.date;
    if (r.repeat !== 'once') {
      const elapsed = Math.round((Date.parse(today) - Date.parse(r.date)) / 86400000);
      const delta = r.repeat === 'daily' ? 0 : elapsed % 7;
      date = new Date(Date.parse(today) - delta * 86400000).toISOString().slice(0, 10);
      if (date === today && time < r.time) continue;
    }
    if (date === today && time < r.time) continue;
    due.push({ key: r.id + '/' + date + '/' + r.time, title: r.title, when: date + ' ' + r.time });
  }
  return { today, settings, due, batches, total };
}
