import { RackEditor } from './Rack';
import { Pill, Plus } from 'lucide-react';
import { useState } from 'react';
import type { ProductDetail, ProductListItem } from '@pharmapro/contracts';
import { formatPaisa, paisa } from '@pharmapro/domain';
import { AdminOnly } from '../../components/AdminOnly';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { EmptyState } from '../../components/EmptyState';
import { ListTable, SearchBox, Segmented } from '../../components/ListTable';
import type { ListColumn } from '../../components/ListTable';
import { PageHeader } from '../../components/PageHeader';
import { useToast } from '../../components/Toast';
import { useAuth } from '../../lib/auth';
import { call } from '../../lib/bridge';
import { formatStock, productTitle } from '../../lib/format';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { ProductEditor } from './ProductEditor';

type Status = 'active' | 'missing_barcode' | 'inactive' | 'all';

export function ProductsPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const list = useIpcQuery(
    'listProducts',
    { query, status, limit: 500 },
    { debounceMs: query ? 150 : 0 },
  );
  const [editor, setEditor] = useState<{
    open: boolean;
    product: ProductDetail | null;
    key: number;
  }>({ open: false, product: null, key: 0 });

  const open = async (row: ProductListItem) => {
    const r = await call('getProduct', { id: row.id });
    if (r.ok) setEditor((e) => ({ open: true, product: r.data, key: e.key + 1 }));
    else toast('warn', r.error.message);
  };

  const [rackItem, setRackItem] = useState<ProductListItem | null>(null);
  const columns: ListColumn<ProductListItem>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (p) => (
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink">
            {productTitle(p)} <span className="font-normal text-ink-subtle">{p.dosageForm}</span>
          </p>
          <p className="truncate text-xs text-ink-subtle">
            {[p.genericName, p.manufacturer].filter(Boolean).join(' · ') || '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'prices',
      header: 'Units & prices',
      width: '32%',
      render: (p) => (
        <p
          className="truncate text-[13px] text-ink-muted tabular"
          title={p.units
            .map(
              (u) =>
                `${u.label} ${u.pricePaisa === null ? 'not sold' : formatPaisa(paisa(u.pricePaisa))}`,
            )
            .join(' · ')}
        >
          {p.units.map((u, i) => (
            <span key={u.label}>
              {i > 0 && <span className="text-ink-disabled"> · </span>}
              <span
                className={u.label === p.defaultUnitLabel ? 'font-semibold text-ink' : undefined}
              >
                {u.label}
              </span>{' '}
              {u.isSellable && u.pricePaisa !== null ? (
                formatPaisa(paisa(u.pricePaisa))
              ) : (
                <span className="text-ink-subtle">not sold</span>
              )}
            </span>
          ))}
        </p>
      ),
    },
    {
      key: 'barcodes',
      header: 'Barcodes',
      width: '7.5rem',
      hideBelow: 'lg',
      render: (p) =>
        p.barcodeCount ? (
          <span className="text-[13px] text-ink-muted">{p.barcodeCount}</span>
        ) : (
          <Chip tone="warn">None</Chip>
        ),
    },
    {
      key: 'rack',
      header: 'Rack',
      width: '7rem',
      render: (p) =>
        isAdmin ? (
          <button
            type="button"
            className="max-w-full truncate rounded-md border border-line px-2 py-1 text-xs"
            title={p.rack}
            onKeyDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setRackItem(p);
            }}
          >
            {p.rack || '+ Set rack'}
          </button>
        ) : (
          <span className="block truncate" title={p.rack}>
            {p.rack || '—'}
          </span>
        ),
    },
    {
      key: 'stock',
      header: 'Sellable stock',
      width: '11rem',
      align: 'right',
      render: (p) =>
        p.onHandBase === 0 ? (
          <span className="text-ink-subtle">—</span>
        ) : (
          <span
            className="text-[13px]"
            title={`${p.eligibleBase} ${p.baseUnitPlural} sellable of ${p.onHandBase} on hand`}
          >
            {formatStock(
              p.eligibleBase,
              p.units.filter((u) => u.isSellable),
              p.baseUnitPlural,
            )}
            {p.eligibleBase < p.onHandBase && (
              <span className="block text-xs text-danger-700">
                +{p.onHandBase - p.eligibleBase} expired
              </span>
            )}
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '6.5rem',
      render: (p) => (p.isActive ? <Chip tone="ok">Active</Chip> : <Chip>Disabled</Chip>),
    },
  ];

  const total = list.data?.total ?? 0;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Products"
        description="Medicines and other products, pack sizes, prices and barcodes."
        actions={
          <AdminOnly note="Viewing only — administrator edits products">
            <Button
              variant="primary"
              icon={<Plus aria-hidden className="size-4" />}
              onClick={() => setEditor((e) => ({ open: true, product: null, key: e.key + 1 }))}
            >
              Add product
            </Button>
          </AdminOnly>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox
            label="Search products"
            value={query}
            onChange={setQuery}
            placeholder="Name, generic, SKU, barcode or rack"
          />
          <Segmented
            label="Product status"
            value={status}
            onChange={setStatus}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'missing_barcode', label: 'No barcode' },
              { value: 'inactive', label: 'Disabled' },
              { value: 'all', label: 'All' },
            ]}
          />
          <span className="ml-auto text-xs text-ink-subtle tabular" aria-live="polite">
            {list.status === 'error'
              ? list.error.message
              : `${total.toLocaleString('en-US')} ${total === 1 ? 'product' : 'products'}`}
          </span>
        </div>
        <ListTable
          caption="Products"
          total={list.data?.total}
          columns={columns}
          rows={list.data?.items ?? []}
          rowKey={(p) => p.id}
          rowLabel={(p) => `${productTitle(p)} ${p.dosageForm}`}
          rowClassName={(p) => (p.isActive ? undefined : 'opacity-70')}
          onOpen={(p) => void open(p)}
          loading={list.status === 'loading' && !list.data}
          empty={
            <EmptyState
              icon={<Pill aria-hidden />}
              title={query || status !== 'active' ? 'No products match' : 'No products yet'}
              action={
                isAdmin && !query && status === 'active' ? (
                  <Button
                    variant="primary"
                    icon={<Plus aria-hidden className="size-4" />}
                    onClick={() =>
                      setEditor((e) => ({ open: true, product: null, key: e.key + 1 }))
                    }
                  >
                    Add the first product
                  </Button>
                ) : undefined
              }
            >
              {query || status !== 'active'
                ? 'Try a different search or filter.'
                : 'Add each product once with its pack sizes, prices and barcodes.'}
            </EmptyState>
          }
        />
      </div>
      {rackItem && (
        <RackEditor
          item={rackItem}
          close={() => setRackItem(null)}
          saved={() => {
            list.reload();
            setRackItem(null);
          }}
        />
      )}
      <ProductEditor
        onView={(item) => setEditor((e) => ({ open: true, key: e.key + 1, product: item }))}
        key={editor.key}
        open={editor.open}
        product={editor.product}
        readOnly={!isAdmin}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
        onSaved={(saved, addAnother) => {
          toast('ok', `Saved ${productTitle(saved)}`);
          list.reload();
          if (!addAnother) setEditor((e) => ({ ...e, open: false }));
        }}
      />
    </div>
  );
}
