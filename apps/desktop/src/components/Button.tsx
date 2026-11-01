import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/cx';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg' | 'xl';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  trailing?: ReactNode;
}

const variants: Record<Variant, string> = {
  primary:
    'bg-night text-white shadow-md hover:bg-night-soft active:bg-black disabled:bg-surface-sunken disabled:text-ink-disabled disabled:shadow-none',
  secondary:
    'bg-surface text-ink border border-line-strong hover:border-ink-disabled hover:bg-surface-muted active:bg-surface-sunken disabled:text-ink-disabled disabled:bg-surface-muted',
  ghost:
    'text-ink-muted hover:bg-surface-sunken hover:text-ink disabled:text-ink-disabled disabled:bg-transparent',
  danger:
    'text-danger-700 hover:bg-danger-50 active:bg-danger-50 disabled:text-ink-disabled disabled:bg-transparent',
};

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-full',
  md: 'h-10 px-4 text-sm gap-2 rounded-full',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-xl',
  xl: 'h-14 px-6 text-base gap-2.5 rounded-2xl',
};

/** Action hierarchy is communicated by variant; disabled buttons must sit next to a reason. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    icon,
    trailing,
    className,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors duration-100 select-none disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
      {trailing}
    </button>
  );
});
