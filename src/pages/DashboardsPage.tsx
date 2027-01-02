import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, LayoutGrid, Plus, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiClientError } from '../services/apiClient';
import {
  dashboardsApi,
  type CustomDashboardView,
  type DashboardWidgetType,
} from '../services/phase7Api';
import type { Project } from '../types';

interface DashboardsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

const WIDGET_LABELS: Record<DashboardWidgetType, string> = {
  errors: 'Errors Summary',
  traces: 'Traces Overview',
  throughput: 'Request Throughput',
  api_performance: 'API Latency (P50/P95/P99)',
  service_health: 'Service Health',
  uptime: 'Synthetic Uptime',
  incidents: 'Active Incidents',
  ai_cost: 'AI Usage & Cost',
};

export function DashboardsPage({ isAuthenticated, activeProject, onNotify, onNavigate }: DashboardsPageProps) {
  const [dashboards, setDashboards] = useState<CustomDashboardView[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [widgetData, setWidgetData] = useState<Record<string, Record<string, unknown>>>({});
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [timeRange, setTimeRange] = useState<'24h' | '7d' | '30d'>('24h');
  const [widgetOpen, setWidgetOpen] = useState(false);
  const [newWidgetType, setNewWidgetType] = useState<DashboardWidgetType>('errors');
  const [newWidgetTitle, setNewWidgetTitle] = useState('');

  const loadList = useCallback(async () => {
    if (!isAuthenticated || !activeProject) return;
    setError(null);
    try {
      const res = await dashboardsApi.list(activeProject.id);
      setDashboards(res.items);
      setSelectedId((prev) =>
        prev && res.items.some((d) => d.id === prev) ? prev : res.items[0]?.id ?? '',
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load dashboards.');
    }
  }, [isAuthenticated, activeProject]);

  const loadData = useCallback(async (dashId: string) => {
    if (!activeProject || !dashId) return;
    try {
      const res = await dashboardsApi.getData(activeProject.id, dashId);
      setWidgetData(res.widgetData);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load widget data.');
    }
  }, [activeProject]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) void loadData(selectedId);
  }, [selectedId, loadData]);

  const activeDash = dashboards.find((d) => d.id === selectedId) ?? null;

  const persistWidgets = async (nextWidgets: CustomDashboardView['widgets']) => {
    if (!activeProject || !activeDash) return;
    const normalized = nextWidgets.map((w, idx) => ({ ...w, order: idx }));
    const updated = await dashboardsApi.update(activeProject.id, activeDash.id, {
      widgets: normalized,
    });
    setDashboards((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    await loadData(updated.id);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !name.trim()) return;
    const created = await dashboardsApi.create(activeProject.id, {
      name: name.trim(),
      timeRange,
      widgets: [
        { id: `w-${Date.now()}-1`, type: 'traces', title: 'Traces Overview', order: 0, width: 'half' },
        { id: `w-${Date.now()}-2`, type: 'errors', title: 'Errors Summary', order: 1, width: 'half' },
      ],
    });
    setDashboards((prev) => [created, ...prev]);
    setSelectedId(created.id);
    setName('');
    setCreateOpen(false);
    onNotify('Dashboard created', undefined, 'success');
  };

  if (!isAuthenticated || !activeProject) {
    return (
      <div className="space-y-6">
        <PageHeader title="Custom Dashboards" description="Build persistent project dashboards powered by real telemetry." />
        <EmptyState
          icon={<LayoutGrid className="h-5 w-5" />}
          title={!isAuthenticated ? 'Sign in to build dashboards' : 'Select a project first'}
          description="Save custom layouts with errors, traces, latency, uptime, incidents, and AI cost widgets."
          action={<Button onClick={() => onNavigate(!isAuthenticated ? '/auth/login' : '/projects')}>{!isAuthenticated ? 'Sign in' : 'Projects'}</Button>}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom Dashboards"
        description="MongoDB-persisted dashboards querying real backend observability data."
        actions={
          <div className="flex items-center gap-2">
            {activeDash && (
              <Button variant="secondary" onClick={() => { setNewWidgetTitle(''); setWidgetOpen(true); }}>
                <Plus className="h-3.5 w-3.5" />
                Add widget
              </Button>
            )}
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New dashboard
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadList()} />}

      {dashboards.length === 0 ? (
        <EmptyState
          icon={<LayoutGrid className="h-5 w-5" />}
          title="No custom dashboards yet"
          description="Create a dashboard tailored to your service reliability, latency, or AI cost metrics."
          action={<Button onClick={() => setCreateOpen(true)}>Create dashboard</Button>}
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {dashboards.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedId(d.id)}
                  className={`rounded-md border px-3 py-1.5 text-[13px] cursor-pointer transition-colors ${
                    d.id === selectedId
                      ? 'border-accent bg-surface-elevated text-ink font-medium'
                      : 'border-line bg-surface text-ink-secondary hover:text-ink'
                  }`}
                >
                  {d.name}
                </button>
              ))}
            </div>
            {activeDash && (
              <div className="flex items-center gap-2">
                <Select
                  value={activeDash.timeRange}
                  onChange={async (e) => {
                    const updated = await dashboardsApi.update(activeProject.id, activeDash.id, {
                      timeRange: e.target.value as '24h' | '7d' | '30d',
                    });
                    setDashboards((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
                    await loadData(updated.id);
                  }}
                  className="h-8 text-[12px]"
                >
                  <option value="24h">24h</option>
                  <option value="7d">7d</option>
                  <option value="30d">30d</option>
                </Select>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await dashboardsApi.remove(activeProject.id, activeDash.id);
                    await loadList();
                    onNotify('Dashboard deleted');
                  }}
                  aria-label="Delete dashboard"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>

          {activeDash && (
            <div className="grid gap-4 md:grid-cols-2">
              {activeDash.widgets.map((widget, idx) => {
                const payload = widgetData[widget.id] ?? {};
                return (
                  <div
                    key={widget.id}
                    className={`rounded-lg border border-line bg-surface p-5 space-y-3 ${
                      widget.width === 'full' ? 'md:col-span-2' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[14px] font-medium text-ink">{widget.title}</h3>
                        <p className="text-[11.5px] text-ink-muted font-mono">{WIDGET_LABELS[widget.type]}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => {
                            const copy = [...activeDash.widgets];
                            [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                            void persistWidgets(copy);
                          }}
                          className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          aria-label="Move widget up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeDash.widgets.length - 1}
                          onClick={() => {
                            const copy = [...activeDash.widgets];
                            [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                            void persistWidgets(copy);
                          }}
                          className="p-1 text-ink-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          aria-label="Move widget down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void persistWidgets(activeDash.widgets.filter((w) => w.id !== widget.id));
                          }}
                          className="p-1 text-ink-muted hover:text-status-err cursor-pointer"
                          aria-label="Remove widget"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-line text-[13px] text-ink-secondary">
                      {widget.type === 'errors' && (
                        <p className="font-mono text-[22px] text-ink">{String(payload.total ?? 0)} <span className="text-[12px] text-ink-muted font-sans">error groups</span></p>
                      )}
                      {(widget.type === 'traces' || widget.type === 'throughput') && (
                        <p className="font-mono text-[22px] text-ink">{String(payload.total ?? 0)} <span className="text-[12px] text-ink-muted font-sans">traces ({String(payload.errors ?? 0)} errors)</span></p>
                      )}
                      {widget.type === 'api_performance' && (
                        <p className="font-mono text-ink">
                          P50: {payload.p50 != null ? `${payload.p50}ms` : '—'} · P95: {payload.p95 != null ? `${payload.p95}ms` : '—'} · P99: {payload.p99 != null ? `${payload.p99}ms` : '—'}
                        </p>
                      )}
                      {widget.type === 'uptime' && (
                        <p className="font-mono text-ink">
                          {String(payload.overallStatus ?? 'insufficient_data').replace('_', ' ')}
                          {payload.overallUptime24h != null ? ` · ${payload.overallUptime24h}%` : ''}
                        </p>
                      )}
                      {widget.type === 'incidents' && (
                        <p className="font-mono text-[22px] text-ink">{String(payload.activeCount ?? 0)} <span className="text-[12px] text-ink-muted font-sans">active incidents</span></p>
                      )}
                      {widget.type === 'ai_cost' && (
                        <p className="font-mono text-ink">
                          {Number(payload.totalTokens ?? 0).toLocaleString()} tokens
                          {payload.actualCostUsd != null ? ` · $${payload.actualCostUsd} billed` : ''}
                          {payload.estimatedCostUsd != null ? ` · $${payload.estimatedCostUsd} est.` : ''}
                        </p>
                      )}
                      {widget.type === 'service_health' && (
                        <div className="space-y-1">
                          {Array.isArray(payload.services) && payload.services.length > 0 ? (
                            (payload.services as Array<{ serviceName: string; total: number; errorRate: number; avgLatencyMs: number }>).slice(0, 4).map((s) => (
                              <div key={s.serviceName} className="flex justify-between font-mono text-[12px]">
                                <span className="text-ink">{s.serviceName}</span>
                                <span className="text-ink-muted">{s.total} req · {s.errorRate}% err · {s.avgLatencyMs}ms</span>
                              </div>
                            ))
                          ) : (
                            <p className="text-ink-muted">No service telemetry in window.</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create custom dashboard">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reliability Overview" required />
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Default time range</label>
            <Select value={timeRange} onChange={(e) => setTimeRange(e.target.value as '24h' | '7d' | '30d')}>
              <option value="24h">24h</option>
              <option value="7d">7d</option>
              <option value="30d">30d</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit">Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={widgetOpen} onClose={() => setWidgetOpen(false)} title="Add widget">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeDash) return;
            await persistWidgets([
              ...activeDash.widgets,
              {
                id: `w-${Date.now()}`,
                type: newWidgetType,
                title: newWidgetTitle.trim() || WIDGET_LABELS[newWidgetType],
                order: activeDash.widgets.length,
                width: 'half',
              },
            ]);
            setWidgetOpen(false);
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Widget type</label>
            <Select value={newWidgetType} onChange={(e) => setNewWidgetType(e.target.value as DashboardWidgetType)}>
              {(Object.keys(WIDGET_LABELS) as DashboardWidgetType[]).map((k) => (
                <option key={k} value={k}>{WIDGET_LABELS[k]}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <label className="text-[13px] font-medium text-ink">Title</label>
            <Input value={newWidgetTitle} onChange={(e) => setNewWidgetTitle(e.target.value)} placeholder={WIDGET_LABELS[newWidgetType]} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setWidgetOpen(false)}>Cancel</Button>
            <Button type="submit">Add widget</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
