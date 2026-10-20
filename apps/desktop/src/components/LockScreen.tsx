import { ArrowLeft, Lock } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from './Button';
import { FormField } from './FormField';
import { Notice } from './Notice';
import { PreviewBadge } from './PreviewBadge';

/** Visual shell for offline sign-in / lock (AUTH-01..03 are built in M1/M2). */
export function LockScreen({ onClose }: { onClose: () => void }) {
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas p-6"
    >
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 shadow-md">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              aria-hidden
              className="flex size-9 items-center justify-center rounded-lg bg-accent-600 text-white"
            >
              <Lock className="size-4" />
            </div>
            <div>
              <h1 id="lock-title" className="text-base font-semibold text-ink">
                Sign in to start a shift
              </h1>
              <p className="text-xs text-ink-subtle">PharmaPro POS · works offline</p>
            </div>
          </div>
          <PreviewBadge />
        </div>
        <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
          <FormField label="User" placeholder="No users set up yet" disabled />
          <FormField label="PIN or password" type="password" placeholder="••••" disabled />
          <Button variant="primary" size="lg" className="w-full" disabled>
            Sign in
          </Button>
        </form>
        <Notice tone="info" className="mt-4">
          Offline sign-in, cashier/admin roles and the activity log are built in M1–M2. This screen
          shows the intended layout only.
        </Notice>
        <Button
          ref={backRef}
          variant="ghost"
          className="mt-3 w-full"
          icon={<ArrowLeft aria-hidden className="size-4" />}
          onClick={onClose}
        >
          Back to checkout preview
        </Button>
      </div>
    </div>
  );
}
