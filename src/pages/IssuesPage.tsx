import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  issuesApi,
  type BackendDetectionRule,
  type BackendIssue,
  type DetectionRuleType,
  type DetectionThresholds,
  type IssueCategory,
  type IssueSeverity,
  type IssueStatus,
  type IssueType,
  type PaginatedIssuesResponse,
} from '../services/apiClient';
import type { Project, ToastMessage } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface IssuesPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment: string;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: ToastMessage['tone']) => void;
  onNavigate: (path: string) => void;
}

type ViewTab = 'issues' | 'rules';
type StatusTab = 'all' | IssueStatus;

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  application_error: 'Application Error',
  database_error: 'Database Error',
  network_error: 'Network Error',
  authentication_error: 'Authentication Error',
  performance_issue: 'Performance Issue',
  configuration_error: 'Configuration Error',
  external_api_error: 'External API Error',
  unknown: 'Unknown',
};

const TYPE_LABELS: Record<IssueType, string> = {
  error: 'Error',
  anomaly: 'Anomaly',
  spike: 'Spike',
  regression: 'Regression',
  warning: 'Warning',
};

const RULE_TYPE_LABELS: Record<DetectionRuleType, string> = {
  error_classification: 'Error Classification',
  error_spike: 'Error Spike',
  latency_anomaly: 'Latency Anomaly',
  error_rate_anomaly: 'Error Rate Anomaly',
  volume_anomaly: 'Volume Anomaly',
  db_degradation: 'Database Degradation',
  regression: 'Regression',
  smart_warning: 'Smart Warning',
};

function severityText(severity: IssueSeverity): string {
  if (severity === 'critical') return 'text-status-err font-semibold';
  if (severity === 'high') return 'text-status-err font-medium';
  if (severity === 'medium') return 'text-status-warn font-medium';
  return 'text-ink-muted';
}

function statusMeta(status: IssueStatus): { label: string; text: string } {
  switch (status) {
    case 'investigating':
      return { label: 'Investigating', text: 'text-accent' };
    case 'resolved':
      return { label: 'Resolved', text: 'text-status-ok' };
    case 'ignored':
      return { label: 'Ignored', text: 'text-ink-muted' };
    default:
      return { label: 'Open', text: 'text-status-err' };
  }
}

