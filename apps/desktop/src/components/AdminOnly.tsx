import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../lib/auth';

/** Renders children for administrators; otherwise a short explanation instead of a dead button. */
export function AdminOnly({
  children,
  note = 'Administrator only',
}: {
  children: ReactNode;
  note?: string;
}) {
  const { isAdmin } = useAuth();
  if (isAdmin) return <>{children}</>;
  return (
    <span
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-dashed border-line-strong px-2.5 text-xs text-ink-subtle"
      title="Sign in as an administrator to make changes"
    >
      <ShieldCheck aria-hidden className="size-3.5" />
      {note}
    </span>
  );
}
