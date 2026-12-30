import {
  formatReceiptNumber,
  type CounterChange,
  type CounterSettings,
} from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import { all, one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { validationError } from '../errors';
import type { ActionContext } from './context';
import { writeAudit } from './audit';

function meta(db: LocalDatabase, key: string) {
  return one<{ value: string }>(db, 'SELECT value FROM app_meta WHERE key=?', key)?.value;
}
export function rackNames(db: LocalDatabase) {
  return all<{ name: string }>(
    db,
    `SELECT rack AS name FROM product_racks UNION SELECT value AS name FROM json_each(?) ORDER BY name COLLATE NOCASE`,
    meta(db, 'rack-list') ?? '[]',
  ).map((r) => r.name);
}
function pins(db: LocalDatabase, activeOnly = false) {
  return all<{ id: string; name: string }>(
    db,
    `SELECT p.id,trim(p.brand_name || ' ' || p.strength) AS name FROM json_each(?) j JOIN products p ON p.id=j.value WHERE ?=0 OR p.is_active=1 ORDER BY j.key`,
    meta(db, 'quick-pins') ?? '[]',
    activeOnly ? 1 : 0,
  );
}
export function pinnedIds(db: LocalDatabase) {
  return pins(db, true).map((p) => p.id);
}
function numbering(
  db: LocalDatabase,
  year: string,
  nextNumber: number,
): CounterSettings['numbering'] {
  const saved = meta(db, 'number-format');
  const format = saved
    ? JSON.parse(saved)
    : { prefix: meta(db, 'receipt_prefix') ?? 'PP', separator: '-', digits: 6, includeYear: false };
  return { ...format, nextNumber, year };
}
// Run in the sale/return transaction. Changing the prefix or padding can recreate an older identifier.
function available(db: LocalDatabase, n: CounterSettings['numbering'], ret: boolean) {
  const sql = ret
    ? 'SELECT 1 FROM returns WHERE return_no=?'
    : 'SELECT 1 FROM sales WHERE receipt_no=?';
  while (one(db, sql, formatReceiptNumber(n, ret))) n.nextNumber++;
  return n;
}
export function allocateNumber(db: LocalDatabase, today: string, ret: boolean) {
  const key = ret ? 'return' : 'receipt';
  const current = one<{ value: number }>(
    db,
    'SELECT value FROM sequences WHERE name=?',
    key,
  )!.value;
  const n = available(db, numbering(db, today.slice(0, 4), current + 1), ret);
  run(db, 'UPDATE sequences SET value=? WHERE name=?', n.nextNumber, key);
  return { seq: n.nextNumber, number: formatReceiptNumber(n, ret) };
}
export function getCounterSettings(db: LocalDatabase, now: Date): CounterSettings {
  const used = new Map(
    all<{ rack: string; n: number }>(
      db,
      'SELECT rack,count(*) n FROM product_racks GROUP BY rack',
    ).map((r) => [r.rack, r.n]),
  );
  const seq = one<{ value: number }>(db, "SELECT value FROM sequences WHERE name='receipt'")!.value;
  return {
    racks: rackNames(db).map((name) => ({ name, count: used.get(name) ?? 0 })),
    pins: pins(db),
    numbering: available(db, numbering(db, karachiToday(now).slice(0, 4), seq + 1), false),
  };
}
function reject(message: string): never {
  throw validationError({}, message);
}
export function saveCounterSettings(db: LocalDatabase, ctx: ActionContext, input: CounterChange) {
  return transaction(db, () => {
    const current = getCounterSettings(db, ctx.now);
    const put = (key: string, data: unknown) =>
      run(
        db,
        'INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
        key,
        JSON.stringify(data),
        ctx.now.toISOString(),
      );
    if (input.kind === 'number') {
      const { prefix, digits, separator, includeYear, nextNumber, expectedNext } = input;
      if (expectedNext !== current.numbering.nextNumber || nextNumber < expectedNext)
        reject('The next receipt number has changed or is too low. Reload the settings.');
      const format = { prefix, digits, separator, includeYear };
      if (
        available(db, { ...format, nextNumber, year: current.numbering.year }, false).nextNumber !==
        nextNumber
      )
        reject('This receipt number already exists. Choose a higher number.');
      put('number-format', format);
      run(db, "UPDATE sequences SET value=? WHERE name='receipt'", nextNumber - 1);
    } else if (input.kind === 'pins') {
      if (new Set(input.ids).size !== input.ids.length) reject('Choose each product only once.');
      for (const id of input.ids)
        if (!one(db, 'SELECT 1 FROM products WHERE id=? AND is_active=1', id))
          reject('Remove disabled products before saving.');
      put('quick-pins', input.ids);
    } else {
      const old = input.kind === 'remove' ? input.name : input.previous;
      const row = current.racks.find((r) => r.name === old);
      if (old && !row) reject('Rack changed. Reload the settings.');
      const names = current.racks.map((r) => r.name).filter((name) => name !== old);
      if (input.kind === 'remove') {
        if (row?.count) reject('Move the products to another rack before removing this rack.');
      } else {
        if (names.some((name) => name.toLowerCase() === input.name.toLowerCase()))
          reject('That rack already exists.');
        if (old) run(db, 'UPDATE product_racks SET rack=? WHERE rack=?', input.name, old);
        names.push(input.name);
      }
      put('rack-list', names);
    }
    writeAudit(db, {
      userId: ctx.actor.id,
      action: 'settings.' + input.kind,
      summary: {
        number: 'Changed receipt numbering',
        pins: 'Changed quick picks',
        rack: 'Saved rack',
        remove: 'Removed rack',
      }[input.kind],
      details: input,
      at: ctx.now,
    });
    return getCounterSettings(db, ctx.now);
  });
}
