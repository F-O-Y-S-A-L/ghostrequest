import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  GitFork,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { DependencyGraphCanvas } from '../components/architecture/DependencyGraphCanvas';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  architectureApi,
  type ArchitectureHealthStatus,
  type DependencyDetailResponse,
  type DependencyNodeKind,
  type HealthDisplayLabel,
  type RequestFlowResponse,
  type ServiceComparisonResponse,
  type ServiceDetailResponse,
  type ServiceMapResponse,
} from '../services/apiClient';
import type { Project, ToastMessage } from '../types';
import { cn, formatTimestamp, resolveDateRangeBounds } from '../utils/format';

interface ServiceMapPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: ToastMessage['tone']) => void;
  onNavigate: (path: string) => void;
}

type ArchTab = 'map' | 'compare' | 'failures' | 'flow';
type TimeWindow = '1h' | '24h' | '7d' | '30d';

function healthTextClass(status: ArchitectureHealthStatus): string {
  if (status === 'healthy') return 'text-status-ok font-medium';
  if (status === 'degraded') return 'text-status-warn font-medium';
  if (status === 'unhealthy') return 'text-status-err font-semibold';
  return 'text-ink-muted';
}

function healthDisplayLabel(
  status: ArchitectureHealthStatus,
  explicit?: HealthDisplayLabel,
): HealthDisplayLabel {
  if (explicit) return explicit;
  if (status === 'healthy') return 'Healthy';
  if (status === 'degraded') return 'Degraded';
  if (status === 'unhealthy') return 'Critical';
  return 'No Data';
}

