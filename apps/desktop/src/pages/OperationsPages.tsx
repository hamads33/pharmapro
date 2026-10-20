import { Boxes, PackagePlus, Pill, Plus, ReceiptText, Truck, Undo2 } from 'lucide-react';
import { Button } from '../components/Button';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FormField } from '../components/FormField';
import { Notice } from '../components/Notice';
import { DisabledSearch, FilterTabs, ModulePage, Toolbar } from './ModulePage';

export function SalesPage() {
  return (
    <ModulePage
      title="Sales history"
      milestone="M2"
      description="Find a past bill by receipt number, date or medicine, view its saved snapshot, and reprint the receipt."
    >
      <Toolbar>
        <DisabledSearch placeholder="Receipt number or medicine" />
        <FilterTabs tabs={['Today', 'Yesterday', 'Last 7 days', 'Custom']} />
      </Toolbar>
      <DataTable
        caption="Sales"
        columns={[
          { key: 'no', header: 'Receipt', width: '9rem' },
          { key: 'time', header: 'Date & time', width: '11rem' },
          { key: 'items', header: 'Items' },
          { key: 'cashier', header: 'Cashier', width: '9rem' },
          { key: 'print', header: 'Receipt', width: '8rem' },
          { key: 'total', header: 'Total', align: 'right', width: '8rem' },
        ]}
        rows={[]}
        empty={
          <EmptyState icon={<ReceiptText aria-hidden />} title="No sales recorded">
            This workstation has not saved any sales. Completed bills appear here once checkout is
            built (M2); the checkout preview never creates entries.
          </EmptyState>
        }
      />
    </ModulePage>
  );
}

export function ProductsPage() {
  return (
    <ModulePage
      title="Products"
      milestone="M1"
      description="Medicine catalog: brand, generic, strength, form, barcodes, selling units (box / strip / tablet) and prices."
      actions={
        <Button
          variant="primary"
          icon={<Plus aria-hidden className="size-4" />}
          disabled
          title="Product setup is built in M1"
        >
          Add product
        </Button>
      }
    >
      <Toolbar>
        <DisabledSearch placeholder="Search name, generic, SKU or barcode" />
        <FilterTabs tabs={['Active', 'Disabled', 'Missing barcode']} />
      </Toolbar>
      <DataTable
        caption="Products"
        columns={[
          { key: 'name', header: 'Medicine' },
          { key: 'generic', header: 'Generic' },
          { key: 'units', header: 'Selling units', width: '12rem' },
          { key: 'barcode', header: 'Barcodes', width: '9rem' },
          { key: 'price', header: 'Price', align: 'right', width: '8rem' },
        ]}
        rows={[]}
        empty={
          <EmptyState icon={<Pill aria-hidden />} title="No products in the catalog">
            Products are created by an admin (M1). The source of the starting catalog is still to be
            decided (D-06).
          </EmptyState>
        }
      />
    </ModulePage>
  );
}

export function InventoryPage() {
  return (
    <ModulePage
      title="Inventory"
      milestone="M1"
      description="Stock by batch with expiry dates. Every change is a recorded movement; expired batches are blocked from sale."
      actions={
        <Button variant="secondary" disabled title="Adjustments need an admin and a reason (M1)">
          Adjust stock
        </Button>
      }
    >
      <Toolbar>
        <DisabledSearch placeholder="Search medicine or batch number" />
        <FilterTabs tabs={['All batches', 'Low stock', 'Expiring soon', 'Expired']} />
      </Toolbar>
      <DataTable
        caption="Stock batches"
        columns={[
          { key: 'name', header: 'Medicine' },
          { key: 'batch', header: 'Batch', width: '9rem' },
          { key: 'expiry', header: 'Expiry', width: '8rem' },
          { key: 'qty', header: 'On hand', align: 'right', width: '9rem' },
          { key: 'status', header: 'Status', width: '9rem' },
        ]}
        rows={[]}
        empty={
          <EmptyState icon={<Boxes aria-hidden />} title="No stock recorded">
            Opening stock and received purchases will appear here by batch. No quantities are shown
            until they are really entered.
          </EmptyState>
        }
      />
    </ModulePage>
  );
}

