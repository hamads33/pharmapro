import { Boxes, History, PackagePlus, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import type { BatchStockRow, MovementRow, ProductStockRow } from '@pharmapro/contracts';
import { formatExpiry } from '@pharmapro/domain';
import { AdminOnly } from '../../components/AdminOnly';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import type { ChipTone } from '../../components/Chip';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, SearchBox, Segmented } from '../../components/ListTable';
import { PageHeader } from '../../components/PageHeader';
import { useAuth } from '../../lib/auth';
import { cx } from '../../lib/cx';
import { formatBase, formatDateTime, formatStock } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { AdjustmentDialog, OpeningStockSheet } from './StockForms';

type View = 'products' | 'batches' | 'movements';

const productStatus: Record<ProductStockRow['status'], { tone: ChipTone; label: string }> = {
  ok: { tone: 'ok', label: 'In stock' },
  low: { tone: 'warn', label: 'Low stock' },
  out: { tone: 'danger', label: 'Out of stock' },
  expired_only: { tone: 'danger', label: 'Only expired' },
};

const batchStatus: Record<
  BatchStockRow['status'],
  { tone: ChipTone; label: (days: number) => string }
> = {
  ok: { tone: 'ok', label: () => 'Sellable' },
  expiring: { tone: 'warn', label: (d) => (d === 0 ? 'Expires today' : `Expires in ${d} d`) },
  expired: { tone: 'danger', label: () => 'Expired — blocked' },
  empty: { tone: 'neutral', label: () => 'Empty' },
};

const kindLabel: Record<MovementRow['kind'], string> = {
  opening: 'Opening stock',
  purchase: 'Purchase',
  adjustment: 'Adjustment',
  sale: 'Sale',
  return_release: 'Return released',
};

