import { AlertCircle } from 'lucide-react';
import { Button } from './Button';
import { cn } from '../../utils/format';

interface ErrorBannerProps {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel = 'Retry',
  className,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-md border border-status-err/25 bg-status-err-bg px-4 py-3 text-[13px]',
        className,
      )}
    >
      <span className="flex items-center gap-2.5 text-status-err min-w-0">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span className="break-words">{message}</span>
      </span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
