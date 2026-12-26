import type { HttpMethod } from '../../types';
import { cn } from '../../utils/format';

export function MethodText({ method, className }: { method: HttpMethod; className?: string }) {
  const color =
    method === 'GET'
      ? 'text-ink-secondary'
      : method === 'POST'
        ? 'text-accent'
        : method === 'DELETE'
          ? 'text-status-err'
          : 'text-status-warn';

  return (
    <span className={cn('font-mono text-[12px] font-medium tracking-wide', color, className)}>
      {method}
    </span>
  );
}

export function StatusText({
  code,
  statusText,
  showLabel = false,
  className,
}: {
  code: number;
  statusText?: string;
  showLabel?: boolean;
  className?: string;
}) {
  const isServerErr = code >= 500;
  const isClientErr = code >= 400 && code < 500;

  const color = isServerErr
    ? 'text-status-err'
    : isClientErr
      ? 'text-status-warn'
      : 'text-status-ok';

  const fallbackLabel = isServerErr ? 'Error' : isClientErr ? 'Client' : 'OK';

  return (
    <span className={cn('inline-flex items-baseline gap-1.5 font-mono text-[12.5px] tabular-nums', color, className)}>
      <span className="font-medium">{code}</span>
      {showLabel && (
        <span className="font-sans text-[12px] font-normal text-ink-secondary">
          {statusText ?? fallbackLabel}
        </span>
      )}
    </span>
  );
}