export function ServiceMapPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  timezone,
  onNotify,
  onNavigate,
}: ServiceMapPageProps) {
  const [tab, setTab] = useState<ArchTab>('map');
  const [timeRange, setTimeRange] = useState<TimeWindow>('7d');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | DependencyNodeKind>('all');
  const [healthFilter, setHealthFilter] = useState<'all' | ArchitectureHealthStatus>('all');
  const [showInfra, setShowInfra] = useState(false);
  const [mapData, setMapData] = useState<ServiceMapResponse | null>(null);
  const [comparison, setComparison] = useState<ServiceComparisonResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [rediscovering, setRediscovering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [impactMode, setImpactMode] = useState(false);
  const [serviceDetail, setServiceDetail] = useState<ServiceDetailResponse | null>(null);
  const [dependencyDetail, setDependencyDetail] =
    useState<DependencyDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [flowTraceId, setFlowTraceId] = useState('');
  const [flowData, setFlowData] = useState<RequestFlowResponse | null>(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const [flowError, setFlowError] = useState<string | null>(null);

  // Manual dependency form state
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualSourceName, setManualSourceName] = useState('');
  const [manualSourceKind, setManualSourceKind] = useState<DependencyNodeKind>('service');
  const [manualTargetName, setManualTargetName] = useState('');
  const [manualTargetKind, setManualTargetKind] = useState<DependencyNodeKind>('external');
  const [manualEnv, setManualEnv] = useState('production');
  const [manualProtocol, setManualProtocol] = useState('http');
  const [manualDesc, setManualDesc] = useState('');
  const [creatingManual, setCreatingManual] = useState(false);

  const projectId = activeProject?.id ?? '';

  const loadMap = useCallback(async () => {
    if (!isAuthenticated || !projectId) return;
    setLoading(true);
    setError(null);
    const { from, to } = resolveDateRangeBounds(timeRange, '', '');
    try {
      const [mapRes, cmpRes] = await Promise.all([
        architectureApi.map({
          projectId,
          environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
          from,
          to,
          includeInfrastructure: showInfra,
        }),
        architectureApi.compare({
          projectId,
          environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
          from,
          to,
        }),
      ]);
      setMapData(mapRes);
      setComparison(cmpRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load service architecture map.',
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, projectId, activeEnvironment, timeRange, showInfra]);

  useEffect(() => {
    void loadMap();
  }, [loadMap]);

  const loadNodeDetail = useCallback(
    async (nodeId: string) => {
      if (!projectId) return;
      setDetailLoading(true);
      setDependencyDetail(null);
      const { from, to } = resolveDateRangeBounds(timeRange, '', '');
      try {
        const res = await architectureApi.serviceDetail({
          projectId,
          nodeId,
          environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
          from,
          to,
        });
        setServiceDetail(res);
      } catch (err) {
        onNotify(
          'Unable to load node details',
          err instanceof ApiClientError ? err.message : undefined,
          'error',
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [projectId, activeEnvironment, timeRange, onNotify],
  );

  const loadEdgeDetail = useCallback(
    async (edgeId: string) => {
      if (!projectId) return;
      setDetailLoading(true);
      setServiceDetail(null);
      const { from, to } = resolveDateRangeBounds(timeRange, '', '');
      try {
        const res = await architectureApi.dependencyDetail({
          projectId,
          dependencyId: edgeId,
          environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
          from,
          to,
        });
        setDependencyDetail(res);
      } catch (err) {
        onNotify(
          'Unable to load dependency details',
          err instanceof ApiClientError ? err.message : undefined,
          'error',
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [projectId, activeEnvironment, timeRange, onNotify],
  );

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      setSelectedEdgeId(null);
      void loadNodeDetail(nodeId);
    },
    [loadNodeDetail],
  );

  const handleSelectEdge = useCallback(
    (edgeId: string) => {
      setSelectedEdgeId(edgeId);
      setSelectedNodeId(null);
      setImpactMode(false);
      void loadEdgeDetail(edgeId);
    },
    [loadEdgeDetail],
  );

  const handleInspectFlow = useCallback(
    async (traceId: string) => {
      if (!projectId || !traceId.trim()) return;
      setFlowTraceId(traceId.trim());
      setTab('flow');
      setFlowLoading(true);
      setFlowError(null);
      try {
        const res = await architectureApi.requestFlow(projectId, traceId.trim());
        setFlowData(res);
      } catch (err) {
        setFlowData(null);
        setFlowError(
          err instanceof ApiClientError ? err.message : 'Unable to load request flow.',
        );
      } finally {
        setFlowLoading(false);
      }
    },
    [projectId],
  );

  const handleRediscover = async () => {
    if (!projectId) return;
    setRediscovering(true);
    try {
      const res = await architectureApi.rediscover(
        projectId,
        activeEnvironment === 'all' ? undefined : activeEnvironment,
      );
      onNotify(
        'Dependencies rediscovered',
        `Scanned ${res.scannedSpans} spans and updated ${res.discoveredEdges} edge(s).`,
        'success',
      );
      await loadMap();
    } catch (err) {
      onNotify(
        'Rediscovery failed',
        err instanceof ApiClientError ? err.message : undefined,
        'error',
      );
    } finally {
      setRediscovering(false);
    }
  };

  const handleCreateManual = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !manualSourceName.trim() || !manualTargetName.trim()) return;
    setCreatingManual(true);
    try {
      await architectureApi.createManualDependency({
        projectId,
        environment: manualEnv,
        sourceName: manualSourceName.trim(),
        sourceKind: manualSourceKind,
        targetName: manualTargetName.trim(),
        targetKind: manualTargetKind,
        protocol: manualProtocol.trim() || undefined,
        description: manualDesc.trim() || undefined,
      });
      setManualSourceName('');
      setManualTargetName('');
      setManualDesc('');
      setShowManualForm(false);
      onNotify('Manual dependency added', 'Distinguished from auto-discovered edges.', 'success');
      await loadMap();
    } catch (err) {
      onNotify(
        'Unable to add dependency',
        err instanceof ApiClientError ? err.message : undefined,
        'error',
      );
    } finally {
      setCreatingManual(false);
    }
  };

  const handleDeleteDependency = async (depId: string) => {
    if (!projectId) return;
    try {
      await architectureApi.deleteDependency(projectId, depId);
      setSelectedEdgeId(null);
      setDependencyDetail(null);
      onNotify('Dependency removed', 'Updated architecture map.', 'success');
      await loadMap();
    } catch (err) {
      onNotify(
        'Unable to remove dependency',
        err instanceof ApiClientError ? err.message : undefined,
        'error',
      );
    }
  };

  const filteredGraph = useMemo(() => {
    if (!mapData) return { nodes: [], edges: [] };
    const q = search.trim().toLowerCase();
    const matchedIds = new Set(
      mapData.nodes
        .filter((n) => {
          if (kindFilter !== 'all' && n.kind !== kindFilter) return false;
          if (healthFilter !== 'all' && n.health !== healthFilter) return false;
          if (q) {
            const haystack = [
              n.name,
              n.displayName ?? '',
              n.namespace ?? '',
              n.technology ?? '',
              n.category ?? '',
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        })
        .map((n) => n.id),
    );
    const edges = mapData.edges.filter(
      (e) => matchedIds.has(e.sourceId) && matchedIds.has(e.targetId),
    );
    const nodes = mapData.nodes.filter((n) => matchedIds.has(n.id));
    return { nodes, edges };
  }, [mapData, search, kindFilter, healthFilter]);

  const impactHighlights = useMemo(() => {
    if (!impactMode || !serviceDetail) {
      return { nodeIds: null, edgeKeys: null };
    }
    const nodeIds = new Set<string>([
      serviceDetail.node.id,
      ...serviceDetail.impact.affectedDependents.map((d) => d.nodeId),
    ]);
    const edgeKeys = new Set<string>();
    for (const p of serviceDetail.impact.criticalPaths) {
      for (let i = 0; i < p.nodeIds.length - 1; i += 1) {
        edgeKeys.add(`${p.nodeIds[i]}->${p.nodeIds[i + 1]}`);
      }
    }
    return { nodeIds, edgeKeys };
  }, [impactMode, serviceDetail]);

  if (!isAuthenticated) {
    return (
      <EmptyState
        icon={<Network className="h-5 w-5" />}
        title="Sign in to view Service Architecture Intelligence"
        description="Dependency graphs, health status, and impact analysis are derived from your authenticated project's telemetry."
        action={
          <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
            Sign in
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Map"
        description="Automatically discovered service, API, database, and external dependency topology derived from real traces and spans."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value as TimeWindow)}
              className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
            >
              <option value="1h">Last 1h</option>
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7d</option>
              <option value="30d">Last 30d</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={rediscovering || loading}
              onClick={() => void handleRediscover()}
            >
              {rediscovering ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              )}
              Rediscover
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setShowManualForm((prev) => !prev);
                setTab('failures');
              }}
            >
              <Plus className="h-3.5 w-3.5 mr-1.5" />
              Add dependency
            </Button>
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadMap()} />}

      {/* Summary metrics */}
      {mapData && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 lg:grid-cols-5 border border-line rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-line bg-surface">
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Nodes</p>
              <p className="mt-0.5 font-mono text-[18px] tabular-nums text-ink">
                {mapData.summary.totalNodes}
              </p>
              {(mapData.summary.applicationServices !== undefined ||
                mapData.summary.databases !== undefined) && (
                <p className="mt-0.5 font-mono text-[10.5px] text-ink-muted tabular-nums">
                  {mapData.summary.frontendApps ?? 0} web ·{' '}
                  {mapData.summary.applicationServices ?? 0} svc ·{' '}
                  {mapData.summary.databases ?? 0} db ·{' '}
                  {mapData.summary.caches ?? 0} cache ·{' '}
                  {mapData.summary.brokers ?? 0} broker ·{' '}
                  {mapData.summary.externalServices ?? 0} ext
                </p>
              )}
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Dependencies</p>
              <p className="mt-0.5 font-mono text-[18px] tabular-nums text-ink">
                {mapData.summary.totalEdges}
                <span className="ml-1.5 text-[11px] text-ink-muted">
                  ({mapData.summary.discoveredEdges} auto · {mapData.summary.manualEdges} manual)
                </span>
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Healthy / Degraded</p>
              <p className="mt-0.5 font-mono text-[18px] tabular-nums text-ink">
                <span className="text-status-ok">{mapData.summary.healthyNodes}</span>
                <span className="mx-1 text-ink-muted">/</span>
                <span className="text-status-warn">{mapData.summary.degradedNodes}</span>
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Critical / No Data</p>
              <p className="mt-0.5 font-mono text-[18px] tabular-nums text-ink">
                <span className="text-status-err">{mapData.summary.unhealthyNodes}</span>
                <span className="mx-1 text-ink-muted">/</span>
                <span className="text-ink-muted">{mapData.summary.unknownNodes}</span>
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Active failures</p>
              <p
                className={cn(
                  'mt-0.5 font-mono text-[18px] tabular-nums',
                  mapData.summary.activeFailures > 0 ? 'text-status-err' : 'text-status-ok',
                )}
              >
                {mapData.summary.activeFailures}
              </p>
            </div>
          </div>

          {mapData.truncated && (
            <div className="flex items-center gap-2 rounded-md border border-status-warn/40 bg-status-warn/5 px-3 py-2 text-[12px] text-ink-secondary">
              <AlertTriangle className="h-3.5 w-3.5 text-status-warn shrink-0" />
              <span>
                Graph view truncated for responsiveness. Narrow the time range, environment, search query, or component type filter to inspect specific dependencies.
              </span>
            </div>
          )}
        </div>
      )}

      <SegmentedTabs<ArchTab>
        ariaLabel="Service architecture views"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'map', label: 'Dependency Map' },
          {
            id: 'compare',
            label: 'Service Comparison',
            count: comparison?.services.length,
          },
          {
            id: 'failures',
            label: 'Failures & Manual Links',
            count: mapData?.summary.activeFailures,
          },
          { id: 'flow', label: 'Request Flow' },
        ]}
      />

      {loading && !mapData ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={6} columns={4} />
        </div>
      ) : tab === 'map' ? (
        !mapData || mapData.nodes.length === 0 ? (
          <EmptyState
            icon={<Network className="h-5 w-5" />}
            title="No services or dependencies discovered yet"
            description="Send traces with parentSpanId, db.query, cache.op, or http.client spans to populate the architecture graph, or add a manual dependency."
            action={
              <Button size="sm" variant="primary" onClick={() => onNavigate('/onboarding')}>
                Connect SDK
              </Button>
            }
          />
        ) : (
          <div className="space-y-4">
            {/* Search, Kind, Health & Infrastructure filters */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-ink-muted absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter name, namespace, tech…"
                    className="h-8 rounded-md border border-line bg-surface pl-8 pr-3 text-[12.5px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                </div>
                <select
                  value={kindFilter}
                  onChange={(e) => setKindFilter(e.target.value as 'all' | DependencyNodeKind)}
                  aria-label="Filter by component type"
                  className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="all">All node types</option>
                  <option value="frontend">Frontend apps</option>
                  <option value="service">Services</option>
                  <option value="api">APIs</option>
                  <option value="database">Databases</option>
                  <option value="cache">Caches</option>
                  <option value="broker">Message brokers</option>
                  <option value="external">External APIs</option>
                  <option value="infrastructure">Infrastructure</option>
                  <option value="unknown">Unknown</option>
                </select>
                <select
                  value={healthFilter}
                  onChange={(e) =>
                    setHealthFilter(e.target.value as 'all' | ArchitectureHealthStatus)
                  }
                  aria-label="Filter by health status"
                  className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="all">All health</option>
                  <option value="healthy">Healthy</option>
                  <option value="degraded">Degraded</option>
                  <option value="unhealthy">Critical</option>
                  <option value="unknown">No Data</option>
                </select>
                <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-[12px] text-ink-secondary cursor-pointer select-none hover:bg-surface-hover">
                  <input
                    type="checkbox"
                    checked={showInfra}
                    onChange={(e) => setShowInfra(e.target.checked)}
                    className="h-3.5 w-3.5 accent-accent cursor-pointer"
                  />
                  <span>Infrastructure</span>
                </label>
              </div>
              {mapData.cacheHit && (
                <span className="font-mono text-[11px] text-ink-muted">
                  cached snapshot · {formatTimestamp(mapData.generatedAt, timezone)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
              <div className="xl:col-span-2">
                <DependencyGraphCanvas
                  nodes={filteredGraph.nodes}
                  edges={filteredGraph.edges}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  impactHighlightedNodeIds={impactHighlights.nodeIds}
                  impactHighlightedEdgeKeys={impactHighlights.edgeKeys}
                  onSelectNode={handleSelectNode}
                  onSelectEdge={handleSelectEdge}
                />
              </div>

              {/* Inspector Side Panel */}
              <aside className="rounded-lg border border-line bg-surface p-4 space-y-4 min-h-[260px]">
                {detailLoading ? (
                  <div className="flex items-center gap-2 text-[12.5px] text-ink-muted py-6">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Loading details…</span>
                  </div>
                ) : serviceDetail ? (
                  <div className="space-y-4 text-[12.5px]">
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] uppercase text-ink-muted">
                          {serviceDetail.node.kind}
                          {serviceDetail.node.category ? ` · ${serviceDetail.node.category}` : ''}
                          {' · '}
                          {serviceDetail.node.origin}
                        </p>
                        <h3 className="text-[15px] font-semibold text-ink break-words">
                          {serviceDetail.node.displayName || serviceDetail.node.name}
                        </h3>
                        {serviceDetail.node.namespace && (
                          <p className="font-mono text-[11px] text-ink-muted">
                            ns: {serviceDetail.node.namespace}
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className={healthTextClass(serviceDetail.node.health)}>
                            {healthDisplayLabel(
                              serviceDetail.node.health,
                              serviceDetail.node.healthLabel,
                            )}
                          </span>
                          {serviceDetail.node.technology && (
                            <span className="font-mono text-[11px] text-ink-secondary">
                              · {serviceDetail.node.technology}
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant={impactMode ? 'primary' : 'secondary'}
                        onClick={() => setImpactMode((prev) => !prev)}
                      >
                        <GitFork className="h-3.5 w-3.5 mr-1" />
                        {impactMode ? 'Clear impact' : 'Impact'}
                      </Button>
                    </div>

                    {serviceDetail.node.dataQualityWarnings &&
                      serviceDetail.node.dataQualityWarnings.length > 0 && (
                        <div className="rounded-md border border-status-warn/40 bg-status-warn/5 p-2.5 space-y-1 text-[11.5px]">
                          <p className="font-semibold text-status-warn flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            Data quality warnings
                          </p>
                          <ul className="list-disc pl-4 space-y-0.5 text-ink-secondary">
                            {serviceDetail.node.dataQualityWarnings.map((w, idx) => (
                              <li key={idx}>{w}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                    <dl className="grid grid-cols-2 gap-2.5 font-mono text-[11.5px]">
                      <div>
                        <dt className="text-ink-muted font-sans">Requests / RPM</dt>
                        <dd className="text-ink tabular-nums">
                          {serviceDetail.node.requestCount} ({serviceDetail.node.throughputRpm}/m)
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Error rate</dt>
                        <dd
                          className={cn(
                            'tabular-nums',
                            serviceDetail.node.errorRate >= 3 ? 'text-status-err' : 'text-ink',
                          )}
                        >
                          {serviceDetail.node.errorRate}%
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Avg / P95</dt>
                        <dd className="text-ink tabular-nums">
                          {serviceDetail.node.avgLatencyMs ?? '—'} / {serviceDetail.node.p95LatencyMs ?? '—'}ms
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">P50 / P99</dt>
                        <dd className="text-ink tabular-nums">
                          {serviceDetail.node.p50LatencyMs ?? '—'} / {serviceDetail.node.p99LatencyMs ?? '—'}ms
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-ink-muted font-sans">Environments</dt>
                        <dd className="text-ink">{serviceDetail.node.environments.join(', ') || '—'}</dd>
                      </div>
                      {(serviceDetail.node.sdkLanguage ||
                        serviceDetail.node.runtime ||
                        (serviceDetail.node.frameworks?.length ?? 0) > 0) && (
                        <div className="col-span-2">
                          <dt className="text-ink-muted font-sans">Runtime / SDK</dt>
                          <dd className="text-ink-secondary">
                            {[
                              serviceDetail.node.sdkLanguage,
                              serviceDetail.node.runtime,
                              ...(serviceDetail.node.frameworks ?? []),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </dd>
                        </div>
                      )}
                      {(serviceDetail.node.versions?.length ?? 0) > 0 && (
                        <div>
                          <dt className="text-ink-muted font-sans">Versions</dt>
                          <dd className="text-ink-secondary break-all">
                            {serviceDetail.node.versions!.join(', ')}
                          </dd>
                        </div>
                      )}
                      {(serviceDetail.node.instanceCount ?? 0) > 0 && (
                        <div>
                          <dt className="text-ink-muted font-sans">Instances</dt>
                          <dd className="text-ink-secondary">
                            {serviceDetail.node.instanceCount}
                            {serviceDetail.node.instances && serviceDetail.node.instances.length > 0 && (
                              <span
                                className="block text-[10.5px] text-ink-muted truncate"
                                title={serviceDetail.node.instances.join(', ')}
                              >
                                {serviceDetail.node.instances.slice(0, 3).join(', ')}
                                {serviceDetail.node.instances.length > 3 ? '…' : ''}
                              </span>
                            )}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt className="text-ink-muted font-sans">First seen</dt>
                        <dd className="text-ink-secondary">
                          {serviceDetail.node.firstSeenAt
                            ? formatTimestamp(serviceDetail.node.firstSeenAt, timezone)
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Last seen</dt>
                        <dd className="text-ink-secondary">
                          {serviceDetail.node.lastSeenAt
                            ? formatTimestamp(serviceDetail.node.lastSeenAt, timezone)
                            : '—'}
                        </dd>
                      </div>
                    </dl>

                    {serviceDetail.node.infrastructure &&
                      serviceDetail.node.infrastructure.length > 0 && (
                        <div className="space-y-1.5 border-t border-line pt-3">
                          <p className="font-semibold text-ink">
                            Infrastructure ({serviceDetail.node.infrastructure.length})
                          </p>
                          <div className="space-y-1">
                            {serviceDetail.node.infrastructure.map((inf, idx) => (
                              <div
                                key={`${inf.category}-${inf.name}-${idx}`}
                                className="rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="flex items-center justify-between gap-2 font-mono">
                                  <span className="text-ink truncate">{inf.name}</span>
                                  <span className="text-ink-muted uppercase shrink-0">
                                    {inf.technology}
                                  </span>
                                </div>
                                <p className="text-ink-muted text-[10.5px] break-words">
                                  {inf.evidence}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Impact Analysis summary */}
                    <div className="rounded-md border border-line bg-canvas p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-ink">Impact analysis</span>
                        <span className="font-mono text-[11px] text-ink-muted">
                          blast radius: {serviceDetail.impact.blastRadiusScore}/100
                        </span>
                      </div>
                      <p className="text-[12px] text-ink-secondary">
                        {serviceDetail.impact.evidenceSummary}
                      </p>
                      {serviceDetail.impact.criticalPaths.length > 0 && (
                        <ul className="space-y-1 pt-1 font-mono text-[11px] text-ink-secondary">
                          {serviceDetail.impact.criticalPaths.slice(0, 3).map((path, idx) => (
                            <li key={idx}>{path.nodeNames.join(' → ')}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Dependencies */}
                    <div className="space-y-2">
                      <p className="font-semibold text-ink">
                        Incoming ({serviceDetail.incomingDependencies.length}) · Outgoing ({serviceDetail.outgoingDependencies.length})
                      </p>
                      <div className="space-y-1 max-h-[160px] overflow-y-auto">
                        {serviceDetail.incomingDependencies.map((e) => (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => handleSelectEdge(e.id)}
                            className="w-full text-left px-2 py-1.5 rounded border border-line hover:bg-surface-hover font-mono text-[11px] flex justify-between gap-2 cursor-pointer"
                            title={e.evidence || undefined}
                          >
                            <span className="truncate">
                              ← {e.sourceName}
                              {e.edgeKind && e.edgeKind !== 'sync' ? ` [${e.edgeKind}]` : ''}
                            </span>
                            <span className="text-ink-muted shrink-0">{e.errorRate}% err</span>
                          </button>
                        ))}
                        {serviceDetail.outgoingDependencies.map((e) => (
                          <button
                            key={e.id}
                            type="button"
                            onClick={() => handleSelectEdge(e.id)}
                            className="w-full text-left px-2 py-1.5 rounded border border-line hover:bg-surface-hover font-mono text-[11px] flex justify-between gap-2 cursor-pointer"
                            title={e.evidence || undefined}
                          >
                            <span className="truncate">
                              → {e.targetName}
                              {e.messagingDestination ? ` (${e.messagingDestination})` : ''}
                            </span>
                            <span className="text-ink-muted shrink-0">{e.avgLatencyMs}ms</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Related Traces & Flow jump */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className="font-semibold text-ink">Related traces</p>
                        {(serviceDetail.node.kind === 'service' ||
                          serviceDetail.node.kind === 'frontend' ||
                          serviceDetail.node.kind === 'api') && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate(
                                `/traces?serviceName=${encodeURIComponent(serviceDetail.node.name)}`,
                              )
                            }
                            className="text-[11.5px] text-accent hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            All <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      {serviceDetail.relatedTraces.length === 0 ? (
                        <p className="text-[12px] text-ink-muted">No traces linked.</p>
                      ) : (
                        <div className="space-y-1">
                          {serviceDetail.relatedTraces.slice(0, 4).map((t) => (
                            <div
                              key={t.traceId}
                              className="flex items-center justify-between gap-2 py-1 border-b border-line last:border-b-0 font-mono text-[11px]"
                            >
                              <button
                                type="button"
                                onClick={() => onNavigate(`/traces/${encodeURIComponent(t.traceId)}`)}
                                className="truncate text-ink hover:text-accent text-left cursor-pointer"
                              >
                                {t.httpMethod ? `${t.httpMethod} ` : ''}
                                {t.operationName}
                              </button>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={t.status === 'error' ? 'text-status-err' : 'text-ink-muted'}
                                >
                                  {t.duration}ms
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleInspectFlow(t.traceId)}
                                  className="text-accent hover:underline cursor-pointer"
                                  title="Open request flow"
                                >
                                  Flow
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Recent Errors */}
                    {serviceDetail.recentErrors && serviceDetail.recentErrors.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="font-semibold text-ink">
                          Recent errors ({serviceDetail.recentErrors.length})
                        </p>
                        <div className="space-y-1">
                          {serviceDetail.recentErrors.slice(0, 4).map((er) => (
                            <button
                              key={er.id}
                              type="button"
                              onClick={() => onNavigate(`/errors/${encodeURIComponent(er.id)}`)}
                              className="w-full text-left flex items-center justify-between gap-2 py-1 border-b border-line last:border-b-0 font-mono text-[11px] hover:text-accent cursor-pointer"
                            >
                              <span className="truncate text-status-err">
                                {er.name}: {er.message}
                              </span>
                              <span className="text-ink-muted shrink-0">
                                ×{er.occurrenceCount}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Related Issues (links directly to Phase 4 AI Investigation) */}
                    {serviceDetail.relatedIssues.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="font-semibold text-ink">Related issues (AI investigation)</p>
                        <div className="space-y-1">
                          {serviceDetail.relatedIssues.slice(0, 4).map((iss) => (
                            <button
                              key={iss.id}
                              type="button"
                              onClick={() => onNavigate(`/issues/${encodeURIComponent(iss.id)}`)}
                              className="w-full text-left flex items-center justify-between gap-2 py-1 border-b border-line last:border-b-0 hover:text-accent cursor-pointer"
                            >
                              <span className="truncate text-[12px] text-ink">{iss.title}</span>
                              <span className="font-mono text-[10.5px] text-ink-muted uppercase shrink-0">
                                {iss.severity}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : dependencyDetail ? (
                  <div className="space-y-4 text-[12.5px]">
                    <div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] uppercase text-ink-muted">
                          Dependency
                          {dependencyDetail.edge.edgeKind
                            ? ` · ${dependencyDetail.edge.edgeKind}`
                            : ''}
                          {' · '}
                          {dependencyDetail.edge.origin}
                        </p>
                        <h3 className="text-[14px] font-semibold text-ink break-words">
                          {dependencyDetail.edge.sourceName} → {dependencyDetail.edge.targetName}
                        </h3>
                        <p className={cn('mt-0.5', healthTextClass(dependencyDetail.edge.health))}>
                          {healthDisplayLabel(
                            dependencyDetail.edge.health,
                            dependencyDetail.edge.healthLabel,
                          )}
                        </p>
                      </div>
                      {!dependencyDetail.edge.id.startsWith('win:') && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleDeleteDependency(dependencyDetail.edge.id)}
                          title="Delete dependency record"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-status-err" />
                        </Button>
                      )}
                    </div>

                    <p className="text-[12px] text-ink-secondary">
                      {dependencyDetail.edge.evidence || dependencyDetail.evidenceExplanation}
                    </p>

                    <dl className="grid grid-cols-2 gap-2 font-mono text-[11.5px]">
                      <div>
                        <dt className="text-ink-muted font-sans">Calls / Errors</dt>
                        <dd className="text-ink">
                          {dependencyDetail.edge.callCount} / {dependencyDetail.edge.errorCount} ({dependencyDetail.edge.errorRate}%)
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Avg / Max</dt>
                        <dd className="text-ink">
                          {dependencyDetail.edge.avgLatencyMs} / {dependencyDetail.edge.maxLatencyMs}ms
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Timeouts / Conn</dt>
                        <dd className="text-ink">
                          {dependencyDetail.edge.timeoutCount} / {dependencyDetail.edge.connectionErrorCount}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Environment</dt>
                        <dd className="text-ink">{dependencyDetail.edge.environment}</dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Protocol</dt>
                        <dd className="text-ink">{dependencyDetail.edge.protocol || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted font-sans">Target tech</dt>
                        <dd className="text-ink">
                          {dependencyDetail.edge.targetTechnology ||
                            dependencyDetail.edge.targetCategory ||
                            '—'}
                        </dd>
                      </div>
                      {(dependencyDetail.edge.messagingSystem ||
                        dependencyDetail.edge.messagingDestination) && (
                        <div className="col-span-2">
                          <dt className="text-ink-muted font-sans">Messaging</dt>
                          <dd className="text-ink">
                            {[
                              dependencyDetail.edge.messagingSystem,
                              dependencyDetail.edge.messagingDestination,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {dependencyDetail.edge.lastErrorMessage && (
                      <div className="rounded border border-status-err/40 bg-status-err/5 p-2.5 font-mono text-[11px] text-status-err break-words">
                        {dependencyDetail.edge.lastErrorMessage}
                      </div>
                    )}

                    {dependencyDetail.relatedTraces.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-semibold text-ink">Sample traces</p>
                        {dependencyDetail.relatedTraces.slice(0, 4).map((t) => (
                          <div key={t.traceId} className="flex items-center justify-between gap-2 font-mono text-[11px] py-1 border-b border-line last:border-b-0">
                            <button
                              type="button"
                              onClick={() => onNavigate(`/traces/${encodeURIComponent(t.traceId)}`)}
                              className="truncate hover:text-accent cursor-pointer"
                            >
                              {t.operationName}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleInspectFlow(t.traceId)}
                              className="text-accent hover:underline shrink-0 cursor-pointer"
                            >
                              Flow
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {dependencyDetail.relatedErrors.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-semibold text-ink">Related errors</p>
                        {dependencyDetail.relatedErrors.slice(0, 4).map((er) => (
                          <button
                            key={er.id}
                            type="button"
                            onClick={() => onNavigate(`/errors/${encodeURIComponent(er.id)}`)}
                            className="w-full text-left font-mono text-[11px] py-1 border-b border-line last:border-b-0 truncate hover:text-accent cursor-pointer"
                          >
                            {er.name}: {er.message}
                          </button>
                        ))}
                      </div>
                    )}

                    {dependencyDetail.relatedIssues.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-semibold text-ink">Investigate with AI</p>
                        {dependencyDetail.relatedIssues.slice(0, 3).map((iss) => (
                          <button
                            key={iss.id}
                            type="button"
                            onClick={() => onNavigate(`/issues/${encodeURIComponent(iss.id)}`)}
                            className="w-full text-left flex items-center justify-between gap-2 py-1 text-[12px] hover:text-accent cursor-pointer"
                          >
                            <span className="truncate">{iss.title}</span>
                            <ArrowRight className="h-3 w-3 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-10 text-center space-y-1.5">
                    <Activity className="h-5 w-5 mx-auto text-ink-muted" />
                    <p className="text-[13px] font-medium text-ink">Select a node or connection</p>
                    <p className="text-[12px] text-ink-muted">
                      Inspect health metrics, impact blast radius, sample traces, errors, and linked AI investigations.
                    </p>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )
      ) : tab === 'compare' ? (
        <div className="space-y-4">
          {comparison && comparison.highlights.length > 0 && (
            <div className="rounded-lg border border-status-warn/40 bg-status-warn/5 p-3.5 space-y-1 text-[12.5px]">
              <p className="font-semibold text-ink flex items-center gap-1.5">
                <BarChart3 className="h-4 w-4 text-status-warn" />
                Notable performance differences
              </p>
              <ul className="list-disc pl-5 text-ink-secondary space-y-0.5">
                {comparison.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          )}

          {!comparison || comparison.services.length === 0 ? (
            <EmptyState
              title="No services available to compare"
              description="Send trace telemetry from one or more services to compare latency percentiles and throughput."
            />
          ) : (
            <div className="overflow-x-auto border border-line rounded-lg bg-surface">
              <table className="w-full text-left text-[12.5px]">
                <thead className="border-b border-line text-[11.5px] text-ink-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Service</th>
                    <th className="px-4 py-2.5 font-medium">Health</th>
                    <th className="px-4 py-2.5 font-medium text-right">Requests</th>
                    <th className="px-4 py-2.5 font-medium text-right">Throughput</th>
                    <th className="px-4 py-2.5 font-medium text-right">Error rate</th>
                    <th className="px-4 py-2.5 font-medium text-right">Avg</th>
                    <th className="px-4 py-2.5 font-medium text-right">P50</th>
                    <th className="px-4 py-2.5 font-medium text-right">P95</th>
                    <th className="px-4 py-2.5 font-medium text-right">P99</th>
                    <th className="px-4 py-2.5 font-medium text-right">Issues</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tabular-nums">
                  {comparison.services.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => {
                        setTab('map');
                        handleSelectNode(s.id);
                      }}
                      className="hover:bg-surface-hover/60 cursor-pointer"
                    >
                      <td className="px-4 py-2.5 font-sans font-medium text-ink">{s.name}</td>
                      <td className={cn('px-4 py-2.5 font-sans', healthTextClass(s.health))}>
                        {healthDisplayLabel(s.health)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-ink">{s.requestCount}</td>
                      <td className="px-4 py-2.5 text-right text-ink-secondary">{s.throughputRpm}/m</td>
                      <td
                        className={cn(
                          'px-4 py-2.5 text-right',
                          s.errorRate >= 3 ? 'text-status-err' : 'text-ink-secondary',
                        )}
                      >
                        {s.errorRate}%
                      </td>
                      <td className="px-4 py-2.5 text-right text-ink-secondary">{s.avgLatencyMs ?? '—'}ms</td>
                      <td className="px-4 py-2.5 text-right text-ink-secondary">{s.p50LatencyMs ?? '—'}ms</td>
                      <td className="px-4 py-2.5 text-right text-ink">
                        {s.p95LatencyMs ?? '—'}ms
                        {s.p95DeltaVsFastestMs !== null && s.p95DeltaVsFastestMs > 0 && (
                          <span className="ml-1 text-[10.5px] text-ink-muted">
                            (+{s.p95DeltaVsFastestMs})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right text-ink-secondary">{s.p99LatencyMs ?? '—'}ms</td>
                      <td className="px-4 py-2.5 text-right text-ink">{s.openIssueCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'failures' ? (
        <div className="space-y-6">
          {showManualForm && (
            <form
              onSubmit={(e) => void handleCreateManual(e)}
              className="rounded-lg border border-line bg-surface p-4 space-y-3"
            >
              <h3 className="text-[13.5px] font-semibold text-ink">
                Add manual dependency relationship
              </h3>
              <p className="text-[12px] text-ink-muted">
                Manual links appear with dashed connectors and are kept separate from telemetry-discovered edges.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  required
                  value={manualSourceName}
                  onChange={(e) => setManualSourceName(e.target.value)}
                  placeholder="Source name (e.g. api-gateway)"
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                />
                <select
                  value={manualSourceKind}
                  onChange={(e) => setManualSourceKind(e.target.value as DependencyNodeKind)}
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                >
                  <option value="service">service</option>
                  <option value="frontend">frontend</option>
                  <option value="api">api</option>
                </select>
                <input
                  required
                  value={manualTargetName}
                  onChange={(e) => setManualTargetName(e.target.value)}
                  placeholder="Target (e.g. api.stripe.com)"
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                />
                <select
                  value={manualTargetKind}
                  onChange={(e) => setManualTargetKind(e.target.value as DependencyNodeKind)}
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                >
                  <option value="service">service</option>
                  <option value="frontend">frontend</option>
                  <option value="api">api</option>
                  <option value="database">database</option>
                  <option value="cache">cache</option>
                  <option value="broker">broker</option>
                  <option value="external">external</option>
                  <option value="infrastructure">infrastructure</option>
                  <option value="unknown">unknown</option>
                </select>
                <input
                  required
                  value={manualEnv}
                  onChange={(e) => setManualEnv(e.target.value)}
                  placeholder="environment"
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  value={manualProtocol}
                  onChange={(e) => setManualProtocol(e.target.value)}
                  placeholder="Protocol (http, db, cache)"
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink"
                />
                <input
                  value={manualDesc}
                  onChange={(e) => setManualDesc(e.target.value)}
                  placeholder="Optional description"
                  className="h-8 rounded-md border border-line bg-canvas px-2.5 text-[12.5px] text-ink sm:col-span-2"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="primary" type="submit" disabled={creatingManual}>
                  {creatingManual && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                  Save dependency
                </Button>
                <Button size="sm" variant="secondary" type="button" onClick={() => setShowManualForm(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {/* Active Dependency Failure Detections */}
          <section className="space-y-2.5">
            <h3 className="text-[14px] font-semibold text-ink">
              Detected dependency failures ({mapData?.dependencyFailures.length ?? 0})
            </h3>
            {!mapData || mapData.dependencyFailures.length === 0 ? (
              <p className="text-[13px] text-ink-muted">
                No repeated dependency failures, timeouts, or connection outages detected in this window. Isolated single errors are not escalated as outages.
              </p>
            ) : (
              <div className="space-y-2.5">
                {mapData.dependencyFailures.map((f) => (
                  <div
                    key={f.dependencyId}
                    className="rounded-lg border border-status-err/35 bg-status-err/5 p-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 text-[12.5px]"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-status-err shrink-0" />
                        <span className="font-semibold text-ink">
                          {f.sourceName} → {f.targetName}
                        </span>
                        <span className="font-mono text-[11px] uppercase text-status-err">
                          {f.severity} · {f.failureType.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-ink-secondary">{f.evidence}</p>
                      {f.lastErrorMessage && (
                        <p className="font-mono text-[11px] text-ink-muted truncate">
                          {f.lastErrorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setTab('map');
                          handleSelectEdge(f.dependencyId);
                        }}
                      >
                        Investigate
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* All edges table (discovered vs manual) */}
          <section className="space-y-2.5 border-t border-line pt-5">
            <h3 className="text-[14px] font-semibold text-ink">
              All dependencies ({mapData?.edges.length ?? 0})
            </h3>
            {!mapData || mapData.edges.length === 0 ? (
              <p className="text-[13px] text-ink-muted">No dependencies recorded.</p>
            ) : (
              <div className="overflow-x-auto border border-line rounded-lg bg-surface">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-line text-[11.5px] text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Connection</th>
                      <th className="px-4 py-2.5 font-medium">Origin</th>
                      <th className="px-4 py-2.5 font-medium">Environment</th>
                      <th className="px-4 py-2.5 font-medium text-right">Calls</th>
                      <th className="px-4 py-2.5 font-medium text-right">Error rate</th>
                      <th className="px-4 py-2.5 font-medium text-right">Avg latency</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {mapData.edges.map((e) => (
                      <tr key={e.id} className="hover:bg-surface-hover/50">
                        <td className="px-4 py-2.5 font-mono text-ink">
                          {e.sourceName} → {e.targetName}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11.5px] text-ink-secondary capitalize">
                          {e.origin}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11.5px] text-ink-muted">
                          {e.environment}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink">
                          {e.callCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                          {e.errorRate}%
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                          {e.avgLatencyMs}ms
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setTab('map');
                                handleSelectEdge(e.id);
                              }}
                              className="text-[12px] text-accent hover:underline cursor-pointer"
                            >
                              Inspect
                            </button>
                            {!e.id.startsWith('win:') && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteDependency(e.id)}
                                className="text-[12px] text-status-err hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Request Flow tab */
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleInspectFlow(flowTraceId);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              type="text"
              value={flowTraceId}
              onChange={(e) => setFlowTraceId(e.target.value)}
              placeholder="Enter trace ID to visualize request journey across services…"
              className="h-8 flex-1 min-w-[260px] rounded-md border border-line bg-surface px-3 font-mono text-[12.5px] text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            <Button size="sm" variant="primary" type="submit" disabled={flowLoading || !flowTraceId.trim()}>
              {flowLoading && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
              Load flow
            </Button>
          </form>

          {flowError && <ErrorBanner message={flowError} />}

          {!flowData && !flowLoading ? (
            <EmptyState
              icon={<ShieldAlert className="h-5 w-5" />}
              title="Inspect a cross-service request journey"
              description="Enter a trace ID above or click 'Flow' on any trace inside a service node inspector."
            />
          ) : flowData ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-ink-muted border-b border-line pb-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-ink font-semibold">{flowData.traceId}</span>
                  <span>services: {flowData.servicesVisited.join(' → ')}</span>
                  <span>total: {flowData.totalDurationMs}ms</span>
                  <span>slow spans: {flowData.slowSpanCount}</span>
                  <span className={flowData.failingDependencyCount > 0 ? 'text-status-err' : ''}>
                    failing deps: {flowData.failingDependencyCount}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(`/traces/${encodeURIComponent(flowData.traceId)}`)}
                  className="text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Open Trace Details <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              <div className="divide-y divide-line border border-line rounded-lg bg-surface">
                {flowData.spans.map((sp) => (
                  <div
                    key={sp.spanId}
                    className={cn(
                      'px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[12.5px]',
                      sp.isFailingDependency && 'bg-status-err/5',
                    )}
                    style={{ paddingLeft: `${16 + Math.min(sp.depth, 6) * 20}px` }}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono text-[11px] uppercase text-ink-muted">
                          {sp.serviceName}
                        </span>
                        <span className="font-medium text-ink">{sp.operationName}</span>
                        {sp.dependencyTarget && (
                          <span className="font-mono text-[11px] text-accent">
                            → {sp.dependencyTarget}
                          </span>
                        )}
                        {sp.isSlow && (
                          <span className="font-mono text-[10.5px] text-status-warn">slow</span>
                        )}
                        {sp.isFailingDependency && (
                          <span className="font-mono text-[10.5px] text-status-err">failing dep</span>
                        )}
                      </div>
                      {sp.errorMessage && (
                        <p className="font-mono text-[11px] text-status-err truncate">
                          {sp.errorName ? `${sp.errorName}: ` : ''}
                          {sp.errorMessage}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11.5px] shrink-0 tabular-nums">
                      <span className="text-ink-muted">+{sp.startOffsetMs}ms</span>
                      <span className={sp.status === 'error' ? 'text-status-err' : 'text-ink'}>
                        {sp.durationMs}ms
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
