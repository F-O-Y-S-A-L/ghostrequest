import { Server } from 'lucide-react';
import type { ServiceHealthItem, ServiceHealthStatus } from '../../services/apiClient';
import { cn, formatDuration } from '../../utils/format';
import { RelativeTime } from '../ui/RelativeTime';

interface ServiceHealthOverviewProps {
  services: ServiceHealthItem[];
  timezone: 'UTC' | 'local';
  onSelectService?: (serviceName: string) => void;
}

const STATUS_META: Record<
  ServiceHealthStatus,
  { label: string; dotClass: string; textClass: string }
> = {
  healthy: {
    label: 'Healthy',
    dotClass: 'bg-status-ok',
    textClass: 'text-status-ok',
  },
  degraded: {
    label: 'Degraded',
    dotClass: 'bg-status-warn',
    textClass: 'text-status-warn',
  },
  down: {
    label: 'Down',
    dotClass: 'bg-status-err',
    textClass: 'text-status-err',
  },
  unknown: {
    label: 'Unknown',
    dotClass: 'bg-ink-muted',
    textClass: 'text-ink-muted',
  },
};

export function ServiceHealthOverview({
  services,
  timezone,
  onSelectService,
}: ServiceHealthOverviewProps) {
  return (
    <section aria-label="Service health overview" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">Service health</h2>
        <span className="font-mono text-[12px] text-ink-muted tabular-nums">
          {services.length} {services.length === 1 ? 'service' : 'services'}
        </span>
      </div>

      {services.length === 0 ? (
        <div className="flex items-center gap-2.5 border-t border-b border-line py-6 text-[13px] text-ink-muted">
          <Server className="h-4 w-4 shrink-0" />
          <span>No services reported telemetry in this range yet.</span>
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-b border-line">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                <th className="py-2.5 pr-4 font-medium">Service</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Requests</th>
                <th className="py-2.5 px-3 font-medium text-right">Error rate</th>
                <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">
                  Avg latency
                </th>
                <th className="py-2.5 pl-3 font-medium text-right hidden md:table-cell">
                  Last seen
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {services.map((svc) => {
                const meta = STATUS_META[svc.status] ?? STATUS_META.unknown;
                return (
                  <tr
                    key={svc.serviceName}
                    onClick={() => onSelectService?.(svc.serviceName)}
                    onKeyDown={(e) => {
                      if (onSelectService && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelectService(svc.serviceName);
                      }
                    }}
                    tabIndex={onSelectService ? 0 : undefined}
                    role={onSelectService ? 'link' : undefined}
                    className={cn(
                      'transition-colors',
                      onSelectService && 'cursor-pointer hover:bg-surface group',
                    )}
                  >
                    <td className="py-2.5 pr-4 min-w-[160px]">
                      <p className="font-mono text-[13px] text-ink group-hover:text-accent transition-colors truncate">
                        {svc.serviceName}
                      </p>
                      {svc.environments.length > 0 && (
                        <p className="text-[12px] text-ink-muted truncate mt-0.5">
                          {svc.environments.join(', ')}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={cn('inline-flex items-center gap-1.5 text-[12.5px] font-medium', meta.textClass)}>
                        <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', meta.dotClass)} aria-hidden="true" />
                        <span>{meta.label}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[12.5px] text-ink-secondary tabular-nums whitespace-nowrap">
                      {svc.total.toLocaleString()}
                    </td>
                    <td
                      className={cn(
                        'py-2.5 px-3 text-right font-mono text-[12.5px] tabular-nums whitespace-nowrap',
                        svc.errorRate >= 5
                          ? 'text-status-err'
                          : svc.errorRate > 0
                            ? 'text-status-warn'
                            : 'text-ink-secondary',
                      )}
                    >
                      {svc.errorRate.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[12.5px] text-ink-secondary tabular-nums whitespace-nowrap hidden sm:table-cell">
                      {formatDuration(svc.avgDuration)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-[12px] text-ink-muted tabular-nums whitespace-nowrap hidden md:table-cell">
                      <RelativeTime iso={svc.lastSeenAt} timezone={timezone} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
