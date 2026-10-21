import type { owner } from '@pharmapro/contracts';
import type { Column } from '../components/kit';
import {
  Badge,
  Card,
  DateRange,
  Drawer,
  ErrorState,
  PageHeader,
  Pagination,
  SearchBox,
  Skeleton,
  Table,
  Tabs,
  defaultRange,
} from '../components/kit';
import { cx } from '../components/ui';
import { dateTime, day, num, pkr } from '../lib/format';
import { useParams } from '../lib/router';
import { useQuery } from '../lib/useQuery';

const STATUS: Record<
  owner.ProductStock['status'],
  { tone: 'ok' | 'warn' | 'danger' | 'neutral'; label: string }
> = {
  ok: { tone: 'ok', label: 'In stock' },
  low: { tone: 'warn', label: 'Low stock' },
  out: { tone: 'danger', label: 'Out of stock' },
  expired_only: { tone: 'danger', label: 'Only expired stock' },
  disabled: { tone: 'neutral', label: 'Disabled' },
};
const BATCH: Record<
  owner.BatchRow['status'],
  { tone: 'ok' | 'warn' | 'danger' | 'neutral'; label: string }
> = {
  ok: { tone: 'ok', label: 'Sellable' },
  expiring: { tone: 'warn', label: 'Expiring soon' },
  expired: { tone: 'danger', label: 'Expired · not sellable' },
  empty: { tone: 'neutral', label: 'Empty' },
};
const qty = (n: number, unit: string) => `${num(n)} ${unit}`;

export function InventoryPage() {
  const [p, set] = useParams({ tab: 'medicines', product: '' });
  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        description="Stock as recorded by the pharmacy computer. Sellable = not expired and not disabled. Returned medicine is held separately and is never counted as sellable."
      />
      <Tabs
        label="Inventory views"
        value={p.tab as 'medicines' | 'expiry' | 'movements'}
        onChange={(tab) => set({ tab })}
        options={[
          { value: 'medicines', label: 'Medicines' },
          { value: 'expiry', label: 'Expiry' },
          { value: 'movements', label: 'Stock movements' },
        ]}
      />
      {p.tab === 'expiry' ? (
        <Expiry onOpen={(id) => set({ product: id })} />
      ) : p.tab === 'movements' ? (
        <Movements />
      ) : (
        <Medicines onOpen={(id) => set({ product: id })} />
      )}
      <ProductDrawer id={p.product} onClose={() => set({ product: '' })} />
    </div>
  );
}

function Medicines({ onOpen }: { onOpen: (id: string) => void }) {
  const [p, set] = useParams({ q: '', filter: 'all', page: '1' });
  const q = useQuery<owner.Page<owner.ProductStock>>('/owner/v1/inventory/products', {
    q: p.q,
    filter: p.filter,
    page: p.page,
    pageSize: 25,
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <SearchBox
          label="Search medicines"
          placeholder="Brand or generic name"
          value={p.q}
          onChange={(v) => set({ q: v, page: '1' })}
        />
        <label className="flex items-center gap-2 text-[13px] text-ink-subtle">
          Show
          <select
            value={p.filter}
            onChange={(e) => set({ filter: e.target.value, page: '1' })}
            className="h-9 rounded-lg border border-line-strong bg-surface px-2 text-sm text-ink focus:ring-2 focus:ring-accent-100 focus:outline-none"
          >
            <option value="all">All medicines</option>
            <option value="in_stock">In stock</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
            <option value="expired_only">Only expired stock</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>
      </div>
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <>
          <Table<owner.ProductStock>
            caption="Medicines"
            loading={q.loading}
            rows={q.data?.items ?? []}
            rowKey={(r) => r.productId}
            onOpen={(r) => onOpen(r.productId)}
            empty={p.q ? 'No medicine matches this search.' : 'No medicines in this view.'}
            columns={[
              {
                key: 'name',
                header: 'Medicine',
                cell: (r) => (
                  <span>
                    <span className="font-medium text-ink">{r.productName}</span>
                    {r.genericName && (
                      <span className="block text-xs text-ink-subtle">{r.genericName}</span>
                    )}
                  </span>
                ),
              },
              {
                key: 'sellable',
                header: 'Sellable',
                align: 'right',
                cell: (r) => (
                  <span className="font-semibold">{qty(r.sellableBase, r.baseUnitPlural)}</span>
                ),
              },
              {
                key: 'nonsell',
                header: 'Not sellable',
                align: 'right',
                hideBelow: 'md',
                cell: (r) =>
                  r.onHandBase - r.sellableBase > 0 ? (
                    <span className="text-danger-700">{num(r.onHandBase - r.sellableBase)}</span>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'held',
                header: 'Returned (held)',
                align: 'right',
                hideBelow: 'lg',
                cell: (r) => (r.quarantineBase > 0 ? num(r.quarantineBase) : '—'),
              },
              {
                key: 'exp',
                header: 'Next expiry',
                hideBelow: 'lg',
                cell: (r) => (r.nearestSellableExpiry ? day(r.nearestSellableExpiry) : '—'),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (r) => <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>,
              },
              {
                key: 'value',
                header: 'Value',
                align: 'right',
                hideBelow: 'sm',
                cell: (r) =>
                  r.sellableValuePaisa === null ? (
                    <span title="A receipt without cost">—</span>
                  ) : (
                    pkr(r.sellableValuePaisa)
                  ),
              },
            ]}
          />
          {q.data && (
            <Pagination
              page={q.data.page}
              pageSize={q.data.pageSize}
              total={q.data.total}
              onPage={(n) => set({ page: String(n) })}
            />
          )}
        </>
      )}
    </Card>
  );
}

