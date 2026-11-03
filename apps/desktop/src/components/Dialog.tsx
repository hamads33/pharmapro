import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

/**
 * Native modal <dialog>: browser-managed focus trap and Esc handling. Restores focus to the
 * element that was focused before opening (UX-04 focus return).
 *  - variant "center": short dialogs (confirmations, shortcuts)
 *  - variant "sheet":  full-height side panel for editors, so the list stays in context
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
  variant = 'center',
  initialFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  variant?: 'center' | 'sheet';
  /** CSS selector inside the dialog to focus on open. */
  initialFocus?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      if (initialFocus) dialog.querySelector<HTMLElement>(initialFocus)?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      returnFocus.current?.focus();
    }
  }, [open, initialFocus]);

  const sheet = variant === 'sheet';
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !sheet) onClose();
      }}
      className={cx(
        'border-0 bg-surface p-0 text-ink shadow-lg',
        sheet
          ? `my-0 mr-0 ml-auto h-dvh max-h-dvh w-[min(100%,calc(100vw-5.25rem))] ${width} rounded-l-[24px]`
          : `m-auto w-[calc(100%-2rem)] ${width} rounded-[16px]`,
      )}
    >
      {open && (
        <div className={cx('flex flex-col', sheet ? 'h-full' : 'max-h-[calc(100dvh-2rem)]')}>
          <div className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-normal [overflow-wrap:anywhere]">
                {title}
              </h2>
              {description && (
                <div className="mt-0.5 text-[13px] text-ink-subtle [overflow-wrap:anywhere]">
                  {description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1.5 flex size-9 items-center justify-center rounded-full bg-surface-sunken text-ink-subtle hover:text-ink"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
          {footer && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}
