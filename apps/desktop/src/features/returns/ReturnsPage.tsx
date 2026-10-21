import { useState } from 'react';
import { Segmented } from '../../components/ListTable';
import { PageHeader } from '../../components/PageHeader';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { NewReturn } from './NewReturn';
import { ReturnedStock } from './ReturnedStock';
import { ReturnHistory } from './ReturnHistory';

type Tab = 'new' | 'history' | 'stock';

/** Returns and refunds (M2B-2). A return is a new record; the original sale is never edited. */
export function ReturnsPage() {
  const [tab, setTab] = useState<Tab>('new');
  const held = useIpcQuery('listQuarantine', { filter: 'open', limit: 500 });
  const heldCount = held.data?.items.length ?? 0;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Returns"
        description="Refunds always start from the original receipt and use its prices. Returned medicine is held apart and never goes back on sale by itself."
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 py-4">
        <Segmented
          label="Returns view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'new', label: 'New return' },
            { value: 'history', label: 'Saved returns' },
            {
              value: 'stock',
              label: heldCount > 0 ? `Returned stock · ${heldCount}` : 'Returned stock',
            },
          ]}
        />
        {tab === 'new' && <NewReturn onSaved={held.reload} />}
        {tab === 'history' && <ReturnHistory />}
        {tab === 'stock' && <ReturnedStock onChanged={held.reload} />}
      </div>
    </div>
  );
}