export function InventoryPage() {
  const { isAdmin } = useAuth();
  const [view, setView] = useState<View>('products');
  const [query, setQuery] = useState('');
  const [productFilter, setProductFilter] = useState<
    'all' | 'in_stock' | 'low_stock' | 'out_of_stock'
  >('all');
  const [batchFilter, setBatchFilter] = useState<'with_stock' | 'expiring' | 'expired' | 'all'>(
    'with_stock',
  );
  const [focusProduct, setFocusProduct] = useState<{ id: string; name: string } | null>(null);
  const [opening, setOpening] = useState(0); // >0 = open; value remounts the sheet
  const [adjusting, setAdjusting] = useState<BatchStockRow | null>(null);
  const [historyFor, setHistoryFor] = useState<BatchStockRow | null>(null);

  const products = useIpcQuery(
    'listProductStock',
    { query, filter: productFilter, limit: 500 },
    { debounceMs: query ? 150 : 0 },
  );
  const batches = useIpcQuery(
    'listBatchStock',
    { query, filter: batchFilter, productId: focusProduct?.id ?? null, limit: 500 },
    { debounceMs: query ? 150 : 0 },
  );
  const movements = useIpcQuery('listMovements', {
    productId: focusProduct?.id ?? null,
    limit: 300,
  });
  const reloadAll = () => {
    products.reload();
    batches.reload();
    movements.reload();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Inventory"
        description="Stock by product and batch. Expired batches are never sellable; every change is recorded with a user and reason."
        actions={
          <AdminOnly note="Viewing only — administrator records stock">
            <Button
              variant="primary"
              icon={<PackagePlus aria-hidden className="size-4" />}
              onClick={() => setOpening((n) => Math.abs(n) + 1)}
            >
              Record opening stock
            </Button>
          </AdminOnly>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'products', label: 'By product' },
              { value: 'batches', label: 'By batch' },
              { value: 'movements', label: 'Stock history' },
            ]}
          />
          {view !== 'movements' && (
            <SearchBox
              label="Search stock"
              value={query}
              onChange={setQuery}
              placeholder={
                view === 'batches' ? 'Search medicine or batch number' : 'Search medicine'
              }
            />
          )}
          {view === 'products' && (
            <Segmented
              label="Stock filter"
              value={productFilter}
              onChange={setProductFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'in_stock', label: 'In stock' },
                { value: 'low_stock', label: 'Low' },
                { value: 'out_of_stock', label: 'Out' },
              ]}
            />
          )}
          {view === 'batches' && (
            <Segmented
              label="Batch filter"
              value={batchFilter}
              onChange={setBatchFilter}
              options={[
                { value: 'with_stock', label: 'In stock' },
                { value: 'expiring', label: 'Expiring ≤ 90 d' },
                { value: 'expired', label: 'Expired' },
                { value: 'all', label: 'All' },
              ]}
            />
          )}
          {focusProduct && view !== 'products' && (
            <button
              type="button"
              onClick={() => setFocusProduct(null)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent-50 px-2.5 text-[13px] font-medium text-accent-700 hover:bg-accent-100"
              aria-label={`Showing ${focusProduct.name} only. Show all products`}
            >
              {focusProduct.name}
              <X aria-hidden className="size-3.5" />
            </button>
          )}
        </div>

        {view === 'products' && (
          <ListTable
            caption="Stock by product"
            total={products.data?.total}
            rows={products.data?.items ?? []}
            rowKey={(r) => r.productId}
            rowLabel={(r) => `${r.productName}: show batches`}
            loading={products.status === 'loading' && !products.data}
            onOpen={(r) => {
              setFocusProduct({ id: r.productId, name: r.productName });
              setQuery('');
              setBatchFilter('all');
              setView('batches');
            }}
            rowClassName={(r) => (r.isActive ? undefined : 'opacity-70')}
            columns={[
              {
                key: 'name',
                header: 'Medicine',
                render: (r) => (
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{r.productName}</p>
                    <p className="truncate text-xs text-ink-subtle">
                      {r.rack && <strong>Rack {r.rack} · </strong>}
                      {r.genericName ?? '—'}
                    </p>
                  </div>
                ),
              },
              {
                key: 'sellable',
                header: 'Sellable stock',
                width: '13rem',
                align: 'right',
                render: (r) => (
                  <span
                    className="text-[13px]"
                    title={formatBase(r.eligibleBase, r.baseUnitPlural)}
                  >
                    {formatStock(r.eligibleBase, r.units, r.baseUnitPlural)}
                    {r.expiredBase > 0 && (
                      <span className="block text-xs text-danger-700">
                        +{formatBase(r.expiredBase, r.baseUnitPlural)} expired
                      </span>
                    )}
                  </span>
                ),
              },
              {
                key: 'batches',
                header: 'Batches',
                width: '6rem',
                align: 'right',
                hideBelow: 'md',
                render: (r) => r.batchCount,
              },
              {
                key: 'expiry',
                header: 'Next expiry',
                width: '8rem',
                hideBelow: 'md',
                render: (r) =>
                  r.nearestEligibleExpiry ? formatExpiry(r.nearestEligibleExpiry) : '—',
              },
              {
                key: 'alert',
                header: 'Alert at',
                width: '8rem',
                align: 'right',
                hideBelow: 'lg',
                render: (r) =>
                  r.lowStockThresholdBase === null ? (
                    <span className="text-ink-subtle">—</span>
                  ) : (
                    <span className="text-[13px]">
                      {formatBase(r.lowStockThresholdBase, r.baseUnitPlural)}
                    </span>
                  ),
              },
              {
                key: 'status',
                header: 'Status',
                width: '8rem',
                render: (r) => (
                  <Chip tone={productStatus[r.status].tone}>{productStatus[r.status].label}</Chip>
                ),
              },
            ]}
            empty={
              <EmptyState
                icon={<Boxes aria-hidden />}
                title={query ? 'No medicines match' : 'No stock recorded yet'}
              >
                {query
                  ? 'Try a different search.'
                  : isAdmin
                    ? 'Record opening stock or post a purchase to add stock.'
                    : 'Stock appears after an administrator records it.'}
              </EmptyState>
            }
          />
        )}

        {view === 'batches' && (
          <ListTable
            caption="Stock by batch"
            total={batches.data?.total}
            rows={batches.data?.items ?? []}
            rowKey={(r) => r.batchId}
            rowLabel={(r) => `${r.productName} batch ${r.batchNo}: show history`}
            loading={batches.status === 'loading' && !batches.data}
            onOpen={(r) => setHistoryFor(r)}
            columns={[
              {
                key: 'name',
                header: 'Medicine',
                render: (r) => <p className="truncate font-semibold">{r.productName}</p>,
              },
              {
                key: 'batch',
                header: 'Batch',
                width: '7.5rem',
                render: (r) => <span className="tabular">{r.batchNo}</span>,
              },
              {
                key: 'expiry',
                header: 'Expiry',
                width: '7rem',
                render: (r) => (
                  <span
                    className={cx(
                      'tabular',
                      r.status === 'expired' && 'font-semibold text-danger-700',
                    )}
                  >
                    {formatExpiry(r.expiryDate)}
                  </span>
                ),
              },
              {
                key: 'qty',
                header: 'On hand',
                width: '9.5rem',
                align: 'right',
                render: (r) => (
                  <span
                    className="text-[13px]"
                    title={formatBase(r.quantityBase, r.baseUnitPlural)}
                  >
                    {formatStock(r.quantityBase, r.units, r.baseUnitPlural)}
                  </span>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                width: '9rem',
                render: (r) => (
                  <Chip tone={batchStatus[r.status].tone}>
                    {batchStatus[r.status].label(r.daysToExpiry)}
                  </Chip>
                ),
              },
              {
                // Row click/Enter also opens history; this labelled button is extra on wide screens.
                key: 'history',
                header: 'History',
                align: 'right',
                width: '7rem',
                hideBelow: 'xl',
                render: (r) => (
                  <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<History aria-hidden className="size-4" />}
                      onClick={() => setHistoryFor(r)}
                      aria-label={`History of batch ${r.batchNo}`}
                    >
                      History
                    </Button>
                  </span>
                ),
              },
              ...(isAdmin
                ? [
                    {
                      key: 'adjust',
                      header: 'Adjust',
                      align: 'right' as const,
                      width: '6.5rem',
                      render: (r: BatchStockRow) => (
                        <span
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={<SlidersHorizontal aria-hidden className="size-4" />}
                            onClick={() => setAdjusting(r)}
                            aria-label={`Adjust batch ${r.batchNo}`}
                          >
                            Adjust
                          </Button>
                        </span>
                      ),
                    },
                  ]
                : []),
            ]}
            empty={
              <EmptyState icon={<Boxes aria-hidden />} title="No batches match">
                {batchFilter === 'expiring'
                  ? 'No stock expires in the next 90 days.'
                  : batchFilter === 'expired'
                    ? 'No expired stock on hand.'
                    : 'Try another filter or search.'}
              </EmptyState>
            }
          />
        )}

        {view === 'movements' && (
          <MovementTable
            rows={movements.data?.items ?? []}
            total={movements.data?.total}
            loading={movements.status === 'loading' && !movements.data}
            showProduct
          />
        )}
      </div>

      <OpeningStockSheet
        key={Math.abs(opening)}
        open={opening > 0}
        onClose={() => setOpening((n) => -Math.abs(n))}
        onSaved={reloadAll}
      />
      <AdjustmentDialog
        key={adjusting?.batchId ?? 'none'}
        batch={adjusting}
        onClose={() => setAdjusting(null)}
        onSaved={reloadAll}
      />
      <BatchHistorySheet
        batch={historyFor}
        onClose={() => setHistoryFor(null)}
        onAdjust={
          isAdmin
            ? (b) => {
                setHistoryFor(null);
                setAdjusting(b);
              }
            : undefined
        }
      />
    </div>
  );
}