export function PurchasesPage() {
  return (
    <ModulePage
      title="Purchases"
      milestone="M1"
      description="Receive stock from a supplier invoice: each line records batch, expiry, quantity and cost."
    >
      <section
        aria-labelledby="purchase-entry"
        className="rounded-xl border border-line bg-surface"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="purchase-entry" className="text-[15px] font-semibold">
            New purchase
          </h2>
          <span className="text-xs text-ink-subtle">Form layout preview — inputs disabled</span>
        </div>
        <div className="grid gap-4 px-5 py-4 md:grid-cols-4">
          <FormField
            label="Supplier"
            placeholder="Select supplier"
            disabled
            className="md:col-span-2"
          />
          <FormField label="Supplier invoice no." placeholder="e.g. INV-0000" disabled />
          <FormField label="Invoice date" type="date" disabled />
        </div>
        <div className="px-5 pb-4">
          <DataTable
            caption="Purchase lines"
            columns={[
              { key: 'm', header: 'Medicine' },
              { key: 'unit', header: 'Purchase unit', width: '9rem' },
              { key: 'batch', header: 'Batch', width: '8rem' },
              { key: 'exp', header: 'Expiry', width: '7rem' },
              { key: 'qty', header: 'Qty', align: 'right', width: '5rem' },
              { key: 'cost', header: 'Unit cost', align: 'right', width: '7rem' },
            ]}
            rows={[]}
            empty={
              <EmptyState icon={<PackagePlus aria-hidden />} title="No lines added">
                Lines are added by scanning or searching products (M1).
              </EmptyState>
            }
          />
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <span className="mr-auto text-xs text-ink-subtle">
            Posting increases batch stock exactly once and is audited.
          </span>
          <Button variant="secondary" disabled>
            Save draft
          </Button>
          <Button variant="primary" disabled>
            Post purchase
          </Button>
        </div>
      </section>
    </ModulePage>
  );
}

export function SuppliersPage() {
  return (
    <ModulePage
      title="Suppliers"
      milestone="M1"
      description="Distributor contact and reference details used on purchases."
    >
      <Toolbar>
        <DisabledSearch placeholder="Search suppliers" />
        <Button
          variant="secondary"
          icon={<Plus aria-hidden className="size-4" />}
          disabled
          title="Built in M1"
        >
          Add supplier
        </Button>
      </Toolbar>
      <DataTable
        caption="Suppliers"
        columns={[
          { key: 'name', header: 'Supplier' },
          { key: 'contact', header: 'Contact person', width: '12rem' },
          { key: 'phone', header: 'Phone', width: '10rem' },
          { key: 'last', header: 'Last purchase', width: '10rem' },
        ]}
        rows={[]}
        empty={
          <EmptyState icon={<Truck aria-hidden />} title="No suppliers yet">
            Supplier ledger depth and opening balances are pending decision D-11.
          </EmptyState>
        }
      />
    </ModulePage>
  );
}

export function ReturnsPage() {
  return (
    <ModulePage
      title="Returns"
      milestone="M2"
      description="Refunds always start from the original sale. A return is a new record; the original bill is never edited."
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-[15px] font-semibold">1. Find the original sale</h2>
          <div className="mt-3 flex gap-2">
            <DisabledSearch placeholder="Scan or type receipt number" />
            <Button variant="secondary" disabled>
              Find sale
            </Button>
          </div>
          <EmptyState icon={<Undo2 aria-hidden />} title="No sale selected" className="py-8">
            Then choose lines and quantities to return. Stock goes back to the original batch.
          </EmptyState>
        </section>
        <aside className="space-y-3">
          <Notice tone="warning" title="Authorization required">
            Refunds will need an authorized user and a reason. Acceptance rules are pending decision
            D-10.
          </Notice>
          <Button variant="primary" size="lg" className="w-full" disabled>
            Issue refund
          </Button>
        </aside>
      </div>
    </ModulePage>
  );
}