export function IssuesPage({
  isAuthenticated,
  activeProject,
  activeEnvironment,
  timezone,
  onNotify,
  onNavigate,
}: IssuesPageProps) {
  const [viewTab, setViewTab] = useState<ViewTab>('issues');

  // Issues list state
  const [items, setItems] = useState<BackendIssue[]>([]);
  const [summary, setSummary] = useState<PaginatedIssuesResponse['summary']>({
    open: 0,
    investigating: 0,
    resolved: 0,
    ignored: 0,
    openCritical: 0,
    openHigh: 0,
    openMedium: 0,
    openLow: 0,
  });
  const [services, setServices] = useState<string[]>([]);
  const [environments, setEnvironments] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  // Filters
  const [statusTab, setStatusTab] = useState<StatusTab>('open');
  const [severityFilter, setSeverityFilter] = useState<'' | IssueSeverity>('');
  const [categoryFilter, setCategoryFilter] = useState<'' | IssueCategory>('');
  const [typeFilter, setTypeFilter] = useState<'' | IssueType>('');
  const [serviceFilter, setServiceFilter] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<
    'priorityScore' | 'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount'
  >('priorityScore');

  // Rules state
  const [rules, setRules] = useState<BackendDetectionRule[]>([]);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<BackendDetectionRule | null>(null);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleForm, setRuleForm] = useState<{
    name: string;
    description: string;
    ruleType: DetectionRuleType;
    environment: string;
    serviceName: string;
    evaluationWindowMinutes: string;
    baselineWindowMinutes: string;
    evaluationIntervalMinutes: string;
    cooldownMinutes: string;
    errorRatePercent: string;
    latencyThresholdMs: string;
    latencyMultiplier: string;
    spikeMultiplier: string;
    minSampleCount: string;
    minErrorCount: string;
    volumeChangePercent: string;
  }>({
    name: '',
    description: '',
    ruleType: 'latency_anomaly',
    environment: '',
    serviceName: '',
    evaluationWindowMinutes: '15',
    baselineWindowMinutes: '360',
    evaluationIntervalMinutes: '5',
    cooldownMinutes: '30',
    errorRatePercent: '',
    latencyThresholdMs: '',
    latencyMultiplier: '',
    spikeMultiplier: '',
    minSampleCount: '',
    minErrorCount: '',
    volumeChangePercent: '',
  });

  useEffect(() => {
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setPage(1);
  }, [activeEnvironment, activeProject?.id]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadIssues = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setItems([]);
      setTotal(0);
      setTotalPages(1);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await issuesApi.list({
        projectId: activeProject.id,
        page,
        limit: 20,
        status: statusTab === 'all' ? undefined : statusTab,
        severity: severityFilter || undefined,
        category: categoryFilter || undefined,
        issueType: typeFilter || undefined,
        serviceName: serviceFilter || undefined,
        environment: envFilter || undefined,
        search: searchQuery || undefined,
        sortBy,
        sortOrder: 'desc',
      });
      setItems(res.items);
      setSummary(res.summary);
      setTotal(res.meta.total);
      setTotalPages(res.meta.totalPages);
      setServices(res.facets.services);
      setEnvironments(res.facets.environments);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load detected issues.');
    } finally {
      setLoading(false);
    }
  }, [
    isAuthenticated,
    activeProject,
    page,
    statusTab,
    severityFilter,
    categoryFilter,
    typeFilter,
    serviceFilter,
    envFilter,
    searchQuery,
    sortBy,
  ]);

  const loadRules = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setRules([]);
      return;
    }
    setRulesLoading(true);
    setRuleError(null);
    try {
      const data = await issuesApi.listRules(activeProject.id);
      setRules(data);
    } catch (err) {
      setRuleError(err instanceof ApiClientError ? err.message : 'Unable to load detection rules.');
    } finally {
      setRulesLoading(false);
    }
  }, [isAuthenticated, activeProject]);

  useEffect(() => {
    if (viewTab === 'issues') {
      void loadIssues();
    } else {
      void loadRules();
    }
  }, [viewTab, loadIssues, loadRules]);

  const handleRunDetection = async () => {
    if (!activeProject) return;
    setDetecting(true);
    try {
      const res = await issuesApi.detect(activeProject.id, {
        force: true,
        environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
      });
      onNotify(
        'Detection completed',
        `Evaluated ${res.evaluatedRules} rule(s): ${res.issuesCreated} created, ${res.issuesUpdated} updated, ${res.issuesReopened} reopened.`,
        'success',
      );
      await loadIssues();
      if (viewTab === 'rules') await loadRules();
    } catch (err) {
      onNotify(
        'Detection failed',
        err instanceof ApiClientError ? err.message : 'Unable to run detection.',
        'error',
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleQuickStatus = async (issue: BackendIssue, nextStatus: IssueStatus) => {
    if (!activeProject) return;
    setMutatingId(issue.id);
    try {
      await issuesApi.updateStatus(activeProject.id, issue.id, nextStatus);
      await loadIssues();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update issue status.');
    } finally {
      setMutatingId(null);
    }
  };

  const handleToggleRule = async (rule: BackendDetectionRule) => {
    if (!activeProject) return;
    try {
      const updated = await issuesApi.updateRule(rule.id, {
        projectId: activeProject.id,
        enabled: !rule.enabled,
      });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
    } catch (err) {
      setRuleError(err instanceof ApiClientError ? err.message : 'Failed to update rule.');
    }
  };

  const openCreateRuleModal = () => {
    setEditingRule(null);
    setRuleForm({
      name: '',
      description: '',
      ruleType: 'latency_anomaly',
      environment: '',
      serviceName: '',
      evaluationWindowMinutes: '15',
      baselineWindowMinutes: '360',
      evaluationIntervalMinutes: '5',
      cooldownMinutes: '30',
      errorRatePercent: '',
      latencyThresholdMs: '400',
      latencyMultiplier: '2',
      spikeMultiplier: '',
      minSampleCount: '10',
      minErrorCount: '',
      volumeChangePercent: '',
    });
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: BackendDetectionRule) => {
    setEditingRule(rule);
    const t = rule.thresholds ?? {};
    setRuleForm({
      name: rule.name,
      description: rule.description,
      ruleType: rule.ruleType,
      environment: rule.environment ?? '',
      serviceName: rule.serviceName ?? '',
      evaluationWindowMinutes: String(rule.evaluationWindowMinutes),
      baselineWindowMinutes: String(rule.baselineWindowMinutes),
      evaluationIntervalMinutes: String(rule.evaluationIntervalMinutes),
      cooldownMinutes: String(rule.cooldownMinutes),
      errorRatePercent: t.errorRatePercent !== undefined ? String(t.errorRatePercent) : '',
      latencyThresholdMs: t.latencyThresholdMs !== undefined ? String(t.latencyThresholdMs) : '',
      latencyMultiplier: t.latencyMultiplier !== undefined ? String(t.latencyMultiplier) : '',
      spikeMultiplier: t.spikeMultiplier !== undefined ? String(t.spikeMultiplier) : '',
      minSampleCount: t.minSampleCount !== undefined ? String(t.minSampleCount) : '',
      minErrorCount: t.minErrorCount !== undefined ? String(t.minErrorCount) : '',
      volumeChangePercent: t.volumeChangePercent !== undefined ? String(t.volumeChangePercent) : '',
    });
    setRuleModalOpen(true);
  };

  const handleSaveRule = async () => {
    if (!activeProject || !ruleForm.name.trim()) return;
    setSavingRule(true);
    setRuleError(null);
    const num = (v: string): number | undefined => {
      const trimmed = v.trim();
      if (!trimmed) return undefined;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    const thresholds: DetectionThresholds = {};
    if (num(ruleForm.errorRatePercent) !== undefined) thresholds.errorRatePercent = num(ruleForm.errorRatePercent);
    if (num(ruleForm.latencyThresholdMs) !== undefined) thresholds.latencyThresholdMs = num(ruleForm.latencyThresholdMs);
    if (num(ruleForm.latencyMultiplier) !== undefined) thresholds.latencyMultiplier = num(ruleForm.latencyMultiplier);
    if (num(ruleForm.spikeMultiplier) !== undefined) thresholds.spikeMultiplier = num(ruleForm.spikeMultiplier);
    if (num(ruleForm.minSampleCount) !== undefined) thresholds.minSampleCount = num(ruleForm.minSampleCount);
    if (num(ruleForm.minErrorCount) !== undefined) thresholds.minErrorCount = num(ruleForm.minErrorCount);
    if (num(ruleForm.volumeChangePercent) !== undefined) thresholds.volumeChangePercent = num(ruleForm.volumeChangePercent);

    try {
      if (editingRule) {
        const updated = await issuesApi.updateRule(editingRule.id, {
          projectId: activeProject.id,
          name: ruleForm.name.trim(),
          description: ruleForm.description.trim(),
          environment: ruleForm.environment.trim() || null,
          serviceName: ruleForm.serviceName.trim() || null,
          evaluationWindowMinutes: num(ruleForm.evaluationWindowMinutes),
          baselineWindowMinutes: num(ruleForm.baselineWindowMinutes),
          evaluationIntervalMinutes: num(ruleForm.evaluationIntervalMinutes),
          cooldownMinutes: num(ruleForm.cooldownMinutes),
          thresholds,
        });
        setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        onNotify('Rule updated', `${updated.name} saved.`, 'success');
      } else {
        const created = await issuesApi.createRule({
          projectId: activeProject.id,
          name: ruleForm.name.trim(),
          description: ruleForm.description.trim(),
          ruleType: ruleForm.ruleType,
          environment: ruleForm.environment.trim() || null,
          serviceName: ruleForm.serviceName.trim() || null,
          evaluationWindowMinutes: num(ruleForm.evaluationWindowMinutes) ?? 15,
          baselineWindowMinutes: num(ruleForm.baselineWindowMinutes) ?? 360,
          evaluationIntervalMinutes: num(ruleForm.evaluationIntervalMinutes) ?? 5,
          cooldownMinutes: num(ruleForm.cooldownMinutes) ?? 30,
          thresholds,
        });
        setRules((prev) => [...prev, created]);
        onNotify('Rule created', `${created.name} is now enabled.`, 'success');
      }
      setRuleModalOpen(false);
    } catch (err) {
      setRuleError(err instanceof ApiClientError ? err.message : 'Unable to save rule.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (rule: BackendDetectionRule) => {
    if (!activeProject) return;
    try {
      await issuesApi.deleteRule(activeProject.id, rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      onNotify('Rule deleted', `${rule.name} removed.`);
    } catch (err) {
      setRuleError(err instanceof ApiClientError ? err.message : 'Failed to delete rule.');
    }
  };

  const hasFilters =
    searchInput !== '' ||
    severityFilter !== '' ||
    categoryFilter !== '' ||
    typeFilter !== '' ||
    serviceFilter !== '' ||
    envFilter !== (activeEnvironment === 'all' ? '' : activeEnvironment) ||
    sortBy !== 'priorityScore';

  const resetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setSeverityFilter('');
    setCategoryFilter('');
    setTypeFilter('');
    setServiceFilter('');
    setEnvFilter(activeEnvironment === 'all' ? '' : activeEnvironment);
    setSortBy('priorityScore');
    setPage(1);
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Issues"
          description="Deterministic issue detection for errors, spikes, anomalies, regressions, and early warnings."
        />
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5" />}
          title="Sign in to view detected issues"
          description="Issue detection runs strictly on real telemetry ingested into your authenticated project."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Issues"
        description="Automated, baseline-aware issue detection derived from traces, logs, errors, and database/external spans."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs
              ariaLabel="Issues view switcher"
              size="sm"
              value={viewTab}
              onChange={(id) => setViewTab(id as ViewTab)}
              options={[
                { id: 'issues', label: 'Detected issues' },
                { id: 'rules', label: 'Detection rules' },
              ]}
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!activeProject || detecting}
              onClick={() => void handleRunDetection()}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{detecting ? 'Running…' : 'Run detection'}</span>
            </Button>
          </div>
        }
      />

      {!activeProject ? (
        <EmptyState
          title="No project selected"
          description="Create or select a project to run intelligent issue detection."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/projects')}>
              Open Projects
            </Button>
          }
        />
      ) : viewTab === 'issues' ? (
        <div className="space-y-5">
          {/* Flat severity summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 border border-line rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-line bg-surface">
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Open critical</p>
              <p className={cn('mt-1 font-mono text-[20px] tabular-nums', summary.openCritical > 0 ? 'text-status-err font-semibold' : 'text-ink')}>
                {summary.openCritical}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Open high</p>
              <p className={cn('mt-1 font-mono text-[20px] tabular-nums', summary.openHigh > 0 ? 'text-status-err' : 'text-ink')}>
                {summary.openHigh}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Investigating</p>
              <p className="mt-1 font-mono text-[20px] tabular-nums text-accent">
                {summary.investigating}
              </p>
            </div>
            <div className="px-4 py-3">
              <p className="text-[12px] text-ink-muted">Resolved</p>
              <p className="mt-1 font-mono text-[20px] tabular-nums text-status-ok">
                {summary.resolved}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedTabs
                ariaLabel="Filter issues by status"
                size="sm"
                value={statusTab}
                onChange={(id) => {
                  setStatusTab(id as StatusTab);
                  setPage(1);
                }}
                options={[
                  { id: 'open', label: `Open (${summary.open})` },
                  { id: 'investigating', label: `Investigating (${summary.investigating})` },
                  { id: 'resolved', label: `Resolved (${summary.resolved})` },
                  { id: 'ignored', label: `Ignored (${summary.ignored})` },
                  { id: 'all', label: 'All' },
                ]}
              />
            </div>

            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search title, summary, endpoint, or service..."
                  aria-label="Search issues"
                  className="h-8.5 w-full rounded-md border border-line bg-surface pl-8.5 pr-3 text-[13px] text-ink placeholder:text-ink-muted hover:border-line-strong focus:border-accent focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={severityFilter}
                  onChange={(e) => {
                    setSeverityFilter(e.target.value as '' | IssueSeverity);
                    setPage(1);
                  }}
                  aria-label="Filter by severity"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="">All severities</option>
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value as '' | IssueCategory);
                    setPage(1);
                  }}
                  aria-label="Filter by category"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="">All categories</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>

                <select
                  value={typeFilter}
                  onChange={(e) => {
                    setTypeFilter(e.target.value as '' | IssueType);
                    setPage(1);
                  }}
                  aria-label="Filter by issue type"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="">All types</option>
                  {Object.entries(TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>

                <select
                  value={serviceFilter}
                  onChange={(e) => {
                    setServiceFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by service"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer max-w-[160px]"
                >
                  <option value="">All services</option>
                  {services.map((svc) => (
                    <option key={svc} value={svc}>
                      {svc}
                    </option>
                  ))}
                </select>

                <select
                  value={envFilter}
                  onChange={(e) => {
                    setEnvFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by environment"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="">All environments</option>
                  {Array.from(new Set(['production', 'staging', 'development', ...environments])).map(
                    (env) => (
                      <option key={env} value={env}>
                        {env}
                      </option>
                    ),
                  )}
                </select>

                <select
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as typeof sortBy);
                    setPage(1);
                  }}
                  aria-label="Sort issues"
                  className="h-8.5 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink hover:border-line-strong focus:border-accent focus:outline-none cursor-pointer"
                >
                  <option value="priorityScore">Sort: Priority</option>
                  <option value="lastSeenAt">Sort: Latest</option>
                  <option value="occurrenceCount">Sort: Occurrences</option>
                  <option value="firstSeenAt">Sort: First seen</option>
                </select>

                {hasFilters && (
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    <X className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </Button>
                )}
              </div>
            </div>
          </div>

          {error && <ErrorBanner message={error} onRetry={() => void loadIssues()} />}

          {loading ? (
            <div className="border-t border-b border-line">
              <SkeletonRows rows={6} columns={6} />
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5 text-status-ok" />}
              title="No matching issues"
              description="Click Run detection to evaluate your latest telemetry against active rules and historical baselines."
              action={
                <Button variant="secondary" size="sm" onClick={() => void handleRunDetection()}>
                  <Play className="h-3.5 w-3.5" />
                  <span>Run detection now</span>
                </Button>
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto border-t border-b border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                      <th className="py-2.5 pr-4 font-medium">Issue</th>
                      <th className="py-2.5 px-3 font-medium">Severity</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Count</th>
                      <th className="py-2.5 px-3 font-medium hidden lg:table-cell">Env / Service</th>
                      <th className="py-2.5 px-3 font-medium hidden md:table-cell">Last seen</th>
                      <th className="py-2.5 pl-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {items.map((issue) => {
                      const st = statusMeta(issue.status);
                      const busy = mutatingId === issue.id;
                      return (
                        <tr
                          key={issue.id}
                          onClick={() => onNavigate(`/issues/${encodeURIComponent(issue.id)}`)}
                          tabIndex={0}
                          role="link"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onNavigate(`/issues/${encodeURIComponent(issue.id)}`);
                            }
                          }}
                          className="group hover:bg-surface transition-colors cursor-pointer"
                        >
                          <td className="py-3.5 pr-4 max-w-[420px] min-w-[240px]">
                            <p className="text-[13.5px] font-medium text-ink group-hover:text-accent transition-colors truncate">
                              {issue.title}
                            </p>
                            <p className="mt-1 text-[12.5px] text-ink-secondary truncate">
                              {issue.summary}
                            </p>
                            <p className="mt-1 font-mono text-[11.5px] text-ink-muted">
                              {TYPE_LABELS[issue.issueType]} · {CATEGORY_LABELS[issue.category]}
                              {issue.evidence.changePercent !== null
                                ? ` · ${issue.evidence.changePercent > 0 ? '+' : ''}${issue.evidence.changePercent}% vs baseline`
                                : ''}
                            </p>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span className={cn('text-[12.5px] capitalize', severityText(issue.severity))}>
                              {issue.severity}
                            </span>
                            <span className="ml-1.5 font-mono text-[11.5px] tabular-nums text-ink-muted">
                              {issue.priorityScore}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 whitespace-nowrap">
                            <span className={cn('text-[12.5px] font-medium', st.text)}>
                              {st.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-[13px] tabular-nums text-ink whitespace-nowrap">
                            {issue.occurrenceCount.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-3 font-mono text-[12px] text-ink-secondary whitespace-nowrap hidden lg:table-cell">
                            {issue.environment}
                            {issue.serviceName ? ` / ${issue.serviceName}` : ''}
                          </td>
                          <td className="py-3.5 px-3 font-mono text-[12px] text-ink-muted tabular-nums whitespace-nowrap hidden md:table-cell">
                            {formatTimestamp(issue.lastSeenAt, timezone)}
                          </td>
                          <td
                            className="py-3.5 pl-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-0.5">
                              {issue.status !== 'resolved' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  title="Mark resolved"
                                  aria-label="Mark resolved"
                                  onClick={() => void handleQuickStatus(issue, 'resolved')}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 text-ink-muted hover:text-status-ok" />
                                </Button>
                              )}
                              {issue.status !== 'ignored' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  title="Ignore issue"
                                  aria-label="Ignore issue"
                                  onClick={() => void handleQuickStatus(issue, 'ignored')}
                                >
                                  <EyeOff className="h-3.5 w-3.5 text-ink-muted hover:text-ink" />
                                </Button>
                              )}
                              {issue.status !== 'open' && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  title="Reopen issue"
                                  aria-label="Reopen issue"
                                  onClick={() => void handleQuickStatus(issue, 'open')}
                                >
                                  <RotateCcw className="h-3.5 w-3.5 text-ink-muted hover:text-accent" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-[12.5px] text-ink-muted">
                <span className="tabular-nums">
                  {total} {total === 1 ? 'issue' : 'issues'}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </Button>
                  <span className="font-mono tabular-nums px-1">
                    {page} / {totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-[13px] text-ink-secondary">
              Configure evaluation windows, baseline lookbacks, thresholds, intervals, and alert cooldowns. Each rule runs under a concurrency lock.
            </p>
            <Button variant="secondary" size="sm" onClick={openCreateRuleModal}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add rule</span>
            </Button>
          </div>

          {ruleError && <ErrorBanner message={ruleError} onRetry={() => void loadRules()} />}

          {rulesLoading ? (
            <div className="border-t border-b border-line">
              <SkeletonRows rows={6} columns={5} />
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-b border-line">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                    <th className="py-2.5 pr-4 font-medium">Rule</th>
                    <th className="py-2.5 px-3 font-medium">Scope</th>
                    <th className="py-2.5 px-3 font-medium">Windows</th>
                    <th className="py-2.5 px-3 font-medium hidden md:table-cell">Last evaluated</th>
                    <th className="py-2.5 px-3 font-medium">Enabled</th>
                    <th className="py-2.5 pl-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-surface/60 transition-colors">
                      <td className="py-3.5 pr-4 max-w-[360px]">
                        <p className="text-[13.5px] font-medium text-ink">{rule.name}</p>
                        <p className="mt-0.5 text-[12px] text-ink-muted">
                          {RULE_TYPE_LABELS[rule.ruleType]}
                        </p>
                        {rule.description && (
                          <p className="mt-1 text-[12px] text-ink-secondary line-clamp-2">
                            {rule.description}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-3 font-mono text-[12px] text-ink-secondary whitespace-nowrap">
                        {rule.environment ?? 'all envs'}
                        {rule.serviceName ? ` / ${rule.serviceName}` : ''}
                      </td>
                      <td className="py-3.5 px-3 font-mono text-[12px] text-ink-secondary whitespace-nowrap tabular-nums">
                        {rule.evaluationWindowMinutes}m / {rule.baselineWindowMinutes}m base
                        <div className="text-ink-muted">
                          every {rule.evaluationIntervalMinutes}m · {rule.cooldownMinutes}m cd
                        </div>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-[12px] text-ink-muted tabular-nums whitespace-nowrap hidden md:table-cell">
                        {rule.lastEvaluatedAt
                          ? formatTimestamp(rule.lastEvaluatedAt, timezone)
                          : 'Never'}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleRule(rule)}
                          className={cn(
                            'text-[12.5px] font-medium cursor-pointer hover:underline',
                            rule.enabled ? 'text-status-ok' : 'text-ink-muted',
                          )}
                        >
                          {rule.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      </td>
                      <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Edit rule"
                            onClick={() => openEditRuleModal(rule)}
                          >
                            <Pencil className="h-3.5 w-3.5 text-ink-muted hover:text-ink" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Delete rule"
                            onClick={() => void handleDeleteRule(rule)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-ink-muted hover:text-status-err" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRule ? 'Edit detection rule' : 'Create detection rule'}
        description="Customize evaluation windows, baselines, thresholds, and duplicate-suppression cooldowns."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[12px] text-ink-muted">Rule name</span>
              <input
                type="text"
                value={ruleForm.name}
                onChange={(e) => setRuleForm((p) => ({ ...p, name: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            {!editingRule && (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[12px] text-ink-muted">Rule type</span>
                <select
                  value={ruleForm.ruleType}
                  onChange={(e) =>
                    setRuleForm((p) => ({ ...p, ruleType: e.target.value as DetectionRuleType }))
                  }
                  className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                >
                  {Object.entries(RULE_TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Environment (blank = all)</span>
              <input
                type="text"
                placeholder="production"
                value={ruleForm.environment}
                onChange={(e) => setRuleForm((p) => ({ ...p, environment: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Service (blank = all)</span>
              <input
                type="text"
                placeholder="orders-api"
                value={ruleForm.serviceName}
                onChange={(e) => setRuleForm((p) => ({ ...p, serviceName: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Evaluation window (min)</span>
              <input
                type="number"
                min={1}
                max={1440}
                value={ruleForm.evaluationWindowMinutes}
                onChange={(e) =>
                  setRuleForm((p) => ({ ...p, evaluationWindowMinutes: e.target.value }))
                }
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Baseline window (min)</span>
              <input
                type="number"
                min={15}
                max={10080}
                value={ruleForm.baselineWindowMinutes}
                onChange={(e) =>
                  setRuleForm((p) => ({ ...p, baselineWindowMinutes: e.target.value }))
                }
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Interval (min)</span>
              <input
                type="number"
                min={1}
                max={1440}
                value={ruleForm.evaluationIntervalMinutes}
                onChange={(e) =>
                  setRuleForm((p) => ({ ...p, evaluationIntervalMinutes: e.target.value }))
                }
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Cooldown (min)</span>
              <input
                type="number"
                min={0}
                max={1440}
                value={ruleForm.cooldownMinutes}
                onChange={(e) => setRuleForm((p) => ({ ...p, cooldownMinutes: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Latency threshold (ms)</span>
              <input
                type="number"
                value={ruleForm.latencyThresholdMs}
                onChange={(e) =>
                  setRuleForm((p) => ({ ...p, latencyThresholdMs: e.target.value }))
                }
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Error rate (%)</span>
              <input
                type="number"
                step="0.1"
                value={ruleForm.errorRatePercent}
                onChange={(e) => setRuleForm((p) => ({ ...p, errorRatePercent: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Min sample count</span>
              <input
                type="number"
                value={ruleForm.minSampleCount}
                onChange={(e) => setRuleForm((p) => ({ ...p, minSampleCount: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-muted">Spike multiplier</span>
              <input
                type="number"
                step="0.1"
                value={ruleForm.spikeMultiplier}
                onChange={(e) => setRuleForm((p) => ({ ...p, spikeMultiplier: e.target.value }))}
                className="h-9 w-full rounded-md border border-line bg-canvas px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setRuleModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={savingRule || !ruleForm.name.trim()}
              onClick={() => void handleSaveRule()}
            >
              {savingRule ? 'Saving…' : 'Save rule'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