function MovementTable({
  rows,
  loading,
  showProduct,
  total,
}: {
  rows: MovementRow[];
  loading: boolean;
  showProduct: boolean;
  total?: number | undefined;
}) {
  return (
    <ListTable
      caption="Stock movements"
      total={total}
      rows={rows}
      rowKey={(m) => String(m.id)}
      loading={loading}
      columns={[
        {
          key: 'when',
          header: 'When',
          width: '11rem',
          render: (m) => (
            <span className="text-[13px] tabular">{formatDateTime(m.occurredAt)}</span>
          ),
        },
        ...(showProduct
          ? [
              {
                key: 'product',
                header: 'Medicine / batch',
                render: (m: MovementRow) => (
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{m.productName}</p>
                    <p className="truncate text-xs text-ink-subtle tabular">
                      {m.batchNo} · exp {formatExpiry(m.expiryDate)}
                    </p>
                  </div>
                ),
              },
            ]
          : []),
        {
          key: 'kind',
          header: 'Type',
          width: showProduct ? '22%' : '40%',
          render: (m) => (
            <div className="min-w-0">
              <p className="text-[13px] font-medium">{kindLabel[m.kind]}</p>
              <p className="truncate text-xs text-ink-subtle" title={m.reason ?? undefined}>
                {m.reason ?? '—'}
              </p>
            </div>
          ),
        },
        {
          key: 'qty',
          header: 'Change',
          width: '9.5rem',
          align: 'right',
          render: (m) => (
            <span
              className={cx(
                'text-[13px] font-semibold',
                m.quantityBase < 0 ? 'text-danger-700' : 'text-ok-700',
              )}
            >
              {m.quantityBase > 0 ? '+' : '−'}
              {m.unitQuantity} {m.unitLabel}
              <span className="block text-xs font-normal text-ink-subtle">
                {m.quantityBase > 0 ? '+' : '−'}
                {Math.abs(m.quantityBase).toLocaleString('en-US')} {m.baseUnitPlural}
              </span>
            </span>
          ),
        },
        {
          key: 'balance',
          header: 'Batch after',
          width: '8.5rem',
          align: 'right',
          render: (m) => (
            <span className="text-[13px]">{formatBase(m.balanceAfterBase, m.baseUnitPlural)}</span>
          ),
        },
        {
          key: 'user',
          header: 'By',
          width: '8rem',
          hideBelow: 'md',
          render: (m) => <span className="truncate text-[13px] text-ink-muted">{m.userName}</span>,
        },
      ]}
      empty={
        <EmptyState icon={<History aria-hidden />} title="No stock movements yet">
          Opening stock, purchases and adjustments appear here, newest first. They cannot be edited
          or deleted.
        </EmptyState>
      }
    />
  );
}

