import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../utils/format';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-ink font-medium hover:bg-accent-hover border border-transparent shadow-xs',
  secondary:
    'bg-surface text-ink font-medium border border-line hover:bg-surface-hover hover:border-line-strong',
  ghost:
    'bg-transparent text-ink-secondary font-medium border border-transparent hover:text-ink hover:bg-surface-hover',
  danger:
    'bg-transparent text-status-err font-medium border border-status-err/30 hover:bg-status-err-bg',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] rounded-md gap-1.5',
  md: 'h-9 px-3.5 text-[13.5px] rounded-md gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-45 disabled:pointer-events-none cursor-pointer focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
}
