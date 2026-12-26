import type { ReactNode } from 'react';
import { cn } from '../../utils/format';

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  backLink?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  meta,
  actions,
  backLink,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn('flex flex-col gap-3 border-b border-line pb-5', className)}
    >
      {backLink && <div>{backLink}</div>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink leading-tight text-balance">
              {title}
            </h1>
            {meta && (
              <span className="text-[12.5px] font-mono text-ink-muted tabular-nums">
                {meta}
              </span>
            )}
          </div>
          {description && (
            <p className="text-[13.5px] leading-relaxed text-ink-secondary max-w-2xl">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
        )}
      </div>
    </header>
  );
}
