import { CircleCheck, TriangleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

type Toast = { id: number; tone: 'ok' | 'warn'; message: string };
const ToastContext = createContext<(tone: Toast['tone'], message: string) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

/** Non-blocking confirmation messages, bottom-right, never covering the scan input (UX-10). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast['tone'], message: string) => {
    setToasts((t) => [...t.slice(-2), { id: Date.now() + Math.random(), tone, message }]);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-10 z-[60] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2"
      >
        {toasts.map((t) => (
          <ToastItem
            key={t.id}
            toast={t}
            onDone={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
          />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDone }: { toast: Toast; onDone: () => void }) {
  useEffect(() => {
    const id = window.setTimeout(onDone, toast.tone === 'ok' ? 2000 : 5000);
    return () => window.clearTimeout(id);
  }, [onDone, toast.tone]);
  return (
    <div
      role="status"
      className={cx(
        'pointer-events-auto flex animate-toast-in items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm shadow-lg',
        toast.tone === 'ok'
          ? 'border-ok-600/30 bg-surface text-ink'
          : 'border-transparent bg-surface-sunken text-warn-700',
      )}
    >
      {toast.tone === 'ok' ? (
        <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-600" />
      ) : (
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">{toast.message}</span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDone}
        className="rounded p-0.5 text-ink-subtle hover:text-ink"
      >
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  );
}
