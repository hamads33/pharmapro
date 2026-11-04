import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  Download,
  PackageX,
  ShoppingCart,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { formatPaisa, karachiToday, paisa } from '@pharmapro/domain';
import type { ReportPeriod, ReportsOverview } from '@pharmapro/contracts';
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
const compact = (p: number) => {
  const rs = p / 100;
  if (rs >= 1_000_000) return `Rs ${(rs / 1_000_000).toFixed(1)}M`;
  if (rs >= 1_000) return `Rs ${(rs / 1_000).toFixed(1)}k`;
  return `Rs ${rs.toFixed(0)}`;
};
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

/** Revenue bars per day/month; the hovered (or last) bar is highlighted with a tooltip. */
function SalesChart({ data }: { data: ReportsOverview }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.series.map((s) => s.revenuePaisa));
  const focus = hover ?? data.series.length - 1;
  const showEvery = data.series.length > 16 ? 3 : 1;
  return (
    <section className="rounded-[16px] bg-surface p-5 shadow-md" aria-label="Sales analytics">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-[15px] font-medium">Sales analytics</h2>
          <p className="mt-0.5 flex items-center gap-3 text-xs text-ink-subtle">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-accent-500" /> Sales
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="stripes size-2.5 rounded-sm bg-accent-100" /> Refunds
            </span>
          </p>
        </div>
      </div>
      <div className="relative mt-4 flex h-56 items-end gap-1.5" role="list">
        {data.series.map((s, i) => {
          const h = Math.max(3, Math.round((s.revenuePaisa / max) * 100));
          const r = s.refundsPaisa ? Math.max(3, Math.round((s.refundsPaisa / max) * 100)) : 0;
          const active = i === focus;
          return (
            <div
              key={s.date}
              role="listitem"
              aria-label={`${s.label}: ${money(s.revenuePaisa)} in ${s.salesCount} sales, refunds ${money(s.refundsPaisa)}`}
              className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              {active && (
                <div
                  className={cx(
                    'absolute z-10 rounded-xl bg-night px-3 py-2 text-[11px] whitespace-nowrap text-on-night shadow-lg',
                    i > data.series.length * 0.6
                      ? 'right-0'
                      : i < data.series.length * 0.3
                        ? 'left-0'
                        : '',
                  )}
                  style={{ bottom: `${h + 6}%` }}
                >
                  <p className="font-medium">{s.label}</p>
                  <p className="text-on-night/70">
                    {money(s.revenuePaisa)} · {s.salesCount} sales
                  </p>
                  {s.refundsPaisa > 0 && (
                    <p className="text-on-night/70">Refunds {money(s.refundsPaisa)}</p>
                  )}
                </div>
              )}
              <div className="stripes relative flex h-full w-full max-w-9 items-end justify-center gap-0.5 rounded-[10px] bg-surface-muted">
                <div
                  className={cx(
                    'animate-bar w-full rounded-[10px] transition-colors',
                    active ? 'bg-accent-600' : 'bg-accent-200 hover:bg-accent-500',
                  )}
                  style={{ height: `${h}%` }}
                />
                {r > 0 && (
                  <div
                    className="stripes w-1.5 rounded-full bg-accent-100"
                    style={{ height: `${r}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex gap-1.5 text-[11px] text-ink-subtle">
        {data.series.map((s, i) => (
          <span key={s.date} className="min-w-0 flex-1 truncate text-center">
            {i % showEvery === 0 ? (data.period === 'year' ? s.label : s.label.split(' ')[0]) : ''}
          </span>
        ))}
      </div>
    </section>
  );
}

function StatCards({ data }: { data: ReportsOverview }) {
  const maxBar = Math.max(1, ...data.series.slice(-10).map((s) => s.salesCount));
  return (
    <div className="flex flex-col gap-4">
      <section
        className="lift rounded-[16px] bg-night p-5 text-on-night shadow-lg"
        aria-label="Bills"
      >
        <p className="text-[15px] text-on-night/80">Bills</p>
        <p className="mt-2 flex items-baseline gap-2 text-4xl font-light tabular">
          {data.salesCount.toLocaleString('en-US')}
          <Change now={data.salesCount} before={data.previousSalesCount} />
        </p>
        <p className="mt-1 text-xs text-on-night/60">
          {data.previousSalesCount.toLocaleString('en-US')} in the previous period · average{' '}
          {money(data.averageBillPaisa)}
        </p>
        <div className="mt-4 flex h-12 gap-2">
          <div className="stripes flex flex-1 items-center rounded-xl border border-white/30 px-2 text-xs">
            {data.returnsCount} returns
          </div>
          <div className="flex flex-[2] items-center justify-end rounded-xl bg-surface px-3 text-sm font-medium text-night">
            {money(data.refundsPaisa)} refunded
          </div>
        </div>
      </section>
      <section className="lift rounded-[16px] bg-night p-6 text-on-night" aria-label="Revenue">
        <p className="text-[15px] text-on-night/90">Revenue</p>
        <p className="mt-2 flex items-baseline gap-2 text-4xl font-light tabular">
          {compact(data.revenuePaisa)}
          <span className="rounded-full bg-on-night/80 px-1.5">
            <Change now={data.revenuePaisa} before={data.previousRevenuePaisa} />
          </span>
        </p>
        <p className="mt-1 text-xs text-on-night/80">
          {money(data.previousRevenuePaisa)} in the previous period
        </p>
        <div className="mt-4 flex h-14 items-end gap-1.5" aria-hidden>
          {data.series.slice(-10).map((s) => (
            <div
              key={s.date}
              className="flex-1 rounded-md bg-on-night/90"
              style={{ height: `${Math.max(8, (s.salesCount / maxBar) * 100)}%` }}
            />
          ))}
        </div>
      </section>
      <section
        className="lift rounded-[16px] bg-[linear-gradient(135deg,var(--color-sand-from)_0%,var(--color-sand-to)_100%)] p-6 text-on-sand shadow-[inset_0_0_0_1px_var(--color-line)]"
        aria-label="Stock alerts"
      >
        <p className="text-[15px]">Stock alerts</p>
        <ul className="mt-3 space-y-2 text-sm">
          <li className="flex items-center gap-2">
            <TriangleAlert aria-hidden className="size-4 text-warn-600" />
            <span className="flex-1">Low stock products</span>
            <strong className="tabular">{data.stock.lowStock}</strong>
          </li>
          <li className="flex items-center gap-2">
            <CalendarClock aria-hidden className="size-4 text-warn-600" />
            <span className="flex-1">Batches expiring in 90 days</span>
            <strong className="tabular">{data.stock.nearExpiryBatches}</strong>
          </li>
          <li className="flex items-center gap-2">
            <PackageX aria-hidden className="size-4 text-danger-600" />
            <span className="flex-1">Expired batches still in stock</span>
            <strong className="tabular">{data.stock.expiredBatches}</strong>
          </li>
        </ul>
      </section>
    </div>
  );
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

function ExportMenu({ range }: { range: Range }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const run = async (kind: 'sales' | 'stock' | 'suppliers' | 'reorder') => {
    setOpen(false);
    const r = await call('exportDocument', { kind, ...range });
    if (!r.ok) toast('warn', r.error.message);
    else if (r.data.path) toast('ok', `Saved ${r.data.path}`);
  };
  return (
    <div className="relative">
      <Button
        variant="primary"
        icon={<Download aria-hidden className="size-4" />}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        Export PDF
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-2xl bg-surface p-1.5 shadow-lg"
        >
          {(
            [
              ['sales', 'Sales report', 'Totals, days, products, cashiers'],
              ['stock', 'Stock & expiry report', 'On hand, low stock, expiring batches'],
              ['suppliers', 'Supplier report', 'Purchases and invoices by supplier'],
              ['reorder', 'Reorder list', 'What to buy next, grouped by supplier'],
            ] as const
          ).map(([k, t, d]) => (
            <button
              key={k}
              type="button"
              role="menuitem"
              onClick={() => void run(k)}
              className="block w-full rounded-xl px-3 py-2 text-left hover:bg-surface-muted"
            >
              <span className="block text-sm font-medium">{t}</span>
              <span className="block text-xs text-ink-subtle">{d}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportsPage() {
  const [pick, setPick] = useState<PeriodValue<Preset>>({ preset: 'month' });
  const range: Range =
    pick.preset === 'custom'
      ? { period: 'custom', from: pick.from, to: pick.to }
      : { period: pick.preset, from: null, to: null };
  const { isAdmin } = useAuth();
  const q = useIpcQuery('getReportsOverview', range);
  const d = q.data;
  return (
    <div className="h-full overflow-y-auto px-6 pt-4 pb-6">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[32px] leading-tight font-normal tracking-tight">Overview</h1>
          <p className="text-sm text-ink-subtle">
            {d && (
              <span className="font-medium text-ink tabular">{rangeLabel(d.from, d.to)} · </span>
            )}
            Sales, returns and stock of this branch, from its saved records.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PeriodPicker
            presets={PERIODS}
            value={pick}
            onChange={setPick}
            today={karachiToday(new Date())}
          />
          <ExportMenu range={range} />
        </div>
      </header>
      {q.status === 'error' && <p className="text-danger-700">{q.error.message}</p>}
      {d && (
        <div className="grid gap-4 xl:grid-cols-[1fr_20rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <SalesChart data={d} />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <section
                className="rounded-[16px] bg-surface p-5 shadow-md"
                aria-label="Sales by cashier"
              >
                <h2 className="text-[15px] font-medium">Sales by cashier</h2>
                <ul className="mt-3 space-y-3">
                  {d.byCashier.length === 0 && (
                    <li className="text-sm text-ink-subtle">No sales in this period.</li>
                  )}
                  {d.byCashier.map((c) => (
                    <li key={c.name}>
                      <div className="flex justify-between text-sm">
                        <span>{c.name}</span>
                        <span className="tabular">{money(c.revenuePaisa)}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-surface-sunken">
                        <div
                          className="h-2 rounded-full bg-accent-500"
                          style={{
                            width: `${d.revenuePaisa ? (c.revenuePaisa / d.revenuePaisa) * 100 : 0}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              <section
                className="rounded-[16px] bg-surface p-5 shadow-md"
                aria-label="Last activity"
              >
                <h2 className="text-[15px] font-medium">Last activity</h2>
                <ul className="mt-2 divide-y divide-line">
                  {d.recent.length === 0 && (
                    <li className="py-3 text-sm text-ink-subtle">No sales yet.</li>
                  )}
                  {d.recent.map((r) => (
                    <li key={r.saleId} className="flex items-center gap-3 py-2.5">
                      <span
                        aria-hidden
                        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-100 text-xs font-semibold text-accent-700"
                      >
                        {initials(r.cashierName)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">{r.cashierName}</p>
                        <p
                          className={cx('text-xs', r.returned ? 'text-danger-600' : 'text-ok-600')}
                        >
                          {r.returned ? 'Part returned' : 'Paid'}
                        </p>
                      </div>
                      <span className="text-xs text-ink-subtle tabular">#{r.receiptNo}</span>
                      <span className="w-24 text-right text-sm tabular">{money(r.totalPaisa)}</span>
                      <span className="hidden w-32 text-right text-xs text-ink-subtle 2xl:inline">
                        {formatDateTime(r.completedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
            <section className="rounded-[16px] bg-surface p-5 shadow-md" aria-label="Product sales">
              <h2 className="text-[15px] font-medium">Product sales</h2>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-subtle">
                    <th className="pb-2 font-normal">Item</th>
                    <th className="pb-2 text-right font-normal">Sold</th>
                    <th className="pb-2 text-right font-normal">Revenue</th>
                    <th className="pb-2 text-right font-normal">In stock</th>
                  </tr>
                </thead>
                <tbody>
                  {d.topProducts.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-3 text-ink-subtle">
                        No sales in this period.
                      </td>
                    </tr>
                  )}
                  {d.topProducts.map((p) => (
                    <tr key={p.productId} className="border-t border-line">
                      <td className="py-2.5">
                        <span className="flex items-center gap-3">
                          <span
                            aria-hidden
                            className="flex size-9 items-center justify-center rounded-xl bg-surface-sunken text-xs font-semibold text-ink-muted"
                          >
                            {initials(p.name)}
                          </span>
                          <span>
                            <span className="block">{p.name}</span>
                            {p.genericName && (
                              <span className="block text-xs text-ink-subtle">{p.genericName}</span>
                            )}
                          </span>
                        </span>
                      </td>
                      <td className="text-right tabular">
                        {p.quantityBase.toLocaleString('en-US')} {p.basePlural}
                      </td>
                      <td className="text-right tabular">{money(p.revenuePaisa)}</td>
                      <td className="text-right tabular">{p.onHandBase.toLocaleString('en-US')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
          <StatCards data={d} />
          {isAdmin && <ReorderCard />}
        </div>
      )}
    </div>
  );
}

const REASON_LABEL = {
  out_of_stock: { text: 'Out of stock', cls: 'bg-surface-sunken text-danger-700' },
  below_threshold: { text: 'Below reorder level', cls: 'bg-surface-sunken text-warn-700' },
  running_low: { text: 'Runs out soon', cls: 'bg-accent-50 text-accent-700' },
} as const;

/** What to buy next (administrators): from reorder levels and the last 30 days of sales. */
function ReorderCard() {
  const q = useIpcQuery('getReorderList', undefined);
  const items = q.data?.items ?? [];
  return (
    <section
      className="lift rounded-[16px] bg-surface p-5 shadow-sm"
      data-testid="reorder-list"
      aria-labelledby="reorder-title"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-night text-on-night">
            <ShoppingCart aria-hidden className="size-5" />
          </span>
          <div>
            <h2 id="reorder-title" className="text-lg font-semibold">
              Reorder list
            </h2>
            <p className="text-xs text-ink-subtle">
              Out of stock, below reorder level, or under 14 days left at the last 30 days' rate.
            </p>
          </div>
        </div>
        {q.data && q.data.estimatedTotalPaisa > 0 && (
          <p className="text-sm text-ink-subtle">
            Estimated{' '}
            <span className="font-semibold text-ink">{money(q.data.estimatedTotalPaisa)}</span>
          </p>
        )}
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-subtle">
            <th className="py-2 font-medium">Medicine</th>
            <th className="font-medium">Supplier</th>
            <th className="text-right font-medium">On hand</th>
            <th className="text-right font-medium">Sold 30 d</th>
            <th className="text-right font-medium">Order</th>
          </tr>
        </thead>
        <tbody>
          {q.status === 'ready' && items.length === 0 && (
            <tr>
              <td colSpan={5} className="py-3 text-ink-subtle">
                Nothing needs ordering right now.
              </td>
            </tr>
          )}
          {items.slice(0, 12).map((i) => (
            <tr key={i.productId} className="border-t border-line">
              <td className="py-2.5">
                <span className="block font-medium">{i.name}</span>
                <span
                  className={cx(
                    'mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold',
                    REASON_LABEL[i.reason].cls,
                  )}
                >
                  {REASON_LABEL[i.reason].text}
                  {i.daysOfCover !== null && i.reason === 'running_low'
                    ? ` · ${i.daysOfCover} days left`
                    : ''}
                </span>
              </td>
              <td className="text-ink-muted">{i.lastSupplier ?? '—'}</td>
              <td className="text-right tabular">
                {i.onHandBase.toLocaleString('en-US')} {i.basePlural}
              </td>
              <td className="text-right tabular">{i.soldLast30Base.toLocaleString('en-US')}</td>
              <td className="text-right font-semibold tabular">
                {i.suggestedBase.toLocaleString('en-US')} {i.basePlural}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {items.length > 12 && (
        <p className="mt-2 text-xs text-ink-subtle">
          {items.length - 12} more in the PDF (Export PDF › Reorder list).
        </p>
      )}
    </section>
  );
}
