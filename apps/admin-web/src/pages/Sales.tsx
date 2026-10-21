import type { owner } from '@pharmapro/contracts';
import { BarChart } from '../components/BarChart';
import {
  Badge,
  Card,
  DateRange,
  Drawer,
  ErrorState,
  Kpi,
  PageHeader,
  Pagination,
  SearchBox,
  Skeleton,
  Table,
  Tabs,
  defaultRange,
} from '../components/kit';
import { dateTime, day, dayShort, monthLabel, num, pkr, pkrCompact } from '../lib/format';
import { href, useParams } from '../lib/router';
import { useQuery } from '../lib/useQuery';

type SalesPage = owner.Page<owner.SaleRow> & { totals: { count: number; grossPaisa: number } };

export function SalesPage() {
  const [p, set] = useParams({ ...defaultRange(30), q: '', page: '1', sale: '' });
  const q = useQuery<SalesPage>('/owner/v1/sales', {
    from: p.from,
    to: p.to,
    q: p.q,
    page: p.page,
    pageSize: 25,
  });
  const d = q.data;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales"
        description="Every completed sale from the pharmacy, by Pakistan business day. Sales are read-only; returns are separate records."
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRange from={p.from} to={p.to} onChange={(r) => set({ ...r, page: '1' })} />
        <SearchBox
          label="Search receipts"
          placeholder="Receipt number"
          value={p.q}
          onChange={(v) => set({ q: v, page: '1' })}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <Kpi label="Sales" value={d ? num(d.totals.count) : '…'} />
        <Kpi label="Gross sales" value={d ? pkr(d.totals.grossPaisa) : '…'} />
      </div>
      <Card>
        {q.error && !d ? (
          <ErrorState error={q.error} onRetry={q.reload} />
        ) : (
          <>
            <Table<owner.SaleRow>
              caption="Sales"
              loading={q.loading}
              rows={d?.items ?? []}
              rowKey={(r) => r.id}
              onOpen={(r) => set({ sale: r.id })}
              empty={
                p.q
                  ? 'No receipt matches this number in the chosen days.'
                  : 'No sales were recorded on these days.'
              }
              columns={[
                {
                  key: 'receipt',
                  header: 'Receipt',
                  cell: (r) => (
                    <span className="font-semibold text-ink tabular-nums">{r.receiptNo}</span>
                  ),
                },
                {
                  key: 'time',
                  header: 'Date & time',
                  cell: (r) => <span className="tabular-nums">{dateTime(r.completedAt)}</span>,
                  hideBelow: 'sm',
                },
                {
                  key: 'lines',
                  header: 'Lines',
                  align: 'right',
                  cell: (r) => r.lineCount,
                  hideBelow: 'md',
                },
                ...(d?.items.some((r) => r.cashierName)
                  ? [
                      {
                        key: 'cashier',
                        header: 'Cashier',
                        cell: (r: owner.SaleRow) => r.cashierName ?? '—',
                        hideBelow: 'lg' as const,
                      },
                    ]
                  : []),
                {
                  key: 'returns',
                  header: 'Returns',
                  cell: (r) =>
                    r.returnCount > 0 ? (
                      <Badge tone="warn">
                        {r.refundedPaisa > 0
                          ? `${pkr(r.refundedPaisa)} refunded`
                          : 'Goods returned'}
                      </Badge>
                    ) : null,
                  hideBelow: 'md',
                },
                {
                  key: 'total',
                  header: 'Total',
                  align: 'right',
                  cell: (r) => <span className="font-semibold">{pkr(r.totalPaisa)}</span>,
                },
              ]}
            />
            {d && (
              <Pagination
                page={d.page}
                pageSize={d.pageSize}
                total={d.total}
                onPage={(n) => set({ page: String(n) })}
              />
            )}
          </>
        )}
      </Card>
      <SaleDrawer id={p.sale} onClose={() => set({ sale: '' })} />
    </div>
  );
}

