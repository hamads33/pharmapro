import { Dialog } from '../components/Dialog';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Download,
  PackageX,
  TriangleAlert,
} from 'lucide-react';
import { Artwork } from '../features/products/Artwork';
import { ProductEditor } from '../features/products/ProductEditor';
import { useState, useEffect, useRef } from 'react';
import { formatPaisa, karachiToday, paisa } from '@pharmapro/domain';
import type { ReportPeriod, ReportsOverview, ProductDetail } from '@pharmapro/contracts';
import { Button } from '../components/Button';
import { PeriodPicker, rangeLabel } from '../components/PeriodPicker';
import type { PeriodValue } from '../components/PeriodPicker';
import { cx } from '../lib/cx';
import { formatDateTime } from '../lib/format';
import { useIpcQuery } from '../lib/useIpcQuery';
import { call } from '../lib/bridge';
import { useAuth } from '../lib/auth';
import { useToast } from '../components/Toast';

const money = (p: number) => formatPaisa(paisa(p));
type Preset = Exclude<ReportPeriod, 'custom'>;
type Range = { period: ReportPeriod; from: string | null; to: string | null };
const PERIODS: Array<{ id: Preset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'Last 30 days' },
  { id: 'year', label: 'This year' },
];

function Change({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  const up = pct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cx(
        'inline-flex items-center gap-0.5 text-xs font-medium',
        up ? 'text-ok-600' : 'text-danger-600',
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {Math.abs(pct)}%
    </span>
  );
}

const choices = [
  [
    'Sales & financial',
    [
      ['sales', 'Sales report', 'Invoices, products and cashiers'],
      ['profit', 'Profit & loss', 'Batch costs and gross margin'],
      ['summary', 'Business summary', 'Earnings, cash and stock alerts'],
      ['returns', 'Returns & refunds', 'Refund destinations and stock'],
      ['shifts', 'Shift reconciliation', 'Drawer counts and variances'],
    ],
  ],
  [
    'Inventory',
    [
      ['stock', 'Stock & expiry report', 'Current quantities and expiry bands'],
      ['valuation', 'Stock valuation', 'Current cost and potential gain'],
      ['reorder', 'Reorder list', 'Suggested purchases by supplier'],
      ['performance', 'Product performance', 'Sales volume and gross profit'],
    ],
  ],
  [
    'Accounts',
    [
      ['suppliers', 'Supplier report', 'Purchases and invoice history'],
      ['customers', 'Customer balances', 'Current balances and collections'],
    ],
  ],
] as const;
function ExportMenu({ range, scope }: { range: Range; scope: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState('Overview selection');
  const [aggregation, setAggregation] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const today = karachiToday(new Date());
  const shift = (d: string, n: number) =>
    new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
  const month = today.slice(0, 7) + '-01',
    last = shift(month, -1);
  const [from, setFrom] = useState(range.from ?? today),
    [to, setTo] = useState(range.to ?? today);
  const dates: Record<string, string[]> = {
    Today: [today, today],
    Yesterday: [shift(today, -1), shift(today, -1)],
    'This week': [monday, today],
    'Last week': [shift(monday, -7), shift(monday, -1)],
    'This month': [month, today],
    'Last month': [last.slice(0, 7) + '-01', last],
    'This year': [today.slice(0, 4) + '-01-01', today],
    'Custom range': [from, to],
  };
  const datesForPeriod = dates[period];
  const run = async (kind: (typeof choices)[number][1][number][0]) => {
    setOpen(false);
    const selection = datesForPeriod
      ? { period: 'custom' as const, from: datesForPeriod[0]!, to: datesForPeriod[1]! }
      : range;
    setBusy(true);
    const r = await call('exportDocument', { kind, ...selection, aggregation }).finally(() =>
      setBusy(false),
    );
    if (!r.ok) toast('warn', r.error.message);
    else if (r.data.path) toast('ok', `Saved ${r.data.path}`);
  };
  const list = (
    <div role="menu">
      {choices.map(([group, items], i) => {
        const Icon = [ArrowUpRight, PackageX, CalendarClock][i]!;
        return !isAdmin && i ? null : (
          <div key={group}>
            {isAdmin && (
              <h3 className="mt-4 mb-1 flex items-center gap-2 text-sm font-semibold">
                <Icon className="size-4" />
                {group}
              </h3>
            )}
            <div className={isAdmin ? 'grid grid-cols-2 gap-1' : ''}>
              {items
                .filter(([k]) => isAdmin || k === 'sales')
                .map(([k, t, d]) => (
                  <button
                    role="menuitem"
                    key={k}
                    onClick={() => void run(k)}
                    className="rounded-xl px-3 py-2 text-left hover:bg-surface-muted focus:bg-surface-muted"
                  >
                    <span className="block text-sm font-medium">{t}</span>
                    <span className="block text-xs text-ink-subtle">{d}</span>
                  </button>
                ))}
            </div>
          </div>
        );
      })}
    </div>
  );
  return (
    <div className="relative">
      <Button
        variant="primary"
        icon={<Download aria-hidden className="size-4" />}
        onClick={() => {
          setPeriod('Overview selection');
          setOpen(!open);
        }}
        disabled={busy}
        aria-expanded={open}
      >
        Export PDF
      </Button>
      {open &&
        (isAdmin ? (
          <Dialog
            open
            onClose={() => setOpen(false)}
            title="Export PDF"
            width="max-w-xl"
            variant="sheet"
            description="Choose a report. Inventory snapshots always use current stock."
          >
            <div className="flex gap-3 text-sm">
              <label>
                Report period
                <select
                  className="block rounded-lg bg-surface-muted p-2"
                  value={period}
                  onChange={(ev) => setPeriod(ev.target.value)}
                >
                  {['Overview selection', ...Object.keys(dates)].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Sales & earnings trends
                <select
                  className="block rounded-lg bg-surface-muted p-2"
                  value={aggregation}
                  onChange={(ev) => setAggregation(ev.target.value as typeof aggregation)}
                >
                  {['daily', 'weekly', 'monthly'].map((k) => (
                    <option key={k} value={k}>
                      {k[0]!.toUpperCase() + k.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {period === 'Custom range' ? (
              <div className="my-2 flex gap-2">
                <input
                  aria-label="From"
                  type="date"
                  value={from}
                  max={to}
                  onChange={(ev) => setFrom(ev.target.value)}
                />
                <input
                  aria-label="Through"
                  type="date"
                  min={from}
                  max={today}
                  value={to}
                  onChange={(ev) => setTo(ev.target.value)}
                />
              </div>
            ) : (
              <p className="mt-2 text-xs">{datesForPeriod?.join(' – ') ?? scope}</p>
            )}
            {list}
          </Dialog>
        ) : (
          <div className="absolute right-0 z-30 mt-2 w-64 rounded-2xl bg-surface p-1.5 shadow-lg">
            {list}
          </div>
        ))}
    </div>
  );
}

const REASON_LABEL = {
  out_of_stock: { text: 'Out of stock', cls: 'bg-surface-sunken text-danger-700' },
  below_threshold: { text: 'Below reorder level', cls: 'bg-surface-sunken text-warn-700' },
  running_low: { text: 'Runs out soon', cls: 'bg-accent-50 text-accent-700' },
} as const;

const card =
  'min-w-0 rounded-[20px] bg-surface px-5 py-4 2xl:px-7 2xl:py-6 [overflow-wrap:anywhere]';
const heading = 'text-xl 2xl:text-2xl font-semibold tracking-tight';
const muted = 'text-sm 2xl:text-base text-ink-subtle';
const row = 'flex items-baseline justify-between gap-3';
const count = (n: number, word: string) =>
  n.toLocaleString('en-US') + ' ' + word + (n === 1 ? '' : 's');
function quantity(n: number, plural: string) {
  const singular = plural.replace(/boxes$/i, 'box').replace(/(?<!s)s$/i, '');
  return n.toLocaleString('en-US') + ' ' + (n === 1 ? singular : plural);
}
function SalesChart({ data: d }: { data: ReportsOverview }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...d.series.flatMap((s) => [s.revenuePaisa, s.refundsPaisa]));
  const step = 10 ** Math.floor(Math.log10(max));
  const ceiling = Math.ceil(max / step) * step;
  const active = d.series.filter((s) => s.salesCount || s.refundsPaisa);
  const selected = hover === null ? (active.length === 1 ? active[0] : undefined) : d.series[hover];
  const empty = !d.salesCount && !d.returnsCount && !d.refundsPaisa;
  return (
    <section aria-label="Gross sales" className={cx(card, 'flex flex-col', !empty && 'flex-1')}>
      <div className={row}>
        <h2 className="text-lg font-semibold">Gross sales</h2>
        {!empty && (
          <div className="flex items-center gap-2 text-xs text-ink-subtle">
            <span className="size-2 rounded-full bg-ink" />
            Gross sales
            <span className="ml-3 size-2 rounded-full bg-ink/45" />
            Refunds
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-4">
        <div>
          <p className="text-[clamp(30px,3.2vw,52px)] leading-tight font-semibold tracking-tight tabular">
            {money(d.revenuePaisa)}
          </p>
          <p className={cx(muted, 'flex flex-wrap items-center gap-2')}>
            Previous period <span>{money(d.previousRevenuePaisa)}</span>
            <Change now={d.revenuePaisa} before={d.previousRevenuePaisa} />
          </p>
        </div>
        {selected && (
          <div className="ml-auto text-right text-sm tabular">
            <b>
              {selected.label} · {count(selected.salesCount, 'bill')}
            </b>
            <p className={muted}>
              {money(selected.revenuePaisa)} gross · {money(selected.refundsPaisa)} refunded
            </p>
          </div>
        )}
      </div>
      {empty ? (
        <div role="status" className="mt-4 border-t border-line pt-4">
          <p className="font-medium">No sales or returns in this period</p>
          <p className={muted}>Choose another date range to see earlier activity.</p>
        </div>
      ) : (
        <div
          role="list"
          aria-label="Gross sales and refunds"
          className="relative mt-6 mb-6 ml-16 flex min-h-[112px] 2xl:min-h-[205px] flex-1"
        >
          {[0, 0.5, 1].map((t) => (
            <div
              key={t}
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border-t border-line"
              style={{ bottom: t * 100 + '%' }}
            >
              <span className="absolute right-full whitespace-nowrap mr-2 -translate-y-1/2 text-xs text-ink-subtle tabular">
                {((ceiling * t) / 100).toLocaleString('en-US', {
                  notation: ceiling >= 100000000 ? 'compact' : 'standard',
                  maximumFractionDigits: 3,
                })}
              </span>
            </div>
          ))}
          {d.series.map((s, i) => {
            const label =
              i === 0 ||
              i === d.series.length - 1 ||
              ((i + 1) % Math.ceil(d.series.length / 6) === 0 &&
                d.series.length - i > Math.ceil(d.series.length / 12) &&
                i > 1);
            return (
              <div
                role="listitem"
                tabIndex={0}
                key={s.date}
                aria-label={
                  s.label +
                  ': ' +
                  money(s.revenuePaisa) +
                  ' gross, ' +
                  count(s.salesCount, 'bill') +
                  ', refunds ' +
                  money(s.refundsPaisa)
                }
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                className="relative flex min-w-0 flex-1 items-end justify-center focus-visible:outline-2 focus-visible:outline-ink"
              >
                {s.revenuePaisa > 0 && (
                  <span
                    data-bar="gross"
                    className="w-[57%] max-w-10 rounded-t bg-ink"
                    style={{ height: (s.revenuePaisa / ceiling) * 100 + '%' }}
                  />
                )}
                {s.refundsPaisa > 0 && (
                  <span
                    data-bar="refund"
                    className="w-[32%] max-w-5 rounded-t bg-ink/45"
                    style={{ height: (s.refundsPaisa / ceiling) * 100 + '%' }}
                  />
                )}
                {label && (
                  <span
                    className={cx(
                      'absolute top-full mt-2 text-xs whitespace-nowrap text-ink-subtle',
                      i === 0 ? 'left-0' : i === d.series.length - 1 ? 'right-0' : '',
                    )}
                  >
                    {s.label}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
function Activity({ data: d }: { data: ReportsOverview }) {
  if (!d.recent.length && !d.byCashier.length && !d.salesCount && !d.returnsCount) return null;
  return (
    <section className={card}>
      <div className={row}>
        <h2 className={heading}>Latest activity</h2>
        <span className={muted}>All dates · latest {count(d.recent.length, 'bill')}</span>
      </div>
      <ul className="mt-2 max-h-44 divide-y divide-line overflow-auto text-sm">
        {!d.recent.length && <li className={muted}>No recent activity</li>}
        {d.recent.map((r) => (
          <li
            key={r.saleId}
            className="grid grid-cols-[1.15fr_1.5fr_1fr_auto] items-center gap-3 py-2 2xl:py-4 2xl:text-base"
          >
            <span className="tabular" title={formatDateTime(r.completedAt)}>
              #{r.receiptNo}
            </span>
            <span>{r.cashierName}</span>
            <span className={r.returned ? 'text-danger-700' : ''}>
              {r.returned ? 'Return recorded' : 'Paid'}
            </span>
            <b className="tabular">{money(r.totalPaisa)}</b>
          </li>
        ))}
      </ul>
      <div className="mt-1 grid grid-cols-[1fr_3fr] gap-3 border-t border-line pt-3 text-sm">
        <h3 className="font-semibold">Sales by cashier</h3>
        <ul className="max-h-36 space-y-1 overflow-auto">
          {!d.byCashier.length && <li className={muted}>No cashier sales in this period</li>}
          {d.byCashier.map((c, i) => (
            <li key={i} className={row}>
              <span>
                {c.name} · {count(c.salesCount, 'bill')}
              </span>
              <b className="tabular">{money(c.revenuePaisa)}</b>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
function Stats({ data: d }: { data: ReportsOverview }) {
  return (
    <section
      aria-label="Bill summary"
      className="rounded-[20px] bg-night px-5 py-4 2xl:px-7 2xl:py-6 text-on-night tabular [overflow-wrap:anywhere]"
    >
      <div className="grid grid-cols-[1fr_1.55fr] gap-2 text-sm">
        <p>
          Bills
          <strong className="mt-1 block text-2xl 2xl:my-3 2xl:text-3xl">
            {d.salesCount.toLocaleString('en-US')}
          </strong>
        </p>
        <p>
          Average bill
          <strong className="mt-1 block text-2xl 2xl:my-3 2xl:text-3xl">
            {d.salesCount ? money(d.averageBillPaisa) : '—'}
          </strong>
        </p>
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-on-night/20 pt-2 text-sm font-medium">
        <span>{count(d.returnsCount, 'return')}</span>
        <span>{money(d.refundsPaisa)} refunded</span>
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs text-on-night/80">
        Previous period · {count(d.previousSalesCount, 'bill')}
        <Change now={d.salesCount} before={d.previousSalesCount} />
      </div>
    </section>
  );
}
function Alerts({ stock: s }: { stock: ReportsOverview['stock'] }) {
  return (
    <section className={card}>
      <div className={row}>
        <h2 className={heading}>Stock alerts</h2>
        <span className={muted}>Current stock</span>
      </div>
      {!s.lowStock && !s.nearExpiryBatches && !s.expiredBatches ? (
        <p className={cx(muted, 'mt-2')}>No stock alerts</p>
      ) : (
        <ul className="mt-3 grid gap-1.5 text-sm">
          {(
            [
              [PackageX, 'Expired batches still in stock', s.expiredBatches],
              [CalendarClock, 'Expiring within 90 days', s.nearExpiryBatches],
              [TriangleAlert, 'Low-stock products', s.lowStock],
            ] as const
          ).map(([Icon, label, n], i) => (
            <li
              key={label}
              className={cx(
                'flex min-h-9 items-center gap-2.5 rounded-xl px-3 py-2 2xl:min-h-11 2xl:text-base',
                n > 0 && (i === 0 ? 'bg-danger-50 text-danger-700' : 'bg-warn-50 text-warn-700'),
              )}
            >
              <Icon aria-hidden className={cx('size-4 shrink-0', !n && 'invisible')} />
              <span className="flex-1">{label}</span>
              <b>{n}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function NewBranch({ refresh }: { refresh: () => void }) {
  const list = useIpcQuery('listProducts', { query: '', status: 'all', limit: 1 });
  const [open, setOpen] = useState(false);
  if (list.status !== 'ready' || list.data.total) return null;
  return (
    <div className="mt-3">
      <Button variant="primary" onClick={() => setOpen(true)}>
        Add your first product
      </Button>
      {open && (
        <ProductEditor
          open
          product={null}
          readOnly={false}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
function Products({
  data: d,
  admin,
  refresh,
}: {
  data: ReportsOverview;
  admin: boolean;
  refresh: () => void;
}) {
  return (
    <section className={card}>
      <div className={row}>
        <h2 className={heading}>Product sales</h2>
        {!!d.topProducts.length && (
          <span className={muted}>
            {d.topProducts.length === 8
              ? 'Top 8 by gross sales'
              : count(d.topProducts.length, 'product')}
          </span>
        )}
      </div>
      {!d.topProducts.length ? (
        <div className="mt-4">
          <p className={muted}>No products sold in this period</p>
          {admin && !d.stock.activeProducts && <NewBranch refresh={refresh} />}
        </div>
      ) : (
        <table className="mt-3 w-full table-fixed text-right text-sm 2xl:text-base 2xl:[&_td]:py-4 tabular">
          <thead className="text-xs text-ink-subtle uppercase">
            <tr>
              <th className="w-[40%] py-2 text-left font-normal">Product</th>
              <th className="font-normal">Sold</th>
              <th className="w-[24%] font-normal">Gross sales</th>
              <th className="font-normal">In stock</th>
            </tr>
          </thead>
          <tbody>
            {d.topProducts.map((p) => (
              <tr key={p.productId} className="border-t border-line">
                <td className="py-2 text-left">
                  <div className="flex items-center gap-2">
                    <UnitArt id={p.productId} />
                    <div>
                      <strong className="text-base font-semibold">{p.name}</strong>
                      {p.genericName && <p className={muted}>{p.genericName}</p>}
                    </div>
                  </div>
                </td>
                <td>{quantity(p.quantityBase, p.basePlural)}</td>
                <td className="font-semibold">{money(p.revenuePaisa)}</td>
                <td>{p.onHandBase.toLocaleString('en-US')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-ink text-base font-semibold">
              <td colSpan={2} className="pt-4 text-left">
                Gross sales · all products
              </td>
              <td className="pt-4">{money(d.revenuePaisa)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
function UnitArt({ id }: { id: string }) {
  const node = useRef<HTMLSpanElement>(null);
  const [item, setItem] = useState<ProductDetail | null>(null);
  useEffect(() => {
    let active = true;
    if (!node.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void call('getProduct', { id }).then((r) => {
          if (active && r.ok) setItem(r.data);
        });
      }
    });
    observer.observe(node.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id]);
  return (
    <span ref={node} className="block size-12 2xl:size-18 shrink-0">
      {item?.id === id && (
        <Artwork
          product={{ ...item, retailUnit: item.units.find((u) => u.baseUnitsPerUnit === 1)?.label }}
          className="size-full"
        />
      )}
    </span>
  );
}
function Retry({ section, reload }: { section: string; reload: () => void }) {
  return (
    <div role="alert" className={row}>
      <span>Couldn’t load {section}</span>
      <Button variant="secondary" onClick={reload}>
        Retry
      </Button>
    </div>
  );
}
function ReorderCard({ preview, view }: { preview: boolean; view: () => void }) {
  const q = useIpcQuery('getReorderList', undefined);
  const d = q.status === 'ready' ? q.data : null;
  return (
    <section
      id="reorder-panel"
      tabIndex={-1}
      className={card}
      data-testid="reorder-list"
      aria-labelledby="reorder-title"
    >
      <div className={row}>
        <h2 className={heading} id="reorder-title">
          Reorder list
        </h2>
        {d &&
          d.items.length > 0 &&
          (preview ? (
            <button type="button" onClick={view} className="text-sm font-medium hover:underline">
              View list →
            </button>
          ) : (
            <span className={muted}>{count(d.items.length, 'product')}</span>
          ))}
      </div>
      {q.status === 'error' ? (
        <Retry section="reorder list" reload={q.reload} />
      ) : !d ? (
        <p role="status">Loading reorder list…</p>
      ) : !d.items.length ? (
        <p className={cx(muted, 'mt-3')}>No products need reordering.</p>
      ) : (
        <>
          {!preview && (
            <p className="mt-1 text-xs text-ink-subtle">
              Out of stock, below reorder level or under 14 days left.
              {d.estimatedTotalPaisa > 0 && ' Estimated cost ' + money(d.estimatedTotalPaisa)}
            </p>
          )}
          <ul className="divide-y divide-line">
            {(preview ? d.items.slice(0, 1) : d.items).map((i) => {
              const units = (n: number) => quantity(n, i.basePlural);
              const days =
                i.daysOfCover === null ? 'Not enough sales history' : count(i.daysOfCover, 'day');
              return (
                <li key={i.productId} className="pt-3 pb-4 last:pb-0">
                  <div className="flex items-center gap-3">
                    <UnitArt id={i.productId} />
                    <div>
                      <strong>{i.name}</strong>
                      <p className={muted}>
                        {preview
                          ? units(i.onHandBase) + ' left · ' + days
                          : (i.lastSupplier ?? 'Supplier unassigned')}
                      </p>
                    </div>
                  </div>
                  {!preview && (
                    <>
                      <span
                        className={cx(
                          'my-2 inline-block rounded-md px-2 py-1 text-xs',
                          REASON_LABEL[i.reason].cls,
                        )}
                      >
                        {REASON_LABEL[i.reason].text}
                      </span>
                      <dl className="space-y-2 text-sm 2xl:space-y-5 2xl:text-base tabular">
                        {[
                          ['On hand', units(i.onHandBase)],
                          ['Sold in the last 30 days', units(i.soldLast30Base)],
                          ['Estimated time left', days],
                        ].map(([label, value]) => (
                          <div className={row} key={label}>
                            <dt className="text-ink-subtle">{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                  <div
                    className={cx(
                      row,
                      'mt-3 text-sm 2xl:mt-6 2xl:text-base',
                      preview ? 'ml-15' : 'rounded-xl bg-surface-sunken p-3',
                    )}
                  >
                    <span>Suggested order</span>
                    <strong className={preview ? 'text-base' : 'text-xl'}>
                      {units(i.suggestedBase)}
                    </strong>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
export function ReportsPage() {
  const [pick, setPick] = useState<PeriodValue<Preset>>({ preset: 'month' });
  const range: Range =
    pick.preset === 'custom'
      ? { period: 'custom', from: pick.from, to: pick.to }
      : { period: pick.preset, from: null, to: null };
  const { isAdmin } = useAuth();
  const [products, setProducts] = useState(false);
  const q = useIpcQuery('getReportsOverview', range);
  const d = q.status === 'ready' ? q.data : null;
  const tabs = ['Summary', isAdmin ? 'Product sales & reorder' : 'Product sales'];
  const [revision, refresh] = useState(0);
  return (
    <div className="h-full overflow-y-auto px-6 pb-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-5">
          <h1 className="text-[32px] font-semibold tracking-tight">Overview</h1>
          {d && <span className={muted}>{rangeLabel(d.from, d.to)}</span>}
        </div>
        <div className="flex items-center gap-3">
          <PeriodPicker
            presets={PERIODS}
            value={pick}
            onChange={setPick}
            today={karachiToday(new Date())}
          />
          <ExportMenu range={range} scope={d ? d.from + ' – ' + d.to : ''} />
        </div>
      </header>
      <div
        role="tablist"
        aria-label="Overview"
        className="mb-4 flex gap-7 border-b border-line-strong"
      >
        {tabs.map((name, i) => (
          <button
            type="button"
            role="tab"
            id={'overview-tab-' + i}
            aria-selected={Number(products) === i}
            tabIndex={Number(products) === i ? 0 : -1}
            aria-controls="overview-content"
            key={i}
            onClick={() => setProducts(!!i)}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              const next = e.key === 'Home' ? false : e.key === 'End' ? true : !products;
              setProducts(next);
              document.getElementById('overview-tab-' + Number(next))?.focus();
            }}
            className={cx(
              'border-b-[3px] py-2.5 font-semibold focus-visible:outline-2',
              Number(products) === i ? 'border-ink' : 'border-transparent text-ink-subtle',
            )}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={'overview-tab-' + Number(products)}
        id="overview-content"
        className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]"
      >
        <div aria-live="polite" className="flex min-w-0 flex-col gap-4 lg:self-stretch">
          {q.status === 'error' ? (
            <div className={card}>
              <Retry section="sales and stock" reload={q.reload} />
            </div>
          ) : !d ? (
            <p role="status">Loading sales and stock…</p>
          ) : products ? (
            <Products
              data={d}
              admin={isAdmin}
              refresh={() => {
                q.reload();
                refresh((v) => v + 1);
              }}
            />
          ) : (
            <>
              <SalesChart key={d.from + d.to} data={d} />
              <Activity data={d} />
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4" aria-live="polite">
          {d && !products && <Stats data={d} />}
          {d && <Alerts stock={d.stock} />}
          {isAdmin && (
            <ReorderCard
              key={revision}
              preview={!products}
              view={() => {
                setProducts(true);
                requestAnimationFrame(() => document.getElementById('reorder-panel')?.focus());
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
