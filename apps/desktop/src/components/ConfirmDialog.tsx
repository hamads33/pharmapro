import type { ReactNode } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';

/** For irreversible stock/financial actions only (UX-15); harmless actions never confirm. */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busy,
  tone = 'primary',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      width="max-w-md"
      initialFocus="[data-confirm]"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Go back
          </Button>
          <Button
            data-confirm
            variant="primary"
            className={tone === 'danger' ? 'bg-danger-600 hover:bg-danger-700' : undefined}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Saving…' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-ink-muted">{children}</div>
    </Dialog>
  );
}
