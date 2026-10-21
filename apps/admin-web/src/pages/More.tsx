import type { owner } from '@pharmapro/contracts';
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
import { addDays, ago, dateTime, day, karachiToday, num, pkr } from '../lib/format';
import { href, useParams } from '../lib/router';
import { useQuery } from '../lib/useQuery';
import { Mini } from './Inventory';

// ---------------------------------------------------------------------------------------------
// Purchases and suppliers
// ---------------------------------------------------------------------------------------------

export function PurchasesPage() {
  const [p, set] = useParams({
    tab: 'purchases',
    ...defaultRange(90),
    q: '',
    page: '1',
    purchase: '',
  });
  const purchases = useQuery<owner.Page<owner.PurchaseRow> & { totalCostPaisa: number }>(
    p.tab === 'purchases' ? '/owner/v1/purchases' : null,
    {
      from: p.from,
      to: p.to,
      q: p.q,
      page: p.page,
      pageSize: 25,
    },
  );
  const suppliers = useQuery<{ items: owner.SupplierRow[] }>(
    p.tab === 'suppliers' ? '/owner/v1/suppliers' : null,
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchases"
        description="Supplier invoices received at the pharmacy, by invoice date. Costs are what the pharmacy recorded."
      />
      <Tabs
        label="Purchases views"
        value={p.tab as 'purchases' | 'suppliers'}
        onChange={(tab) => set({ tab, page: '1' })}
        options={[
          { value: 'purchases', label: 'Purchases' },
          { value: 'suppliers', label: 'Suppliers' },
        ]}
      />
      {p.tab === 'suppliers' ? (
        <Card>
          {suppliers.error ? (
            <ErrorState error={suppliers.error} onRetry={suppliers.reload} />
          ) : (
            <Table<owner.SupplierRow>
              caption="Suppliers"
              loading={suppliers.loading}
              rows={suppliers.data?.items ?? []}
              rowKey={(r) => r.id}
              onOpen={(r) =>
                set({
                  tab: 'purchases',
                  q: r.name,
                  page: '1',
                  from: addDays(karachiToday(), -1000),
                  to: karachiToday(),
                })
              }
              empty="No suppliers recorded."
              columns={[
                {
                  key: 'n',
                  header: 'Supplier',
                  cell: (r) => (
                    <span className="font-medium text-ink">
                      {r.name}
                      {!r.isActive && (
                        <>
                          {' '}
                          <Badge>inactive</Badge>
                        </>
                      )}
                    </span>
                  ),
                },
                { key: 'ph', header: 'Phone', hideBelow: 'md', cell: (r) => r.phone ?? '—' },
                { key: 'c', header: 'Invoices', align: 'right', cell: (r) => num(r.purchaseCount) },
                {
                  key: 'l',
                  header: 'Last purchase',
                  hideBelow: 'sm',
                  cell: (r) => dateTime(r.lastPurchaseAt),
                },
                {
                  key: 't',
                  header: 'Total cost',
                  align: 'right',
                  cell: (r) => <span className="font-semibold">{pkr(r.totalCostPaisa)}</span>,
                },
              ]}
            />
          )}
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <DateRange from={p.from} to={p.to} onChange={(r) => set({ ...r, page: '1' })} />
            <SearchBox
              label="Search purchases"
              placeholder="Supplier or invoice number"
              value={p.q}
              onChange={(v) => set({ q: v, page: '1' })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <Kpi label="Invoices" value={purchases.data ? num(purchases.data.total) : '…'} />
            <Kpi
              label="Total cost"
              value={purchases.data ? pkr(purchases.data.totalCostPaisa) : '…'}
            />
          </div>
          <Card>
            {purchases.error && !purchases.data ? (
              <ErrorState error={purchases.error} onRetry={purchases.reload} />
            ) : (
              <>
                <Table<owner.PurchaseRow>
                  caption="Purchases"
                  loading={purchases.loading}
                  rows={purchases.data?.items ?? []}
                  rowKey={(r) => r.id}
                  onOpen={(r) => set({ purchase: r.id })}
                  empty="No purchases in these days."
                  columns={[
                    {
                      key: 'i',
                      header: 'Invoice',
                      cell: (r) => (
                        <span className="font-medium text-ink">
                          {r.supplierInvoiceNo}
                          <span className="block text-xs text-ink-subtle">{r.supplierName}</span>
                        </span>
                      ),
                    },
                    {
                      key: 'd',
                      header: 'Invoice date',
                      hideBelow: 'sm',
                      cell: (r) => day(r.invoiceDate),
                    },
                    {
                      key: 'l',
                      header: 'Lines',
                      align: 'right',
                      hideBelow: 'md',
                      cell: (r) => r.lineCount,
                    },
                    {
                      key: 't',
                      header: 'Cost',
                      align: 'right',
                      cell: (r) => <span className="font-semibold">{pkr(r.totalCostPaisa)}</span>,
                    },
                  ]}
                />
                {purchases.data && (
                  <Pagination
                    page={purchases.data.page}
                    pageSize={purchases.data.pageSize}
                    total={purchases.data.total}
                    onPage={(n) => set({ page: String(n) })}
                  />
                )}
              </>
            )}
          </Card>
        </>
      )}
      <PurchaseDrawer id={p.purchase} onClose={() => set({ purchase: '' })} />
    </div>
  );
}

function PurchaseDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery<owner.PurchaseDetail>(
    id ? `/owner/v1/purchases/${encodeURIComponent(id)}` : null,
  );
  const d = q.data && q.data.id === id ? q.data : null;
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={d ? `Invoice ${d.supplierInvoiceNo}` : 'Purchase'}
      subtitle={
        d
          ? `${d.supplierName} · ${day(d.invoiceDate)} · received ${dateTime(d.postedAt)}`
          : undefined
      }
    >
      {q.error && !d ? (
        <ErrorState error={q.error} />
      ) : !d ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-3">
          <Table<owner.PurchaseDetail['lines'][number]>
            caption="Purchase lines"
            rows={d.lines}
            rowKey={(r) => String(r.lineNo)}
            empty="No lines."
            columns={[
              {
                key: 'm',
                header: 'Medicine',
                cell: (r) => (
                  <span className="text-ink">
                    {r.productName}
                    <span className="block text-xs text-ink-subtle">
                      Batch {r.batchNo} · exp {r.expiryDate ? day(r.expiryDate) : '—'}
                    </span>
                  </span>
                ),
              },
              {
                key: 'q',
                header: 'Qty',
                align: 'right',
                cell: (r) => `${num(r.quantity)} ${r.unitLabel ?? ''}`,
              },
              { key: 'c', header: 'Cost', align: 'right', cell: (r) => pkr(r.lineCostPaisa) },
            ]}
          />
          <p className="flex justify-between border-t border-line pt-2 font-semibold tabular-nums">
            <span>Total cost</span>
            <span>{pkr(d.totalCostPaisa)}</span>
          </p>
          {d.notes && <p className="text-sm text-ink-subtle">{d.notes}</p>}
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------
// Returns and returned stock
// ---------------------------------------------------------------------------------------------

const DECISION: Record<string, string> = {
  release_to_stock: 'Released to stock',
  dispose: 'Disposed',
  return_to_supplier: 'Returned to supplier',
};

export function ReturnsPage() {
  const [p, set] = useParams({
    tab: 'returns',
    ...defaultRange(30),
    q: '',
    page: '1',
    ret: '',
    held: 'held',
  });
  const rets = useQuery<owner.Page<owner.ReturnRow> & { refundedPaisa: number }>(
    p.tab === 'returns' ? '/owner/v1/returns' : null,
    {
      from: p.from,
      to: p.to,
      q: p.q,
      page: p.page,
      pageSize: 25,
    },
  );
  const lots = useQuery<owner.Page<owner.QuarantineRow>>(
    p.tab === 'stock' ? '/owner/v1/quarantine' : null,
    { filter: p.held, page: p.page, pageSize: 25 },
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns"
        description="Returns recorded at the pharmacy against original receipts. Cash refunds and no-refund returns are shown separately; returned medicine is held apart and is not sellable."
      />
      <Tabs
        label="Returns views"
        value={p.tab as 'returns' | 'stock'}
        onChange={(tab) => set({ tab, page: '1' })}
        options={[
          { value: 'returns', label: 'Returns' },
          { value: 'stock', label: 'Returned stock' },
        ]}
      />
      {p.tab === 'stock' ? (
        <Card
          action={undefined}
          title="Returned stock"
          subtitle="Held until an administrator at the pharmacy decides; never part of sellable stock"
        >
          <div className="border-b border-line px-4 py-2">
            <Tabs
              label="Show"
              value={p.held as 'held' | 'all'}
              onChange={(held) => set({ held, page: '1' })}
              options={[
                { value: 'held', label: 'Still held' },
                { value: 'all', label: 'All, with decisions' },
              ]}
            />
          </div>
          {lots.error && !lots.data ? (
            <ErrorState error={lots.error} onRetry={lots.reload} />
          ) : (
            <>
              <Table<owner.QuarantineRow>
                caption="Returned stock"
                loading={lots.loading}
                rows={lots.data?.items ?? []}
                rowKey={(r) => r.lotId}
                onOpen={(r) => set({ tab: 'returns', ret: r.returnId })}
                empty="No returned medicine is held."
                columns={[
                  {
                    key: 'm',
                    header: 'Medicine',
                    cell: (r) => (
                      <span className="text-ink">
                        {r.productName}
                        <span className="block text-xs text-ink-subtle">
                          Batch {r.batchNo} · {r.returnNo}
                        </span>
                      </span>
                    ),
                  },
                  {
                    key: 'c',
                    header: 'Condition',
                    hideBelow: 'md',
                    cell: (r) => r.condition.replaceAll('_', ' '),
                  },
                  {
                    key: 'h',
                    header: 'Held',
                    align: 'right',
                    cell: (r) => `${num(r.heldBase)} of ${num(r.quantityBase)} ${r.baseUnitPlural}`,
                  },
                  {
                    key: 'd',
                    header: 'Decision',
                    cell: (r) =>
                      r.dispositions.length === 0 ? (
                        <Badge tone="warn">Awaiting decision</Badge>
                      ) : (
                        <span className="text-xs">
                          {r.dispositions
                            .map(
                              (d) => `${DECISION[d.decision] ?? d.decision} ${num(d.quantityBase)}`,
                            )
                            .join(', ')}
                        </span>
                      ),
                  },
                ]}
              />
              {lots.data && (
                <Pagination
                  page={lots.data.page}
                  pageSize={lots.data.pageSize}
                  total={lots.data.total}
                  onPage={(n) => set({ page: String(n) })}
                />
              )}
            </>
          )}
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <DateRange from={p.from} to={p.to} onChange={(r) => set({ ...r, page: '1' })} />
            <SearchBox
              label="Search returns"
              placeholder="Return or receipt number"
              value={p.q}
              onChange={(v) => set({ q: v, page: '1' })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <Kpi label="Returns" value={rets.data ? num(rets.data.total) : '…'} />
            <Kpi label="Cash refunded" value={rets.data ? pkr(rets.data.refundedPaisa) : '…'} />
          </div>
          <Card>
            {rets.error && !rets.data ? (
              <ErrorState error={rets.error} onRetry={rets.reload} />
            ) : (
              <>
                <Table<owner.ReturnRow>
                  caption="Returns"
                  loading={rets.loading}
                  rows={rets.data?.items ?? []}
                  rowKey={(r) => r.id}
                  onOpen={(r) => set({ ret: r.id })}
                  empty="No returns on these days."
                  columns={[
                    {
                      key: 'n',
                      header: 'Return',
                      cell: (r) => (
                        <span className="font-semibold text-ink tabular-nums">{r.returnNo}</span>
                      ),
                    },
                    {
                      key: 'o',
                      header: 'Original receipt',
                      cell: (r) => <span className="tabular-nums">{r.originalReceiptNo}</span>,
                      hideBelow: 'sm',
                    },
                    {
                      key: 'd',
                      header: 'Date',
                      cell: (r) => dateTime(r.createdAt),
                      hideBelow: 'md',
                    },
                    {
                      key: 'r',
                      header: 'Reason',
                      cell: (r) => r.reasonCode.replaceAll('_', ' '),
                      hideBelow: 'lg',
                    },
                    {
                      key: 'k',
                      header: 'Money',
                      align: 'right',
                      cell: (r) =>
                        r.kind === 'refund' ? (
                          <Badge tone="warn">{pkr(r.refundPaisa)} refunded</Badge>
                        ) : (
                          <Badge>No refund</Badge>
                        ),
                    },
                  ]}
                />
                {rets.data && (
                  <Pagination
                    page={rets.data.page}
                    pageSize={rets.data.pageSize}
                    total={rets.data.total}
                    onPage={(n) => set({ page: String(n) })}
                  />
                )}
              </>
            )}
          </Card>
        </>
      )}
      <ReturnDrawer id={p.ret} onClose={() => set({ ret: '' })} />
    </div>
  );
}

function ReturnDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery<owner.ReturnDetail>(id ? `/owner/v1/returns/${encodeURIComponent(id)}` : null);
  const d = q.data && q.data.id === id ? q.data : null;
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={d ? `Return ${d.returnNo}` : 'Return'}
      subtitle={d ? `${dateTime(d.createdAt)} · business day ${day(d.businessDate)}` : undefined}
    >
      {q.error && !d ? (
        <ErrorState error={q.error} />
      ) : !d ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Mini
              label={d.kind === 'refund' ? 'Cash refunded' : 'Money'}
              value={d.kind === 'refund' ? pkr(d.refundPaisa) : 'No refund'}
            />
            <div className="rounded-lg bg-surface-muted px-3 py-2">
              <p className="text-xs text-ink-subtle">Original receipt</p>
              <a
                className="font-semibold text-accent-700 hover:underline"
                href={href('/sales', {
                  sale: d.saleId,
                  q: d.originalReceiptNo,
                  from: addDays(d.businessDate, -1000),
                  to: d.businessDate,
                })}
              >
                {d.originalReceiptNo}
              </a>
            </div>
          </div>
          <p className="text-sm text-ink-muted">
            {d.reasonCode.replaceAll('_', ' ')} — {d.reasonNote}
          </p>
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {d.lines.map((l) => (
              <li key={l.lineNo} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span>
                  <span className="font-medium text-ink">
                    {l.quantity} {l.unitLabel} · {l.productName}
                  </span>
                  <span className="block text-xs text-ink-subtle">
                    {l.condition.replaceAll('_', ' ')} ·{' '}
                    {l.stockAction === 'dispose' ? 'disposed' : 'held for inspection'} ·{' '}
                    {l.batches.map((b) => `${b.batchNo} (${b.quantityBase})`).join(', ')}
                  </span>
                </span>
                <span className="tabular-nums">
                  {d.kind === 'refund' ? pkr(l.refundPaisa) : '—'}
                </span>
              </li>
            ))}
          </ul>
          {d.quarantine.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
                Returned stock
              </h3>
              <ul className="space-y-1 text-sm">
                {d.quarantine.map((l) => (
                  <li key={l.lotId}>
                    Batch {l.batchNo}: {num(l.heldBase)} {l.baseUnitPlural} held
                    {l.dispositions.map((x, i) => (
                      <span key={i} className="block text-xs text-ink-subtle">
                        {DECISION[x.decision] ?? x.decision} {num(x.quantityBase)} ·{' '}
                        {dateTime(x.decidedAt)} — {x.note}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------
// Sync and data health
// ---------------------------------------------------------------------------------------------

export function SyncPage() {
  const q = useQuery<owner.SyncOverview>('/owner/v1/sync');
  const s = q.data;
  const f = s?.freshness;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Sync & data health"
        description="How current and trustworthy the cloud copy is. The cloud only knows what the pharmacy computer has sent; changes waiting on that computer are visible only in its Sync Center."
      />
      {q.error && !s ? (
        <Card>
          <ErrorState error={q.error} onRetry={q.reload} />
        </Card>
      ) : !s || !f ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Data received" padded>
            <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-2 text-sm">
              <dt className="text-ink-subtle">Status</dt>
              <dd>
                <Badge
                  tone={
                    f.status === 'receiving'
                      ? 'ok'
                      : f.status === 'inconsistent'
                        ? 'danger'
                        : 'warn'
                  }
                >
                  {
                    {
                      receiving: 'Receiving',
                      stale: 'May be out of date',
                      inconsistent: 'Failed a consistency check',
                      revoked: 'Computer disconnected',
                      not_enrolled: 'Not connected',
                    }[f.status]
                  }
                </Badge>
              </dd>
              <dt className="text-ink-subtle">Last data received</dt>
              <dd>
                {dateTime(s.lastBatchAt)}{' '}
                <span className="text-ink-subtle">({ago(s.lastBatchAt)})</span>
              </dd>
              <dt className="text-ink-subtle">Latest change stored</dt>
              <dd className="tabular-nums">#{num(s.acceptedThroughSeq)}</dd>
              <dt className="text-ink-subtle">Initial upload</dt>
              <dd>
                {f.initialSyncComplete
                  ? 'Complete (includes records from before cloud sync)'
                  : `In progress — ${num(Math.min(s.acceptedThroughSeq, s.snapshotThroughSeq))} of ${num(s.snapshotThroughSeq)}`}
              </dd>
              <dt className="text-ink-subtle">Waiting at the pharmacy</dt>
              <dd className="text-ink-subtle">
                Not visible from the cloud — see the desktop Sync Center
              </dd>
            </dl>
            <p className="mt-3 text-[13px] text-ink-muted">{f.detail}</p>
          </Card>
          <Card title="Checkout computer" padded>
            {s.device ? (
              <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-2 text-sm">
                <dt className="text-ink-subtle">Name</dt>
                <dd>{s.device.name}</dd>
                <dt className="text-ink-subtle">Access</dt>
                <dd>
                  {s.device.status === 'active' ? (
                    <Badge tone="ok">Paired</Badge>
                  ) : (
                    <Badge tone="danger">Revoked</Badge>
                  )}
                </dd>
                <dt className="text-ink-subtle">Paired on</dt>
                <dd>{dateTime(s.device.enrolledAt)}</dd>
                <dt className="text-ink-subtle">Last contact</dt>
                <dd>
                  {dateTime(s.device.lastSeenAt)}{' '}
                  <span className="text-ink-subtle">({ago(s.device.lastSeenAt)})</span>
                  <span className="block text-xs text-ink-subtle">
                    A past contact does not mean the computer is online now.
                  </span>
                </dd>
              </dl>
            ) : (
              <p className="text-sm text-ink-subtle">No checkout computer has been paired.</p>
            )}
          </Card>
          <Card title="Last comparison with the pharmacy computer" padded className="lg:col-span-2">
            {s.lastReconciliation ? (
              <div className="space-y-2 text-sm">
                <p>
                  {s.lastReconciliation.matched ? (
                    <Badge tone="ok">Matched</Badge>
                  ) : (
                    <Badge tone="danger">Did not match</Badge>
                  )}{' '}
                  <span className="text-ink-subtle">
                    {dateTime(s.lastReconciliation.checkedAt)} · up to change #
                    {num(s.lastReconciliation.throughSeq)}
                  </span>
                </p>
                {!s.lastReconciliation.matched && (
                  <ul className="list-disc pl-5 text-danger-700">
                    {s.lastReconciliation.differences.map((x) => (
                      <li key={x.metric}>
                        {x.metric}: pharmacy {String(x.local)}, cloud {String(x.cloud)}
                      </li>
                    ))}
                    {s.lastReconciliation.cloudProblems.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-ink-subtle">
                  Run “Compare with cloud” in the desktop Sync Center to check again.
                </p>
              </div>
            ) : (
              <p className="text-sm text-ink-subtle">
                Never compared. Run “Compare with cloud” in the desktop Sync Center.
              </p>
            )}
            <p className="mt-3 text-xs text-ink-subtle">
              Live checks now:{' '}
              {s.problems.length === 0
                ? 'sales, payments, refunds and stock add up.'
                : `${s.problems.length} problem(s) — see the warning above.`}{' '}
              Integrity issues recorded: {num(s.integrityIssues)} · refused changes:{' '}
              {num(s.rejectedEvents)}.
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}