function BatchHistorySheet({
  batch,
  onClose,
  onAdjust,
}: {
  batch: BatchStockRow | null;
  onClose: () => void;
  onAdjust: ((b: BatchStockRow) => void) | undefined;
}) {
  const history = useIpcQuery('listMovements', {
    batchId: batch?.batchId ?? null,
    productId: null,
    limit: 300,
  });
  return (
    <Dialog
      open={batch !== null}
      onClose={onClose}
      variant="sheet"
      width="max-w-[56rem]"
      title={batch ? `${batch.productName} · batch ${batch.batchNo}` : 'Batch'}
      description={
        batch
          ? `Expiry ${formatExpiry(batch.expiryDate)} · on hand ${formatStock(batch.quantityBase, batch.units, batch.baseUnitPlural)}`
          : undefined
      }
      footer={
        <>
          {batch && onAdjust && (
            <Button
              variant="secondary"
              icon={<SlidersHorizontal aria-hidden className="size-4" />}
              onClick={() => onAdjust(batch)}
            >
              Adjust this batch
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {batch && (
        <div className="flex h-[min(70vh,40rem)] flex-col">
          <MovementTable
            rows={history.data?.items ?? []}
            total={history.data?.total}
            loading={history.status === 'loading'}
            showProduct={false}
          />
        </div>
      )}
    </Dialog>
  );
}
