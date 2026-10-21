import { ArrowRight } from 'lucide-react';
import type { owner } from '@pharmapro/contracts';
import { BarChart } from '../components/BarChart';
import {
  Card,
  DateRange,
  ErrorState,
  Kpi,
  PageHeader,
  Skeleton,
  defaultRange,
} from '../components/kit';
import { day, dayShort, num, pkr, pkrCompact } from '../lib/format';
import { href, useParams } from '../lib/router';
import { useQuery } from '../lib/useQuery';

export function OverviewPage() {
  const [p, set] = useParams(defaultRange(30));
  const q = useQuery<owner.Overview>('/owner/v1/overview', { from: p.from, to: p.to });
  const o = q.data;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Overview"
        description="Sales, refunds and cash for the chosen Pakistan business days; stock as it stands now. Every figure comes from records sent by the pharmacy computer."
      />
      <DateRange from={p.from} to={p.to} onChange={(r) => set(r)} />
      {q.error && !o ? (
        <Card>
          <ErrorState error={q.error} onRetry={q.reload} />
        </Card>
      ) : (
        <>
          <section aria-label="Sales and cash" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {o ? (
              <>
                <Kpi
                  testId="kpi-gross"
                  label="Gross sales"
                  value={pkr(o.sales.grossPaisa)}
                  hint={`${num(o.sales.count)} completed ${o.sales.count === 1 ? 'sale' : 'sales'}`}
                />
                <Kpi
                  testId="kpi-refunds"
                  label="Refunds"
                  value={pkr(o.returns.refundedPaisa)}
                  hint={`${num(o.returns.refundCount)} cash ${o.returns.refundCount === 1 ? 'refund' : 'refunds'} · ${num(o.returns.inventoryOnlyCount)} no-refund`}
                />
                <Kpi
                  testId="kpi-net"
                  label="Net sales"
                  value={pkr(o.netSalesPaisa)}
                  hint="Gross sales minus refunds"
                />
                <Kpi
                  testId="kpi-cash"
                  label="Net cash"
                  value={pkr(o.cash.netPaisa)}
                  hint={`${pkr(o.cash.receivedPaisa)} in · ${pkr(o.cash.refundedPaisa)} out`}
                />
              </>
            ) : (
              Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[86px]" />)
            )}
          </section>

          <Card
            title="Daily gross sales"
            subtitle={
              o
                ? `${day(o.range.from)} – ${day(o.range.to)} · refunds counted on the day they were paid`
                : 'Loading…'
            }
            action={
              <a
                href={href('/reports', { from: p.from, to: p.to })}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-accent-700 hover:underline"
              >
                Reports <ArrowRight aria-hidden className="size-3.5" />
              </a>
            }
            padded
          >
            {o ? (
              o.sales.count === 0 ? (
                <p className="py-10 text-center text-sm text-ink-subtle">
                  No sales were recorded on these days.
                </p>
              ) : (
                <BarChart
                  label="Daily gross sales"
                  format={pkrCompact}
                  bars={o.daily.map((d) => ({
                    key: d.bucket,
                    label: dayShort(d.bucket),
                    value: d.grossPaisa,
                    detail: [
                      `Gross ${pkr(d.grossPaisa)}`,
                      `Refunds ${pkr(d.refundedPaisa)}`,
                      `Net ${pkr(d.netPaisa)}`,
                      `${num(d.salesCount)} sales`,
                    ],
                  }))}
                />
              )
            ) : (
              <Skeleton className="h-[220px]" />
            )}
          </Card>

          <section aria-label="Stock now" className="grid gap-3 lg:grid-cols-3">
            <Card
              title="Stock value now"
              subtitle="At recorded batch cost (not selling price)"
              padded
            >
              {o ? (
                <dl className="space-y-2 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-muted">Sellable stock</dt>
                    <dd
                      className="text-xl font-semibold tabular-nums"
                      data-testid="valuation-sellable"
                    >
                      {pkr(o.valuation.sellablePaisa)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-subtle">Expired (not sellable)</dt>
                    <dd className="tabular-nums">{pkr(o.valuation.expiredPaisa)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-subtle">Disabled medicines</dt>
                    <dd className="tabular-nums">{pkr(o.valuation.disabledPaisa)}</dd>
                  </div>
                  {o.valuation.unvaluedBatches > 0 && (
                    <p className="text-xs text-warn-700">
                      {num(o.valuation.unvaluedBatches)}{' '}
                      {o.valuation.unvaluedBatches === 1 ? 'batch has' : 'batches have'} stock
                      without a recorded cost and {o.valuation.unvaluedBatches === 1 ? 'is' : 'are'}{' '}
                      not included.
                    </p>
                  )}
                  <p className="text-xs text-ink-subtle">{o.valuation.method}</p>
                </dl>
              ) : (
                <Skeleton className="h-32" />
              )}
            </Card>
            <Card
              title="Stock alerts"
              subtitle="Sellable stock only; returned stock is held separately"
              padded
              className="lg:col-span-2"
            >
              {o ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Alert
                    label="Medicines in stock"
                    value={o.stock.productsWithSellableStock}
                    to={href('/inventory', { filter: 'in_stock' })}
                  />
                  <Alert
                    label="Low stock"
                    value={o.stock.lowStockProducts}
                    tone="warn"
                    to={href('/inventory', { filter: 'low' })}
                  />
                  <Alert
                    label="Out of stock"
                    value={o.stock.outOfStockProducts}
                    tone="warn"
                    to={href('/inventory', { filter: 'out' })}
                  />
                  <Alert
                    label="Batches expiring ≤ 90 days"
                    value={o.stock.expiringBatches}
                    tone="warn"
                    to={href('/inventory', { tab: 'expiry' })}
                  />
                  <Alert
                    label="Expired batches with stock"
                    value={o.stock.expiredBatchesWithStock}
                    tone="danger"
                    to={href('/inventory', { tab: 'expiry', batch: 'expired' })}
                  />
                  <Alert
                    label="Returned stock held"
                    value={o.stock.quarantineHeldLots}
                    to={href('/returns', { tab: 'stock' })}
                  />
                </div>
              ) : (
                <Skeleton className="h-32" />
              )}
            </Card>
          </section>
        </>
      )}
    </div>
  );
}

function Alert({
  label,
  value,
  to,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  to: string;
  tone?: 'neutral' | 'warn' | 'danger';
}) {
  return (
    <a
      href={to}
      className="group rounded-lg border border-line px-3 py-2.5 hover:border-line-strong hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:outline-none"
    >
      <p className="text-xs text-ink-subtle">{label}</p>
      <p
        className={
          value > 0 && tone === 'danger'
            ? 'text-xl font-semibold text-danger-700 tabular-nums'
            : value > 0 && tone === 'warn'
              ? 'text-xl font-semibold text-warn-700 tabular-nums'
              : 'text-xl font-semibold text-ink tabular-nums'
        }
      >
        {num(value)}
      </p>
    </a>
  );
}