function Expiry({ onOpen }: { onOpen: (id: string) => void }) {
  const [p, set] = useParams({ batch: 'expiring', q: '', page: '1' });
  const q = useQuery<owner.Page<owner.BatchRow>>('/owner/v1/inventory/batches', {
    filter: p.batch,
    q: p.q,
    page: p.page,
    pageSize: 25,
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <Tabs
          label="Batches"
          value={p.batch as 'expiring' | 'expired' | 'in_stock'}
          onChange={(batch) => set({ batch, page: '1' })}
          options={[
            { value: 'expiring', label: 'Expiring ≤ 90 days' },
            { value: 'expired', label: 'Expired' },
            { value: 'in_stock', label: 'All batches with stock' },
          ]}
        />
        <SearchBox
          label="Search batches"
          placeholder="Medicine or batch number"
          value={p.q}
          onChange={(v) => set({ q: v, page: '1' })}
        />
      </div>
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <>
          <Table<owner.BatchRow>
            caption="Batches"
            loading={q.loading}
            rows={q.data?.items ?? []}
            rowKey={(r) => r.batchId}
            onOpen={(r) => onOpen(r.productId)}
            empty={p.batch === 'expired' ? 'No expired batch has stock.' : 'No batch in this view.'}
            columns={batchColumns(true)}
          />
          {q.data && (
            <Pagination
              page={q.data.page}
              pageSize={q.data.pageSize}
              total={q.data.total}
              onPage={(n) => set({ page: String(n) })}
            />
          )}
        </>
      )}
    </Card>
  );
}

function batchColumns(withProduct: boolean): Array<Column<owner.BatchRow>> {
  return [
    ...(withProduct
      ? [
          {
            key: 'p',
            header: 'Medicine',
            cell: (r: owner.BatchRow) => (
              <span className="font-medium text-ink">{r.productName}</span>
            ),
          },
        ]
      : []),
    { key: 'b', header: 'Batch', cell: (r) => <span className="tabular-nums">{r.batchNo}</span> },
    {
      key: 'e',
      header: 'Expiry',
      cell: (r) => (
        <span
          className={cx(
            'tabular-nums',
            r.status === 'expired' && 'text-danger-700',
            r.status === 'expiring' && 'text-warn-700',
          )}
        >
          {day(r.expiryDate)}
          <span className="block text-xs text-ink-subtle">
            {r.daysToExpiry < 0
              ? `${num(-r.daysToExpiry)} days ago`
              : `in ${num(r.daysToExpiry)} days`}
          </span>
        </span>
      ),
    },
    {
      key: 'q',
      header: 'On hand',
      align: 'right',
      cell: (r) => qty(r.onHandBase, r.baseUnitPlural),
    },
    {
      key: 's',
      header: 'Status',
      cell: (r) => <Badge tone={BATCH[r.status].tone}>{BATCH[r.status].label}</Badge>,
    },
    {
      key: 'v',
      header: 'Value at cost',
      align: 'right',
      hideBelow: 'md',
      cell: (r) =>
        r.valuePaisa === null ? (
          <span title="A receipt for this batch has no cost">No cost</span>
        ) : (
          pkr(r.valuePaisa)
        ),
    },
  ];
}

const KIND: Record<string, string> = {
  opening: 'Opening stock',
  purchase: 'Purchase',
  adjustment: 'Adjustment',
  sale: 'Sale',
  return_release: 'Return released',
};

