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
    'bg-night text-on-night hover:bg-night-soft active:translate-y-px disabled:translate-y-0 disabled:bg-surface-sunken disabled:text-ink-disabled',
  secondary:
    'bg-surface text-ink border border-line-strong hover:bg-surface-muted active:bg-surface-sunken disabled:text-ink-disabled disabled:bg-surface-muted',
  ghost:
    'text-ink-muted hover:bg-surface-sunken hover:text-ink disabled:text-ink-disabled disabled:bg-transparent',
  danger:
    'text-danger-700 hover:bg-surface-sunken active:bg-surface-sunken disabled:text-ink-disabled disabled:bg-transparent',
};

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3.5 text-[13px] gap-1.5 rounded-[10px]',
  md: 'h-10 px-4 text-sm gap-2 rounded-[10px]',
  lg: 'h-12 px-5 text-base gap-2 rounded-[10px]',
  xl: 'h-14 px-6 text-base gap-2.5 rounded-[10px]',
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
        'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background-color,box-shadow,transform,color] duration-150 ease-out [&>svg]:size-4 [&>svg]:stroke-[1.75] select-none disabled:cursor-not-allowed',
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
