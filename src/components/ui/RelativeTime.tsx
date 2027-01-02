import { memo } from 'react';
import { useRelativeClock } from '../../hooks/useRelativeTime';
import { formatRelativeTime, formatTimestamp } from '../../utils/format';

interface RelativeTimeProps {
  iso: string | null;
  timezone?: 'UTC' | 'local';
  className?: string;
}

export const RelativeTime = memo(function RelativeTime({
  iso,
  timezone = 'UTC',
  className,
}: RelativeTimeProps) {
  const nowMs = useRelativeClock(iso);
  if (!iso) {
    return <span className={className}>Never used</span>;
  }
  return (
    <time
      dateTime={iso}
      title={formatTimestamp(iso, timezone)}
      className={className}
    >
      {formatRelativeTime(iso, nowMs)}
    </time>
  );
});
