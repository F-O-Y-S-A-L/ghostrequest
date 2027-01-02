import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Clock, Pause, Play, Plus, Trash2, Zap } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import { syntheticsApi, type UptimeSummaryResponse } from '../services/phase7Api';
import type { Project } from '../types';
import { formatTimestamp } from '../utils/format';

interface SyntheticsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function SyntheticsPage({
  isAuthenticated,
  activeProject,
  timezone,
  onNotify,
  onNavigate,
}: SyntheticsPageProps) {
  const [data, setData] = useState<UptimeSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<'GET' | 'HEAD' | 'POST'>('GET');
  const [expectedStatus, setExpectedStatus] = useState('200');
  const [intervalSeconds, setIntervalSeconds] = useState('300');
  const [serviceName, setServiceName] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isAuthenticated || !activeProject) return;
    setLoading(true);
    setError(null);
    try {
      const res = await syntheticsApi.uptime(activeProject.id);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load uptime data.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    try {
      await syntheticsApi.create(activeProject.id, {
        name: name.trim(),
        url: url.trim(),
        method,
        expectedStatus: Number.parseInt(expectedStatus, 10) || 200,
        intervalSeconds: Number.parseInt(intervalSeconds, 10) || 300,
        serviceName: serviceName.trim() || undefined,
      });
      setCreateOpen(false);
      setName('');
      setUrl('');
      setServiceName('');
      await load();
      onNotify('Synthetic check created', 'Public HTTP endpoint validated and scheduled.', 'success');
    } catch (err) {
      onNotify(
        'Validation failed',
        err instanceof ApiClientError ? err.message : 'Unable to create check.',
        'error',
      );
    }
  };

  if (!isAuthenticated || !activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader title="Synthetic & Uptime Monitoring" description="Scheduled HTTP checks and real 24h / 7d / 30d uptime tracking." />
        <EmptyState
          icon={<Clock className="h-5 w-5" />}
          title={!isAuthenticated ? 'Sign in to configure checks' : 'Select a project first'}
          description="Monitor public HTTP endpoints with private-network protection and encrypted headers."
          action={<Button onClick={() => onNavigate(!isAuthenticated ? '/auth/login' : '/projects')}>{!isAuthenticated ? 'Sign in' : 'Projects'}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Synthetic & Uptime Monitoring"
        description="Real HTTP check executions with 24h, 7d, and 30d uptime calculations and downtime timelines."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New check
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="text-[12px] text-ink-muted">Overall status</p>
            <p className="mt-1 text-[20px] font-medium text-ink capitalize">
              {data.overallStatus.replace('_', ' ')}
            </p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="text-[12px] text-ink-muted">24h uptime</p>
            <p className="mt-1 text-[20px] font-mono font-medium text-ink">
              {data.overallUptime24h !== null ? `${data.overallUptime24h}%` : 'Insufficient data'}
            </p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-4">
            <p className="text-[12px] text-ink-muted">Configured checks</p>
            <p className="mt-1 text-[20px] font-mono font-medium text-ink">{data.totalChecks}</p>
          </div>
        </div>
      )}

      {!loading && data && data.items.length === 0 ? (
        <EmptyState
          icon={<Clock className="h-5 w-5" />}
          title="No synthetic checks configured"
          description="Add a public HTTPS/HTTP endpoint to measure real availability, latency, and downtime recovery."
          action={<Button onClick={() => setCreateOpen(true)}>Create synthetic check</Button>}
        />
      ) : (
        <div className="space-y-4">
          {data?.items.map(({ check, windows, downtimeTimeline, linkedIncidents }) => (
            <div key={check.id} className="rounded-lg border border-line bg-surface p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className={`h-2 w-2 rounded-full ${check.currentStatus === 'up' ? 'bg-status-ok' : check.currentStatus === 'down' ? 'bg-status-err' : 'bg-ink-muted'}`} />
                    <h3 className="text-[15px] font-medium text-ink">{check.name}</h3>
                    <span className="font-mono text-[11.5px] text-ink-muted">{check.method} · {check.expectedStatus}</span>
                  </div>
                  <p className="text-[12.5px] font-mono text-ink-muted truncate mt-1">{check.url}</p>
                  {check.lastError && (
                    <p className="text-[12px] text-status-err mt-1">{check.lastError}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={runningId === check.id}
                    onClick={async () => {
                      setRunningId(check.id);
                      try {
                        await syntheticsApi.runNow(activeProject.id, check.id);
                        await load();
                        onNotify('Check executed', undefined, 'success');
                      } catch (err) {
                        onNotify('Execution failed', err instanceof ApiClientError ? err.message : 'Unable to run check.', 'error');
                      } finally {
                        setRunningId(null);
                      }
                    }}
                  >
                    <Zap className="h-3.5 w-3.5" />
                    Run now
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await syntheticsApi.toggle(activeProject.id, check.id, !check.enabled);
                      await load();
                    }}
                    aria-label={check.enabled ? 'Pause check' : 'Resume check'}
                  >
                    {check.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await syntheticsApi.remove(activeProject.id, check.id);
                      await load();
                      onNotify('Check deleted');
                    }}
                    aria-label="Delete check"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-ink-muted hover:text-status-err" />
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3 pt-3 border-t border-line">
                {(['24h', '7d', '30d'] as const).map((w) => {
                  const stat = windows[w];
                  return (
                    <div key={w} className="rounded-md border border-line bg-canvas p-3">
                      <div className="flex items-center justify-between text-[12px] text-ink-muted">
                        <span className="font-mono">{w}</span>
                        <span>{stat.totalChecks} runs</span>
                      </div>
                      <p className="mt-1 text-[16px] font-mono font-medium text-ink">
                        {stat.uptimePercent !== null ? `${stat.uptimePercent}%` : 'Insufficient data'}
                      </p>
                      <p className="text-[11.5px] text-ink-muted mt-0.5">
                        {stat.avgLatencyMs !== null ? `${stat.avgLatencyMs}ms avg` : 'No latency yet'}
                        {stat.downtimeMinutes > 0 ? ` · ${stat.downtimeMinutes}m down` : ''}
                      </p>
                    </div>
                  );
                })}
              </div>

              {downtimeTimeline.length > 0 && (
                <div className="pt-3 border-t border-line space-y-1.5">
                  <p className="text-[12px] font-medium text-ink-muted">Recent downtime periods</p>
                  {downtimeTimeline.slice(0, 3).map((dt, idx) => (
                    <div key={idx} className="text-[12px] text-ink-secondary flex flex-wrap justify-between gap-2">
                      <span>Started {formatTimestamp(dt.startedAt, timezone)} ({dt.failedChecks} failed)</span>
                      <span className="font-mono text-ink-muted">
                        {dt.recoveredAt ? `Recovered ${formatTimestamp(dt.recoveredAt, timezone)}` : 'Ongoing'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {linkedIncidents.length > 0 && (
                <div className="pt-2 text-[12px] text-status-warn">
                  Linked active incidents: {linkedIncidents.map((i) => i.title).join(', ')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create synthetic check">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Check name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Production API Health" required />
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Target URL (public http/https)</label>
            <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/health" required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Method</label>
              <Select value={method} onChange={(e) => setMethod(e.target.value as 'GET' | 'HEAD' | 'POST')}>
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
                <option value="POST">POST</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Expected status</label>
              <Input type="number" value={expectedStatus} onChange={(e) => setExpectedStatus(e.target.value)} min={100} max={599} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Interval (s)</label>
              <Input type="number" value={intervalSeconds} onChange={(e) => setIntervalSeconds(e.target.value)} min={60} max={86400} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Service name (optional, for incident linkage)</label>
            <Input value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="api-gateway" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Create check</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
