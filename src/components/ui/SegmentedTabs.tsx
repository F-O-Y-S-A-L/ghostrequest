import { cn } from '../../utils/format';

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number | string;
}

interface SegmentedTabsProps<T extends string> {
  options: Array<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  variant?: 'segmented' | 'underline';
  mono?: boolean;
  className?: string;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  variant = 'segmented',
  mono = false,
  className,
}: SegmentedTabsProps<T>) {
  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn('inline-flex items-center gap-5', className)}
      >
        {options.map((opt) => {
          const active = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(opt.id)}
              className={cn(
                'relative inline-flex items-center gap-1.5 pb-2.5 font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer border-b-2 -mb-px',
                size === 'sm' ? 'text-[13px]' : 'text-[13.5px]',
                mono && 'font-mono',
                active
                  ? 'border-accent text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              <span>{opt.label}</span>
              {opt.count !== undefined && (
                <span
                  className={cn(
                    'font-mono text-[12px] tabular-nums',
                    active ? 'text-ink-secondary' : 'text-ink-muted',
                  )}
                >
                  {opt.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex flex-wrap items-center gap-0.5 rounded-md border border-line bg-surface-elevated p-0.5',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[4px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer',
              size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-7.5 px-3 text-[13px]',
              mono && 'font-mono',
              active
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={cn(
                  'font-mono text-[11.5px] tabular-nums',
                  active ? 'text-ink-secondary' : 'text-ink-muted',
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
