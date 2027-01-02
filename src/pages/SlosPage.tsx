import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Target, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import { slosApi, type SloEvaluationItem } from '../services/phase7Api';
import type { Project } from '../types';

interface SlosPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

export function SlosPage({ isAuthenticated, activeProject, onNotify, onNavigate }: SlosPageProps) {
  const [items, setItems] = useState<SloEvaluationItem[]>([]);
  const [counts, setCounts] = useState({ total: 0, compliant: 0, violated: 0, insufficientData: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [name, setName] = useState('');
  const [type, setType] = useState<'availability' | 'latency'>('availability');
  const [source, setSource] = useState<'traces' | 'synthetics'>('traces');
  const [windowVal, setWindowVal] = useState<'24h' | '7d' | '30d'>('30d');
  const [serviceName, setServiceName] = useState('');
  const [targetPercent, setTargetPercent] = useState('99.9');
  const [targetLatencyMs, setTargetLatencyMs] = useState('500');
  const [percentile, setPercentile] = useState<'50' | '95' | '99'>('95');

  const load = useCallback(async () => {
    if (!isAuthenticated || !activeProject) return;
    setLoading(true);
    setError(null);
    try {
      const res = await slosApi.list(activeProject.id);
      setItems(res.items);
      setCounts({
        total: res.total,
        compliant: res.compliant,
        violated: res.violated,
        insufficientData: res.insufficientData,
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load SLOs.');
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
      await slosApi.create(activeProject.id, {
        name: name.trim(),
        type,
        source,
        window: windowVal,
        serviceName: serviceName.trim() || undefined,
        targetPercent: type === 'availability' ? Number.parseFloat(targetPercent) : undefined,
        targetLatencyMs: type === 'latency' ? Number.parseInt(targetLatencyMs, 10) : undefined,
        percentile: Number.parseInt(percentile, 10) as 50 | 95 | 99,
      });
      setCreateOpen(false);
      setName('');
      setServiceName('');
      await load();
      onNotify('SLO target created', 'Evaluating against real telemetry.', 'success');
    } catch (err) {
      onNotify('Creation failed', err instanceof ApiClientError ? err.message : 'Unable to create SLO.', 'error');
    }
  };

  if (!isAuthenticated || !activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader title="SLO / SLA Monitoring" description="Track availability, latency percentiles, and error budgets." />
        <EmptyState
          icon={<Target className="h-5 w-5" />}
          title={!isAuthenticated ? 'Sign in to manage SLOs' : 'Select a project first'}
          description="Define reliability targets evaluated against real traces and synthetic checks."
          action={<Button onClick={() => onNavigate(!isAuthenticated ? '/auth/login' : '/projects')}>{!isAuthenticated ? 'Sign in' : 'Projects'}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="SLO / SLA Monitoring"
        description="Availability and latency (P50 / P95 / P99) targets with real error budget consumption."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New SLO
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Total SLOs</p><p className="mt-1 text-[20px] font-mono text-ink">{counts.total}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Compliant</p><p className="mt-1 text-[20px] font-mono text-status-ok">{counts.compliant}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Violated</p><p className="mt-1 text-[20px] font-mono text-status-err">{counts.violated}</p></div>
        <div className="rounded-lg border border-line bg-surface p-4"><p className="text-[12px] text-ink-muted">Insufficient data</p><p className="mt-1 text-[20px] font-mono text-ink-muted">{counts.insufficientData}</p></div>
      </div>

      {!loading && items.length === 0 ? (
        <EmptyState
          icon={<Target className="h-5 w-5" />}
          title="No SLO targets defined"
          description="Create an availability or latency objective to track error budget burn and SLA compliance."
          action={<Button onClick={() => setCreateOpen(true)}>Create first SLO</Button>}
        />
      ) : (
        <div className="space-y-4">
          {items.map((slo) => {
            const ev = slo.evaluation;
            const statusTone =
              ev.status === 'compliant'
                ? 'text-status-ok'
                : ev.status === 'violated'
                  ? 'text-status-err'
                  : ev.status === 'at_risk'
                    ? 'text-status-warn'
                    : 'text-ink-muted';
            return (
              <div key={slo.id} className="rounded-lg border border-line bg-surface p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-[15px] font-medium text-ink">{slo.name}</h3>
                      <span className={`font-mono text-[12px] capitalize ${statusTone}`}>{ev.status.replace('_', ' ')}</span>
                    </div>
                    <p className="text-[12.5px] text-ink-muted mt-0.5">
                      {slo.type} · {slo.source} · {slo.window}
                      {slo.serviceName ? ` · service: ${slo.serviceName}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await slosApi.remove(activeProject.id, slo.id);
                      await load();
                      onNotify('SLO deleted');
                    }}
                    aria-label="Delete SLO"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-ink-muted" />
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-4 pt-3 border-t border-line text-[12.5px]">
                  <div>
                    <p className="text-ink-muted">Target</p>
                    <p className="font-mono text-ink mt-0.5">
                      {slo.type === 'availability'
                        ? `${slo.targetPercent}%`
                        : `P${slo.percentile} ≤ ${slo.targetLatencyMs}ms`}
                    </p>
                  </div>
                  <div>
                    <p className="text-ink-muted">Actual</p>
                    <p className="font-mono text-ink mt-0.5">
                      {ev.status === 'insufficient_data'
                        ? 'Insufficient data'
                        : slo.type === 'availability'
                          ? `${ev.actualPercent}%`
                          : `${ev.actualLatencyMs}ms`}
                    </p>
                  </div>
                  <div>
                    <p className="text-ink-muted">Error budget remaining</p>
                    <p className="font-mono text-ink mt-0.5">
                      {ev.errorBudgetRemainingPercent !== null ? `${ev.errorBudgetRemainingPercent}%` : '—'}
                      {typeof ev.burnRate === 'number' ? ` · ${ev.burnRate}x burn` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-ink-muted">Samples / Percentiles</p>
                    <p className="font-mono text-ink mt-0.5">
                      {ev.totalSamples} {ev.percentiles.p95 !== null ? `· P50 ${ev.percentiles.p50} / P95 ${ev.percentiles.p95} / P99 ${ev.percentiles.p99}ms` : ''}
                    </p>
                  </div>
                </div>
                {ev.totalSamples > 0 && ev.isWindowIncomplete && (
                  <p className="text-[12px] text-status-warn">
                    Incomplete window coverage ({ev.windowCoveragePercent ?? 0}% of {slo.window} observed).
                  </p>
                )}
                {(ev.linkedOpenIssues > 0 || ev.linkedActiveIncidents > 0) && (
                  <p className="text-[12px] text-ink-muted">
                    Linked: {ev.linkedOpenIssues} open issue{ev.linkedOpenIssues === 1 ? '' : 's'}, {ev.linkedActiveIncidents} active incident{ev.linkedActiveIncidents === 1 ? '' : 's'}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create SLO target">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Checkout API Availability" required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Type</label>
              <Select value={type} onChange={(e) => setType(e.target.value as 'availability' | 'latency')}>
                <option value="availability">Availability</option>
                <option value="latency">Latency</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Source</label>
              <Select value={source} onChange={(e) => setSource(e.target.value as 'traces' | 'synthetics')}>
                <option value="traces">Traces</option>
                <option value="synthetics">Synthetics</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Window</label>
              <Select value={windowVal} onChange={(e) => setWindowVal(e.target.value as '24h' | '7d' | '30d')}>
                <option value="24h">24h</option>
                <option value="7d">7d</option>
                <option value="30d">30d</option>
              </Select>
            </div>
          </div>
          {type === 'availability' ? (
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-ink">Target availability (%)</label>
              <Input type="number" step="0.01" min={0} max={100} value={targetPercent} onChange={(e) => setTargetPercent(e.target.value)} />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[13px] font-medium text-ink">Percentile</label>
                <Select value={percentile} onChange={(e) => setPercentile(e.target.value as '50' | '95' | '99')}>
                  <option value="50">P50</option>
                  <option value="95">P95</option>
                  <option value="99">P99</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[13px] font-medium text-ink">Target latency (ms)</label>
                <Input type="number" min={1} value={targetLatencyMs} onChange={(e) => setTargetLatencyMs(e.target.value)} />
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Service filter (optional)</label>
            <Input value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="billing-api" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Create SLO</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