function Movements() {
  const [p, set] = useParams({ ...defaultRange(7), kind: 'all', page: '1' });
  const q = useQuery<owner.Page<owner.MovementRow>>('/owner/v1/inventory/movements', {
    from: p.from,
    to: p.to,
    kind: p.kind,
    page: p.page,
    pageSize: 50,
  });
  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-3">
        <DateRange from={p.from} to={p.to} onChange={(r) => set({ ...r, page: '1' })} />
        <label className="flex items-center gap-2 text-[13px] text-ink-subtle">
          Type
          <select
            value={p.kind}
            onChange={(e) => set({ kind: e.target.value, page: '1' })}
            className="h-9 rounded-lg border border-line-strong bg-surface px-2 text-sm text-ink focus:ring-2 focus:ring-accent-100 focus:outline-none"
          >
            <option value="all">All</option>
            {Object.entries(KIND).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : (
        <>
          <Table<owner.MovementRow>
            caption="Stock movements"
            loading={q.loading}
            rows={q.data?.items ?? []}
            rowKey={(r) => String(r.id)}
            empty="No stock movements on these days."
            columns={[
              {
                key: 't',
                header: 'When',
                cell: (r) => (
                  <span className="tabular-nums whitespace-nowrap">{dateTime(r.occurredAt)}</span>
                ),
              },
              {
                key: 'p',
                header: 'Medicine',
                cell: (r) => (
                  <span className="text-ink">
                    {r.productName}
                    <span className="block text-xs text-ink-subtle">Batch {r.batchNo}</span>
                  </span>
                ),
              },
              {
                key: 'k',
                header: 'Type',
                hideBelow: 'sm',
                cell: (r) => (
                  <span>
                    {KIND[r.kind] ?? r.kind}
                    {r.reason && <span className="block text-xs text-ink-subtle">{r.reason}</span>}
                  </span>
                ),
              },
              {
                key: 'q',
                header: 'Change',
                align: 'right',
                cell: (r) => (
                  <span className={r.quantityBase < 0 ? 'text-danger-700' : 'text-ok-700'}>
                    {r.quantityBase > 0 ? '+' : ''}
                    {num(r.quantityBase)}
                  </span>
                ),
              },
              {
                key: 'b',
                header: 'Batch balance',
                align: 'right',
                hideBelow: 'md',
                cell: (r) => qty(r.balanceAfterBase, r.baseUnitPlural),
              },
            ]}
          />
          {q.data && (
            <Pagination
              page={q.data.page}
              pageSize={q.data.pageSize}
              total={q.data.total}
              onPage={(n) => set({ page: String(n) })}
            />
          )}
        </>
      )}
    </Card>
  );
}

function ProductDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery<owner.ProductDetail>(
    id ? `/owner/v1/inventory/products/${encodeURIComponent(id)}` : null,
  );
  const d = q.data && q.data.product.productId === id ? q.data : null;
  const p = d?.product;
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={p?.productName ?? 'Medicine'}
      subtitle={
        p ? [p.genericName, p.manufacturer].filter(Boolean).join(' · ') || undefined : undefined
      }
    >
      {q.error && !d ? (
        <ErrorState error={q.error} />
      ) : !d || !p ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Mini label="Sellable" value={qty(p.sellableBase, p.baseUnitPlural)} />
            <Mini
              label="Expired"
              value={num(p.expiredBase)}
              tone={p.expiredBase > 0 ? 'danger' : undefined}
            />
            <Mini label="Returned (held)" value={num(p.quarantineBase)} />
            <Mini
              label="Value at cost"
              value={p.sellableValuePaisa === null ? '—' : pkr(p.sellableValuePaisa)}
            />
          </div>
          <section>
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
              Batches
            </h3>
            <div className="rounded-lg border border-line">
              <Table<owner.BatchRow>
                caption="Batches"
                rows={d.batches}
                rowKey={(r) => r.batchId}
                empty="No batches."
                columns={batchColumns(false)}
              />
            </div>
          </section>
          <section>
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
              Selling units and prices
            </h3>
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">
              {d.units.map((u) => (
                <li key={u.label} className="flex justify-between px-3 py-2">
                  <span>
                    {u.label}{' '}
                    <span className="text-xs text-ink-subtle">
                      = {num(u.baseUnitsPerUnit)} {p.baseUnitPlural}
                    </span>
                    {!u.isActive && <Badge>inactive</Badge>}
                  </span>
                  <span className="tabular-nums">
                    {u.pricePaisa === null ? 'No price' : pkr(u.pricePaisa)}
                  </span>
                </li>
              ))}
            </ul>
            {d.barcodes.length > 0 && (
              <p className="mt-1 text-xs text-ink-subtle">Barcodes {d.barcodes.join(', ')}</p>
            )}
          </section>
          {d.quarantine.length > 0 && (
            <section>
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-ink-subtle uppercase">
                Returned stock (not sellable)
              </h3>
              <ul className="space-y-1 text-sm">
                {d.quarantine.map((l) => (
                  <li key={l.lotId} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {l.returnNo} · batch {l.batchNo}
                    </span>
                    <span className="tabular-nums">
                      {l.heldBase > 0 ? `${num(l.heldBase)} held` : 'Decided'}
                    </span>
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

export function Mini({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'danger' | undefined;
}) {
  return (
    <div className="rounded-lg bg-surface-muted px-3 py-2">
      <p className="text-xs text-ink-subtle">{label}</p>
      <p
        className={cx(
          'font-semibold tabular-nums',
          tone === 'danger' ? 'text-danger-700' : 'text-ink',
        )}
      >
        {value}
      </p>
    </div>
  );
}
