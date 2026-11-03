import { CircleCheck, OctagonAlert, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export type ToastTone = 'ok' | 'warn' | 'error';
type Toast = { id: number; tone: ToastTone; message: string };
const ToastContext = createContext<(tone: ToastTone, message: string) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

/** Success 2 s, warning 4 s; errors stay until dismissed. */
const DURATION: Record<ToastTone, number | null> = { ok: 2000, warn: 4000, error: null };
const MAX = 3;

/**
 * The app's only toast layer: bottom-right above the footer, never over the scan input
 * (UX-10). At most 3, 8px apart; a repeated message replaces its earlier copy (no stacks of
 * identical toasts, e.g. on rapid repeated scans).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((tone: ToastTone, message: string) => {
    setToasts((all) => [
      ...all.filter((t) => t.message !== message).slice(-(MAX - 1)),
      { id: Date.now() + Math.random(), tone, message },
    ]);
  }, []);
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.filter((t) => t.id !== id));
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        data-testid="toasts"
        className="pointer-events-none fixed right-4 bottom-10 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const ms = DURATION[toast.tone];
    if (ms === null) return;
    const t = window.setTimeout(() => onDismiss(toast.id), ms);
    return () => window.clearTimeout(t);
  }, [toast.id, toast.tone, onDismiss]);
  const Icon =
    toast.tone === 'ok' ? CircleCheck : toast.tone === 'error' ? OctagonAlert : TriangleAlert;
  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-tone={toast.tone}
      className="pointer-events-auto flex min-w-0 animate-toast-in items-start gap-2.5 rounded-[10px] border border-line bg-surface px-3.5 py-2.5 text-[13px] shadow-lg"
    >
      <Icon
        aria-hidden
        className={cx(
          'mt-px size-4 shrink-0',
          toast.tone === 'error'
            ? 'text-[#DC2626]'
            : toast.tone === 'ok'
              ? 'text-ink-subtle'
              : 'text-ink',
        )}
      />
      <span
        className={cx(
          'line-clamp-3 min-w-0 flex-1 break-words',
          toast.tone === 'error'
            ? 'text-[#DC2626]'
            : toast.tone === 'ok'
              ? 'text-ink-muted'
              : 'text-ink',
        )}
        title={toast.message}
      >
        {toast.message}
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => onDismiss(toast.id)}
        className="-mr-1 shrink-0 rounded p-0.5 text-ink-subtle hover:text-ink"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}
