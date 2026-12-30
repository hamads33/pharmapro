import { useState } from 'react';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { TextField } from '../../components/form';
import { useIpcQuery } from '../../lib/useIpcQuery';
import { call } from '../../lib/bridge';
import { productTitle } from '../../lib/format';
import type { ProductListItem } from '@pharmapro/contracts';

export function RackField({
  value,
  onChange,
  showUsed,
}: {
  showUsed?: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  const racks = useIpcQuery('listRacks', {});
  return (
    <div>
      <TextField
        label="Rack or shelf (optional)"
        value={value}
        onChange={onChange}
        list="rack-options"
        placeholder="e.g. A-03"
        maxLength={40}
      />
      <datalist id="rack-options">
        {racks.data?.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {showUsed && !!racks.data?.length && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span>Previously used</span>
          {racks.data.slice(0, 6).map((r) => (
            <Button key={r} size="sm" variant="secondary" onClick={() => onChange(r)}>
              {r}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RackEditor({
  item,
  close,
  saved,
}: {
  item: ProductListItem;
  close: () => void;
  saved: () => void;
}) {
  const [value, set] = useState(item.rack ?? '');
  const [busy, pending] = useState(false);
  const [error, fail] = useState('');
  async function save() {
    if (busy) return;
    pending(true);
    const r = await call('setProductRack', { id: item.id, rack: value });
    pending(false);
    if (r.ok) saved();
    else fail(r.error.message);
  }
  return (
    <Dialog
      open
      title="Set rack or shelf"
      description={productTitle(item)}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            Save location
          </Button>
        </>
      }
    >
      <div className="p-5">
        <RackField showUsed value={value} onChange={set} />
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