export function SaleDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery<owner.SaleDetail>(id ? `/owner/v1/sales/${encodeURIComponent(id)}` : null);
  const s = q.data && q.data.id === id ? q.data : null;
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={s ? `Receipt ${s.receiptNo}` : 'Receipt'}
      subtitle={
        s
          ? `${dateTime(s.completedAt)} · business day ${day(s.businessDate)}${s.cashierName ? ` · ${s.cashierName}` : ''}`
          : undefined
      }
    >
      {q.error && !s ? (
        <ErrorState error={q.error} />
      ) : !s ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-4">
          <table className="w-full text-sm">
            <caption className="sr-only">Items</caption>
            <thead className="border-b border-line text-xs font-semibold text-ink-subtle uppercase">
              <tr>
                <th className="py-1.5 text-left">Medicine</th>
                <th className="py-1.5 text-right">Qty</th>
                <th className="py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.lineNo} className="border-b border-line align-top">
                  <td className="py-2 pr-2">
                    <p className="font-medium text-ink">{l.productName}</p>
                    <p className="text-xs text-ink-subtle tabular-nums">
                      {pkr(l.unitPricePaisa)} per {l.unitLabel.toLowerCase()} ·{' '}
                      {l.batches.map((b) => `${b.batchNo} (${b.quantityBase})`).join(', ')}
                    </p>
                    {l.serials.length > 0 && (
                      <p className="text-xs text-ink-subtle">Serials {l.serials.join(', ')}</p>
                    )}
                    {l.returnedQuantity > 0 && (
                      <Badge tone="warn">{l.returnedQuantity} returned</Badge>
                    )}
                  </td>
                  <td className="py-2 text-right tabular-nums whitespace-nowrap">
                    {l.quantity} {l.unitLabel}
                    <span className="block text-xs text-ink-subtle">
                      {num(l.baseQuantity)} {l.baseUnitPlural}
                    </span>
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums">
                    {pkr(l.lineTotalPaisa)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto max-w-xs space-y-1 text-sm tabular-nums">
            <div className="flex justify-between text-base font-semibold">
              <dt>Total</dt>
              <dd>{pkr(s.totalPaisa)}</dd>
            </div>
            {s.payments.map((pay, i) => (
              <div key={i} className="flex justify-between text-ink-subtle">
                <dt>Cash received</dt>
                <dd>
                  {pkr(pay.tenderedPaisa)} · change {pkr(pay.changePaisa)}
                </dd>
              </div>
            ))}
          </dl>
          {s.returns.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold tracking-wide text-ink-subtle uppercase">
                Returns against this sale
              </h3>
              <ul className="mt-1 space-y-1 text-sm">
                {s.returns.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      className="font-medium text-accent-700 hover:underline"
                      href={href('/returns', {
                        ret: r.id,
                        from: r.businessDate,
                        to: r.businessDate,
                      })}
                    >
                      {r.returnNo}
                    </a>
                    <span className="text-ink-subtle">{day(r.businessDate)}</span>
                    {r.kind === 'refund' ? (
                      <Badge tone="warn">{pkr(r.refundPaisa)} cash refund</Badge>
                    ) : (
                      <Badge>No refund</Badge>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-ink-subtle">
                The original sale is never changed; returns are separate records.
              </p>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export function ReportsPage({ cashierReports }: { cashierReports: boolean }) {
  const [p, set] = useParams({ ...defaultRange(30), g: 'day', by: 'revenue' });
  const granularity = p.g as 'day' | 'week' | 'month';
  const series = useQuery<{ points: owner.SeriesPoint[] }>('/owner/v1/reports/series', {
    from: p.from,
    to: p.to,
    granularity,
  });
  const top = useQuery<{ items: owner.TopMedicine[] }>('/owner/v1/reports/top-medicines', {
    from: p.from,
    to: p.to,
    by: p.by,
    limit: 15,
  });
  const cashiers = useQuery<{ items: owner.CashierRow[] }>(
    cashierReports ? '/owner/v1/reports/cashiers' : null,
    { from: p.from, to: p.to },
  );
  const pts = series.data?.points ?? [];
  const totals = pts.reduce(
    (a, x) => ({ g: a.g + x.grossPaisa, r: a.r + x.refundedPaisa, n: a.n + x.salesCount }),
    { g: 0, r: 0, n: 0 },
  );
  const label = (b: string) =>
    granularity === 'month'
      ? monthLabel(b)
      : granularity === 'week'
        ? `Wk ${dayShort(b)}`
        : dayShort(b);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Reports"
        description="Sales totals by day, week or month. Refunds are counted on the day they were paid. Weeks start on Monday."
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRange from={p.from} to={p.to} onChange={(r) => set(r)} />
        <Tabs
          label="Group by"
          value={granularity}
          onChange={(g) => set({ g })}
          options={[
            { value: 'day', label: 'Daily' },
            { value: 'week', label: 'Weekly' },
            { value: 'month', label: 'Monthly' },
          ]}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Gross sales"
          value={series.data ? pkr(totals.g) : '…'}
          hint={`${num(totals.n)} sales`}
        />
        <Kpi label="Refunds" value={series.data ? pkr(totals.r) : '…'} />
        <Kpi label="Net sales" value={series.data ? pkr(totals.g - totals.r) : '…'} />
        <Kpi
          label="Average sale"
          value={series.data && totals.n ? pkr(Math.round(totals.g / totals.n)) : '—'}
          hint="Gross ÷ number of sales"
        />
      </div>
      <Card
        title={`${granularity === 'day' ? 'Daily' : granularity === 'week' ? 'Weekly' : 'Monthly'} net sales`}
        subtitle="Gross sales minus refunds paid in the period"
        padded
      >
        {series.error ? (
          <ErrorState error={series.error} onRetry={series.reload} />
        ) : !series.data ? (
          <Skeleton className="h-[220px]" />
        ) : (
          <BarChart
            label="Net sales"
            format={pkrCompact}
            bars={pts.map((x) => ({
              key: x.bucket,
              label: label(x.bucket),
              value: Math.max(0, x.netPaisa),
              detail: [
                `Gross ${pkr(x.grossPaisa)}`,
                `Refunds ${pkr(x.refundedPaisa)}`,
                `Net ${pkr(x.netPaisa)}`,
                `${num(x.salesCount)} sales`,
              ],
            }))}
          />
        )}
      </Card>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card
          title="Top-selling medicines"
          subtitle="Quantities in each medicine's smallest unit (e.g. tablets); revenue at the prices charged"
          action={
            <Tabs
              label="Rank by"
              value={p.by as 'revenue' | 'quantity'}
              onChange={(by) => set({ by })}
              options={[
                { value: 'revenue', label: 'Revenue' },
                { value: 'quantity', label: 'Quantity' },
              ]}
            />
          }
        >
          {top.error ? (
            <ErrorState error={top.error} onRetry={top.reload} />
          ) : (
            <Table<owner.TopMedicine>
              caption="Top-selling medicines"
              loading={top.loading}
              rows={top.data?.items ?? []}
              rowKey={(r) => r.productId}
              empty="No sales in this period."
              columns={[
                {
                  key: 'name',
                  header: 'Medicine',
                  cell: (r) => <span className="font-medium text-ink">{r.productName}</span>,
                },
                {
                  key: 'qty',
                  header: 'Sold',
                  align: 'right',
                  cell: (r) => `${num(r.soldBase)} ${r.baseUnitPlural}`,
                },
                {
                  key: 'ret',
                  header: 'Returned',
                  align: 'right',
                  cell: (r) => (r.returnedBase ? num(r.returnedBase) : '—'),
                  hideBelow: 'md',
                },
                {
                  key: 'rev',
                  header: 'Revenue',
                  align: 'right',
                  cell: (r) => <span className="font-semibold">{pkr(r.revenuePaisa)}</span>,
                },
              ]}
            />
          )}
        </Card>
        <Card
          title="Cashiers"
          subtitle={
            cashierReports
              ? 'Sales recorded per cashier'
              : 'Switched off until the owner approves cashier reports and staff names in the cloud (decisions Q-50, Q-62).'
          }
        >
          {!cashierReports ? (
            <p className="px-4 py-6 text-sm text-ink-subtle">Cashier figures are not shown.</p>
          ) : cashiers.error ? (
            <ErrorState error={cashiers.error} />
          ) : (
            <Table<owner.CashierRow>
              caption="Cashiers"
              loading={cashiers.loading}
              rows={cashiers.data?.items ?? []}
              rowKey={(r) => r.cashierId}
              empty="No sales in this period."
              columns={[
                { key: 'n', header: 'Cashier', cell: (r) => r.cashierName },
                { key: 'c', header: 'Sales', align: 'right', cell: (r) => num(r.salesCount) },
                { key: 'g', header: 'Gross', align: 'right', cell: (r) => pkr(r.grossPaisa) },
              ]}
            />
          )}
        </Card>
      </div>
    </div>
  );
}
