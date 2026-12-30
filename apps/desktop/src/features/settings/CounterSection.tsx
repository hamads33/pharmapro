import { useState } from 'react';
import {
  formatReceiptNumber,
  type CounterSettings,
  type CounterChange,
} from '@pharmapro/contracts';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/Button';
import { TextField, SelectField } from '../../components/form';
import { call } from '../../lib/bridge';
import { productTitle } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';

const headings = { racks: 'Racks & shelves', numbering: 'Receipt numbering', picks: 'Quick picks' };
type Section = keyof typeof headings;
type Save = (input: CounterChange) => Promise<boolean>;
export function CounterSection({ section }: { section: Section }) {
  const toast = useToast();
  const query = useIpcQuery('getCounterSettings', {});
  const [saved, setSaved] = useState<CounterSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const data = saved ?? query.data;
  const save: Save = async (input) => {
    setBusy(true);
    setError('');
    const result = await call('saveCounterSettings', input);
    setBusy(false);
    if (result.ok) {
      setSaved(result.data);
      toast('ok', headings[section] + ' saved');
    } else setError(result.error.message);
    return result.ok;
  };
  return (
    <section className="rounded-[16px] bg-surface shadow-md">
      <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">
        {headings[section]}
      </h2>
      <fieldset disabled={busy} className="min-w-0 space-y-4 p-5 text-sm">
        {query.status === 'error' ? (
          <p role="alert">{query.error.message}</p>
        ) : !data || query.status === 'loading' ? (
          <p>Loading…</p>
        ) : section === 'racks' ? (
          <Racks data={data} save={save} />
        ) : section === 'picks' ? (
          <Picks data={data} save={save} />
        ) : (
          <Numbers data={data} save={save} />
        )}
        {error ? (
          <div role="alert">
            {error}{' '}
            <Button
              onClick={() => {
                setSaved(undefined);
                setError('');
                query.reload();
              }}
            >
              Reload settings
            </Button>
          </div>
        ) : null}
      </fieldset>
    </section>
  );
}
type Props = { data: CounterSettings; save: Save };
function Racks({ data, save }: Props) {
  const [name, setName] = useState('');
  const [previous, edit] = useState<string>();
  function reset() {
    edit(undefined);
    setName('');
  }
  return (
    <>
      <p className="text-ink-muted">
        Create locations here or enter them in Products. Renaming a rack moves all its assigned
        products to the new name.
      </p>
      <form
        className="flex items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save({ kind: 'rack', name, previous })) reset();
        }}
      >
        <div className="flex-1">
          <TextField
            label={previous ? 'New name for ' + previous : 'Rack or shelf'}
            placeholder="A-03"
            maxLength={40}
            value={name}
            onChange={setName}
          />
        </div>
        {previous && <Button onClick={reset}>Cancel</Button>}
        <Button variant="primary" type="submit" disabled={!name.trim() || name.trim() === previous}>
          {previous ? 'Save name' : 'Add rack'}
        </Button>
      </form>
      <ul className="divide-y divide-line">
        {data.racks.map((r) => (
          <li className="flex items-center gap-3 py-2" key={r.name}>
            <span className="min-w-0 flex-1 font-medium break-words">{r.name}</span>
            <span className="text-ink-subtle">
              {r.count} {r.count === 1 ? 'product' : 'products'}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                edit(r.name);
                setName(r.name);
              }}
            >
              Rename
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!!r.count || !!previous}
              title={r.count ? 'Move assigned products first' : undefined}
              onClick={() => void save({ kind: 'remove', name: r.name })}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {!data.racks.length && <p>No racks yet.</p>}
    </>
  );
}
function Numbers({ data, save }: Props) {
  const n = data.numbering;
  const [prefix, setPrefix] = useState(n.prefix);
  const [separator, setSeparator] = useState(n.separator);
  const [includeYear, setYear] = useState(n.includeYear);
  const [digits, setDigits] = useState(String(n.digits));
  const [value, setValue] = useState(String(n.nextNumber));
  const format = {
    prefix,
    separator,
    includeYear,
    digits: Number(digits),
    nextNumber: Number(value),
  };
  const valid =
    /^[A-Z0-9]*$/.test(prefix) &&
    Number.isInteger(+value) &&
    +value >= n.nextNumber &&
    +value <= 999999999;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void save({ kind: 'number', ...format, expectedNext: n.nextNumber });
      }}
    >
      <div className="rounded-xl bg-surface-muted p-4 text-ink-muted" aria-live="polite">
        Next receipt
        <div className="text-2xl font-semibold break-all text-ink">
          {valid ? formatReceiptNumber({ ...format, year: n.year }) : '—'}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="Prefix (optional)"
          value={prefix}
          onChange={(s) => setPrefix(s.toUpperCase())}
          maxLength={12}
          pattern="[A-Z0-9]*"
          hint="Letters and numbers only"
        />
        <SelectField
          label="Separator"
          value={separator}
          onChange={(s) => setSeparator(s as typeof separator)}
          options={[
            { value: '-', label: 'Dash (–)' },
            { value: '/', label: 'Slash (/)' },
            { value: '', label: 'None' },
          ]}
        />
        <TextField
          label="Next sale number"
          type="number"
          min={n.nextNumber}
          max={999999999}
          required
          value={value}
          onChange={setValue}
          hint={'Minimum ' + n.nextNumber + '. You can only advance this number.'}
        />
        <SelectField
          label="Minimum digits"
          value={digits}
          onChange={setDigits}
          options={Array.from({ length: 9 }, (_, i) => ({
            value: String(i + 1),
            label: String(i + 1) + (i ? ' digits · ' : ' digit · ') + '1'.padStart(i + 1, '0'),
          }))}
        />
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={includeYear} onChange={(e) => setYear(e.target.checked)} />
        Include year ({n.year})
      </label>
      <p className="text-ink-muted">
        Only new receipts change. Returns use the same format with an R and a separate counter.
        Numbers continue across years.
      </p>
      <Button type="submit" variant="primary" disabled={!valid}>
        Save numbering
      </Button>
    </form>
  );
}
function Picks({ data, save }: Props) {
  const [pins, set] = useState(data.pins);
  const [query, search] = useState('');
  const results = useIpcQuery(
    'listProducts',
    { query, status: 'active', limit: 10 },
    { debounceMs: 150 },
  );
  return (
    <>
      <p className="text-ink-muted">
        Pin up to six products in checkout order. Available products appear first. Automatic picks
        fill empty spaces.
      </p>
      <ol className="divide-y divide-line">
        {pins.map((p, i) => (
          <li key={p.id} className="flex items-center gap-2 py-2">
            <span className="flex-1">
              {i + 1}. {p.name}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={!i}
              onClick={() => {
                const copy = [...pins];
                copy.splice(i, 1);
                copy.splice(i - 1, 0, p);
                set(copy);
              }}
            >
              Move up
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => set(pins.filter((x) => x.id !== p.id))}
            >
              Remove
            </Button>
          </li>
        ))}
      </ol>
      {pins.length < 6 && (
        <>
          <TextField
            label="Find a product"
            placeholder="Name, SKU or barcode"
            value={query}
            onChange={search}
          />
          {query.trim() && (
            <div className="divide-y divide-line">
              {results.status === 'error'
                ? results.error.message
                : results.status === 'loading'
                  ? 'Searching…'
                  : !results.data.items.length
                    ? 'No products found.'
                    : results.data.items.map((p) => (
                        <button
                          type="button"
                          key={p.id}
                          disabled={pins.some((x) => x.id === p.id)}
                          className="block w-full rounded-lg p-2 text-left hover:bg-surface-muted disabled:opacity-50"
                          onClick={() => {
                            set([...pins, { id: p.id, name: productTitle(p) }]);
                            search('');
                          }}
                        >
                          {productTitle(p)}
                          {p.dosageForm ? ' · ' + p.dosageForm : ''}
                          {p.manufacturer ? ' · ' + p.manufacturer : ''}
                        </button>
                      ))}
            </div>
          )}
        </>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          onClick={() => void save({ kind: 'pins', ids: pins.map((p) => p.id) })}
        >
          Save quick picks
        </Button>
        <Button disabled={!pins.length} onClick={() => set([])}>
          Clear pins
        </Button>
      </div>
    </>
  );
}
