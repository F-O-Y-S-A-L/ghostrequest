import { useId } from 'react';
import type {
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from '../../utils/format';

interface BaseFieldProps {
  label?: string;
  hint?: string;
  error?: string;
}

const fieldControlClasses =
  'w-full rounded-md border border-line bg-canvas px-3 text-[13.5px] text-ink placeholder:text-ink-muted transition-colors duration-150 hover:border-line-strong focus:border-accent focus:bg-surface focus:outline-none disabled:opacity-50';

interface InputProps extends InputHTMLAttributes<HTMLInputElement>, BaseFieldProps {}

export function Input({ label, hint, error, className, id, ...props }: InputProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={fieldId} className="block text-[13px] font-medium text-ink">
          {label}
        </label>
      )}
      <input
        id={fieldId}
        className={cn(
          fieldControlClasses,
          'h-9',
          error && 'border-status-err focus:border-status-err',
          className,
        )}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined}
        {...props}
      />
      {error ? (
        <p id={`${fieldId}-err`} className="text-[12.5px] text-status-err">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-[12.5px] text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement>, BaseFieldProps {}

export function Select({ label, hint, error, className, id, children, ...props }: SelectProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={fieldId} className="block text-[13px] font-medium text-ink">
          {label}
        </label>
      )}
      <select
        id={fieldId}
        className={cn(
          fieldControlClasses,
          'h-9 pr-8 cursor-pointer',
          error && 'border-status-err focus:border-status-err',
          className,
        )}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined}
        {...props}
      >
        {children}
      </select>
      {error ? (
        <p id={`${fieldId}-err`} className="text-[12.5px] text-status-err">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-[12.5px] text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, BaseFieldProps {}

export function Textarea({ label, hint, error, className, id, ...props }: TextareaProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={fieldId} className="block text-[13px] font-medium text-ink">
          {label}
        </label>
      )}
      <textarea
        id={fieldId}
        className={cn(
          fieldControlClasses,
          'py-2 min-h-[88px] resize-y leading-relaxed',
          error && 'border-status-err focus:border-status-err',
          className,
        )}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined}
        {...props}
      />
      {error ? (
        <p id={`${fieldId}-err`} className="text-[12.5px] text-status-err">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-[12.5px] text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
