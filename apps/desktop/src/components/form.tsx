import { useId, useState } from 'react';
import type {
  InputHTMLAttributes,
  ReactNode,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { formatPaisa, parseRupees } from '@pharmapro/domain';
import { cx } from '../lib/cx';

/**
 * Form controls with label, hint and inline error. Errors are announced (role="alert") and
 * linked with aria-describedby; colour is never the only signal (UX-12).
 */
export const inputClass = (invalid?: boolean, extra?: string) =>
  cx(
    'h-10 min-w-0 rounded-[10px] border bg-surface-muted px-3.5 text-sm text-ink placeholder:text-ink-disabled transition-colors focus:bg-surface',
    // Full width unless the caller sets a width (two width utilities would conflict).
    !/(^|\s)w-/.test(extra ?? '') && 'w-full',
    'focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-ink-disabled',
    invalid
      ? 'border-danger-600 focus:ring-danger-50'
      : 'border-line focus:border-accent-500 focus:ring-4 focus:ring-accent-100',
    extra,
  );

export function Field({
  label,
  hint,
  error,
  required,
  className,
  children,
  labelAside,
  id: idProp,
}: {
  id?: string | undefined;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  className?: string;
  labelAside?: ReactNode;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const generated = useId();
  const id = idProp ?? generated;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-muted">
          <label htmlFor={id}>{label}</label>
          {required && (
            <span aria-hidden className="ml-0.5 text-danger-600">
              *
            </span>
          )}
        </span>
        {labelAside}
      </div>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-xs font-medium text-danger-700 [overflow-wrap:anywhere]"
        >
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-xs text-ink-subtle">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement>;
  fieldClassName?: string;
  labelAside?: ReactNode;
};

export function TextField({
  id: idProp,
  label,
  value,
  onChange,
  hint,
  error,
  required,
  inputRef,
  fieldClassName,
  className,
  labelAside,
  ...rest
}: TextProps) {
  return (
    <Field
      id={idProp}
      label={label}
      hint={hint}
      error={error}
      required={required}
      className={fieldClassName}
      labelAside={labelAside}
    >
      {({ id, describedBy, invalid }) => (
        <input
          ref={inputRef}
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          autoComplete="off"
          spellCheck={false}
          className={inputClass(invalid, className)}
          {...rest}
        />
      )}
    </Field>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  hint,
  error,
  required,
  fieldClassName,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  error?: string | undefined;
  fieldClassName?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error} required={required} className={fieldClassName}>
      {({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          rows={2}
          className={cx(inputClass(invalid), 'h-auto py-2')}
          {...rest}
        />
      )}
    </Field>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  hint,
  error,
  required,
  fieldClassName,
  placeholder,
  ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  hint?: ReactNode;
  error?: string | undefined;
  fieldClassName?: string;
  placeholder?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error} required={required} className={fieldClassName}>
      {({ id, describedBy, invalid }) => (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          className={cx(inputClass(invalid), 'pr-8')}
          {...rest}
        >
          {placeholder !== undefined && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Rupee entry stored as integer paisa. Shows a parse error instead of guessing (UX-13). */
export function useMoneyInput(initial: number | null) {
  const [text, setText] = useState(
    initial === null ? '' : formatPaisa(initial as never, { symbol: null }).replace(/,/g, ''),
  );
  const parsed = text.trim() === '' ? null : parseRupees(text);
  const invalid = text.trim() !== '' && (parsed === null || parsed < 0);
  return { text, setText, paisa: invalid ? null : parsed, invalid };
}

export function MoneyInput({
  value,
  onChange,
  invalid,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  return (
    <div className={cx('relative', className)}>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-xs font-semibold text-ink-subtle"
      >
        Rs
      </span>
      <input
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        className={inputClass(invalid, 'pl-8 text-right tabular')}
        {...rest}
      />
    </div>
  );
}

/** Whole-number entry (quantities, pack sizes). Non-digits are ignored as typed. */
export function IntegerInput({
  value,
  onChange,
  invalid,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
}) {
  return (
    <input
      inputMode="numeric"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, '').slice(0, 9))}
      aria-invalid={invalid || undefined}
      autoComplete="off"
      className={inputClass(invalid, cx('text-right tabular', className))}
      {...rest}
    />
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  hint,
  disabled,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 rounded border-line-strong accent-accent-600"
      />
      <label htmlFor={id} className="text-sm text-ink">
        {label}
        {hint && <span className="block text-xs text-ink-subtle">{hint}</span>}
      </label>
    </div>
  );
}

/** Field errors from an IPC response, addressable by path ("lines.0.expiryDate"). */
export function useFieldErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return {
    errors,
    set: setErrors,
    get: (path: string) => errors[path],
    clear: (path?: string) =>
      setErrors((e) => {
        if (!path) return {};
        if (!(path in e)) return e;
        const next = { ...e };
        delete next[path];
        return next;
      }),
  };
}
