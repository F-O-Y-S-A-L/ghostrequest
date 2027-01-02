import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Siren,
  Trash2,
  VolumeX,
  Webhook,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select, Textarea } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import {
  ApiClientError,
  alertsApi,
  incidentsApi,
  integrationsApi,
  notificationsApi,
  type AlertConditionType,
  type AlertEventStatus,
  type AlertPriorityLevel,
  type AlertRulePreviewResponse,
  type AlertSeverity,
  type BackendAlertEvent,
  type BackendAlertRule,
  type BackendNotification,
  type IntegrationChannel,
  type NotificationDeliveryStats,
  type NotificationIntegrationView,
  type NotificationPreferenceResponse,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface AlertsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment?: string;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

type AlertsTab = 'events' | 'rules' | 'escalation' | 'integrations' | 'inbox' | 'preferences';

const CONDITION_LABELS: Record<AlertConditionType, string> = {
  error_rate: 'Error rate (%)',
  error_count: 'Error count',
  p95_latency: 'p95 latency (ms)',
  request_volume: 'Request volume',
  issue_severity: 'Issue severity count',
  dependency_failure: 'Dependency failure rate (%)',
  service_failure: 'Service failure rate (%)',
  new_error_group: 'New error group',
  resolved_error_reappeared: 'Resolved error reappeared',
};

const PRIORITY_LABELS: Record<AlertPriorityLevel, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const CHANNEL_LABELS: Record<string, string> = {
  in_app: 'In-app',
  email: 'Email',
  slack: 'Slack',
  discord: 'Discord',
  webhook: 'Webhook',
};

const STATUS_LABELS: Record<AlertEventStatus, string> = {
  active: 'Active',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
  silenced: 'Silenced',
};

function priorityColor(priority: AlertPriorityLevel): string {
  if (priority === 'critical') return 'text-status-err';
  if (priority === 'high' || priority === 'medium') return 'text-status-warn';
  return 'text-accent';
}

function priorityDot(priority: AlertPriorityLevel): string {
  if (priority === 'critical') return 'bg-status-err';
  if (priority === 'high' || priority === 'medium') return 'bg-status-warn';
  return 'bg-accent';
}

function statusColor(status: AlertEventStatus): string {
  if (status === 'active') return 'text-status-err';
  if (status === 'acknowledged') return 'text-status-warn';
  if (status === 'resolved') return 'text-status-ok';
  return 'text-ink-muted';
}

function priorityToSeverity(priority: AlertPriorityLevel): AlertSeverity {
  if (priority === 'critical') return 'critical';
  if (priority === 'high' || priority === 'medium') return 'warning';
  return 'info';
}

export function AlertsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment = 'all',
  timezone,
  onNotify,
  onNavigate,
}: AlertsPageProps) {
  const [tab, setTab] = useState<AlertsTab>('events');
  const [rules, setRules] = useState<BackendAlertRule[]>([]);
  const [events, setEvents] = useState<BackendAlertEvent[]>([]);
  const [eventsSummary, setEventsSummary] = useState({
    active: 0,
    acknowledged: 0,
    resolved: 0,
    silenced: 0,
    criticalActive: 0,
  });
  const [eventsPage, setEventsPage] = useState(1);
  const [eventsTotalPages, setEventsTotalPages] = useState(1);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [filterService, setFilterService] = useState('');
  const [filterSort, setFilterSort] = useState<'newest' | 'oldest' | 'priority'>('newest');
  const [expandedAlertId, setExpandedAlertId] = useState<string | null>(null);
  const [selectedAlertIds, setSelectedAlertIds] = useState<string[]>([]);

  const [notifications, setNotifications] = useState<BackendNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [deliveryStats, setDeliveryStats] = useState<NotificationDeliveryStats>({
    sent: 0,
    pending: 0,
    failed: 0,
    skipped: 0,
  });
  const [integrations, setIntegrations] = useState<NotificationIntegrationView[]>([]);
  const [prefs, setPrefs] = useState<NotificationPreferenceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rule create/edit modal
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState('');
  const [ruleDescription, setRuleDescription] = useState('');
  const [conditionType, setConditionType] = useState<AlertConditionType>('error_rate');
  const [threshold, setThreshold] = useState('5');
  const [minOccurrences, setMinOccurrences] = useState('1');
  const [windowMinutes, setWindowMinutes] = useState('15');
  const [cooldownMinutes, setCooldownMinutes] = useState('30');
  const [ruleEnvironment, setRuleEnvironment] = useState('');
  const [ruleService, setRuleService] = useState('');
  const [rulePriority, setRulePriority] = useState<AlertPriorityLevel>('high');
  const [escalationEnabled, setEscalationEnabled] = useState(false);
  const [escalationAfterMinutes, setEscalationAfterMinutes] = useState('15');
  const [escalationPolicy, setEscalationPolicy] = useState('');
  const [savingRule, setSavingRule] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<AlertRulePreviewResponse | null>(null);

  // Silence modal
  const [silenceTarget, setSilenceTarget] = useState<BackendAlertEvent | null>(null);
  const [silenceMinutes, setSilenceMinutes] = useState('60');
  const [silenceNote, setSilenceNote] = useState('');
  const [silencing, setSilencing] = useState(false);

  // Create incident from selected alerts modal
  const [incidentModalOpen, setIncidentModalOpen] = useState(false);
  const [incidentTitle, setIncidentTitle] = useState('');
  const [incidentSummary, setIncidentSummary] = useState('');
  const [incidentSeverity, setIncidentSeverity] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [creatingIncident, setCreatingIncident] = useState(false);

  // Integration create modal
  const [intModalOpen, setIntModalOpen] = useState(false);
  const [intName, setIntName] = useState('');
  const [intChannel, setIntChannel] = useState<IntegrationChannel>('slack');
  const [intTarget, setIntTarget] = useState('');
  const [intSecret, setIntSecret] = useState('');
  const [intMinPriority, setIntMinPriority] = useState<AlertPriorityLevel>('medium');
  const [intEnv, setIntEnv] = useState('');
  const [savingInt, setSavingInt] = useState(false);
  const [testingIntId, setTestingIntId] = useState<string | null>(null);

  // Preferences form
  const [prefInApp, setPrefInApp] = useState(true);
  const [prefEmail, setPrefEmail] = useState(false);
  const [prefEmailAddr, setPrefEmailAddr] = useState('');
  const [prefMinSeverity, setPrefMinSeverity] = useState<AlertSeverity>('info');
  const [savingPrefs, setSavingPrefs] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setRules([]);
      setEvents([]);
      setNotifications([]);
      setIntegrations([]);
      setUnreadCount(0);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [rulesRes, eventsRes, notifRes, prefsRes, intRes, statsRes] = await Promise.all([
        alertsApi.listRules(activeProject.id),
        alertsApi.listEvents({
          projectId: activeProject.id,
          status: filterStatus === 'all' ? undefined : (filterStatus as AlertEventStatus),
          priority: filterPriority === 'all' ? undefined : (filterPriority as AlertPriorityLevel),
          serviceName: filterService.trim() || undefined,
          environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
          sort: filterSort,
          page: eventsPage,
          limit: 25,
        }),
        notificationsApi.list({ projectId: activeProject.id, limit: 30 }),
        notificationsApi.getPreferences(),
        integrationsApi.list(activeProject.id),
        integrationsApi.deliveryStats(activeProject.id),
      ]);
      setRules(rulesRes);
      setEvents(eventsRes.items);
      setEventsTotalPages(eventsRes.totalPages);
      if (eventsRes.summary) {
        setEventsSummary(eventsRes.summary);
      }
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unreadCount);
      setPrefs(prefsRes);
      setPrefInApp(prefsRes.inAppEnabled);
      setPrefEmail(prefsRes.emailEnabled);
      setPrefEmailAddr(prefsRes.emailAddress ?? '');
      setPrefMinSeverity(prefsRes.minSeverity);
      setIntegrations(intRes);
      setDeliveryStats(statsRes);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [
    isAuthenticated,
    activeProject,
    activeEnvironment,
    filterStatus,
    filterPriority,
    filterService,
    filterSort,
    eventsPage,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openCreateRuleModal = () => {
    setEditingRuleId(null);
    setRuleName('');
    setRuleDescription('');
    setConditionType('error_rate');
    setThreshold('5');
    setMinOccurrences('1');
    setWindowMinutes('15');
    setCooldownMinutes('30');
    setRuleEnvironment('');
    setRuleService('');
    setRulePriority('high');
    setEscalationEnabled(false);
    setEscalationAfterMinutes('15');
    setEscalationPolicy('');
    setPreviewResult(null);
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule: BackendAlertRule) => {
    setEditingRuleId(rule.id);
    setRuleName(rule.name);
    setRuleDescription(rule.description ?? '');
    setConditionType(rule.conditionType);
    setThreshold(String(rule.threshold));
    setMinOccurrences(String(rule.minOccurrences ?? 1));
    setWindowMinutes(String(rule.evaluationWindowMinutes));
    setCooldownMinutes(String(rule.cooldownMinutes));
    setRuleEnvironment(rule.environment ?? '');
    setRuleService(rule.serviceName ?? '');
    setRulePriority(rule.priority);
    setEscalationEnabled(rule.escalationEnabled);
    setEscalationAfterMinutes(String(rule.escalationAfterMinutes ?? 15));
    setEscalationPolicy(rule.escalationPolicy ?? '');
    setPreviewResult(null);
    setRuleModalOpen(true);
  };

  const handlePreviewRule = async () => {
    if (!activeProject) return;
    setPreviewLoading(true);
    try {
      const res = await alertsApi.previewRule({
        projectId: activeProject.id,
        conditionType,
        threshold: Number(threshold) || 0,
        minOccurrences: Number(minOccurrences) || 1,
        evaluationWindowMinutes: Number(windowMinutes) || 15,
        environment: ruleEnvironment.trim() || null,
        serviceName: ruleService.trim() || null,
      });
      setPreviewResult(res);
    } catch (err) {
      onNotify(
        'Preview failed',
        err instanceof ApiClientError ? err.message : 'Unable to preview rule.',
        'error',
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !ruleName.trim()) return;
    setSavingRule(true);
    const payload = {
      projectId: activeProject.id,
      name: ruleName.trim(),
      description: ruleDescription.trim() || null,
      conditionType,
      threshold: Number(threshold),
      minOccurrences: Number(minOccurrences) || 1,
      evaluationWindowMinutes: Number(windowMinutes),
      cooldownMinutes: Number(cooldownMinutes),
      environment: ruleEnvironment.trim() || null,
      serviceName: ruleService.trim() || null,
      priority: rulePriority,
      severity: priorityToSeverity(rulePriority),
      escalationEnabled,
      escalationAfterMinutes: Number(escalationAfterMinutes) || 15,
      escalationPolicy: escalationPolicy.trim() || null,
    };
    try {
      if (editingRuleId) {
        await alertsApi.updateRule(editingRuleId, payload);
        onNotify('Alert rule updated', payload.name, 'success');
      } else {
        await alertsApi.createRule({ ...payload, enabled: true });
        onNotify('Alert rule created', 'Evaluation runs automatically on schedule.', 'success');
      }
      setRuleModalOpen(false);
      await loadAll();
    } catch (err) {
      onNotify(
        editingRuleId ? 'Failed to update rule' : 'Failed to create rule',
        err instanceof ApiClientError ? err.message : 'Please check rule inputs.',
        'error',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: BackendAlertRule) => {
    if (!activeProject) return;
    try {
      await alertsApi.updateRule(rule.id, {
        projectId: activeProject.id,
        enabled: !rule.enabled,
      });
      await loadAll();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleDeleteRule = async (rule: BackendAlertRule) => {
    if (!activeProject) return;
    try {
      await alertsApi.deleteRule(activeProject.id, rule.id);
      onNotify('Alert rule deleted', rule.name);
      await loadAll();
    } catch (err) {
      onNotify('Delete failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleEvaluateNow = async () => {
    if (!activeProject) return;
    setEvaluating(true);
    try {
      const res = await alertsApi.evaluate(activeProject.id);
      onNotify(
        'Evaluation complete',
        `Rules: ${res.evaluatedCount}, Triggered: ${res.triggeredCount}, Smart issue alerts: ${res.smartIssueAlertsCount ?? 0}, Escalated: ${res.escalatedCount ?? 0}.`,
        res.triggeredCount > 0 || (res.smartIssueAlertsCount ?? 0) > 0 ? 'success' : 'neutral',
      );
      await loadAll();
    } catch (err) {
      onNotify(
        'Evaluation failed',
        err instanceof ApiClientError ? err.message : 'Unable to evaluate alerts.',
        'error',
      );
    } finally {
      setEvaluating(false);
    }
  };

  const handleAlertLifecycle = async (
    alert: BackendAlertEvent,
    action: 'acknowledge' | 'resolve' | 'reopen',
  ) => {
    if (!activeProject) return;
    try {
      if (action === 'acknowledge') {
        await alertsApi.acknowledge(activeProject.id, alert.id);
        onNotify('Alert acknowledged', alert.title, 'success');
      } else if (action === 'resolve') {
        await alertsApi.resolve(activeProject.id, alert.id);
        onNotify('Alert resolved', alert.title, 'success');
      } else {
        await alertsApi.reopen(activeProject.id, alert.id);
        onNotify('Alert reopened', alert.title);
      }
      await loadAll();
    } catch (err) {
      onNotify('Action failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleSilenceSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !silenceTarget) return;
    setSilencing(true);
    try {
      await alertsApi.silence(
        activeProject.id,
        silenceTarget.id,
        Number(silenceMinutes) || 60,
        silenceNote.trim() || undefined,
      );
      onNotify('Alert silenced', `Suppressed for ${silenceMinutes}m.`, 'success');
      setSilenceTarget(null);
      setSilenceNote('');
      await loadAll();
    } catch (err) {
      onNotify('Silence failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    } finally {
      setSilencing(false);
    }
  };

  const toggleAlertSelection = (id: string) => {
    setSelectedAlertIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const openIncidentFromAlerts = () => {
    const chosen = events.filter((e) => selectedAlertIds.includes(e.id));
    setIncidentTitle(
      chosen.length === 1
        ? chosen[0].title
        : `Incident from ${chosen.length} alerts`,
    );
    setIncidentSummary(
      chosen.map((c) => `• ${c.title}: ${c.message}`).join('\n').slice(0, 600),
    );
    setIncidentSeverity(
      chosen.some((c) => c.priority === 'critical')
        ? 'critical'
        : chosen.some((c) => c.priority === 'high')
          ? 'high'
          : 'medium',
    );
    setIncidentModalOpen(true);
  };

  const handleCreateIncident = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !incidentTitle.trim()) return;
    setCreatingIncident(true);
    try {
      const created = await incidentsApi.create({
        projectId: activeProject.id,
        title: incidentTitle.trim(),
        summary: incidentSummary.trim(),
        severity: incidentSeverity,
        environment: activeEnvironment === 'all' ? 'production' : activeEnvironment,
        alertEventIds: selectedAlertIds,
      });
      setSelectedAlertIds([]);
      setIncidentModalOpen(false);
      onNotify('Incident created', created.title, 'success');
      onNavigate(`/incidents?id=${encodeURIComponent(created.id)}`);
    } catch (err) {
      onNotify(
        'Failed to create incident',
        err instanceof ApiClientError ? err.message : undefined,
        'error',
      );
    } finally {
      setCreatingIncident(false);
    }
  };

  const handleCreateIntegration = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !intName.trim() || !intTarget.trim()) return;
    setSavingInt(true);
    try {
      await integrationsApi.create({
        projectId: activeProject.id,
        name: intName.trim(),
        channel: intChannel,
        target: intTarget.trim(),
        signingSecret: intChannel === 'webhook' ? intSecret.trim() || null : null,
        minPriority: intMinPriority,
        environment: intEnv.trim() || null,
        enabled: true,
      });
      setIntModalOpen(false);
      setIntName('');
      setIntTarget('');
      setIntSecret('');
      setIntEnv('');
      onNotify('Integration added', 'Credentials encrypted and stored securely.', 'success');
      await loadAll();
    } catch (err) {
      onNotify(
        'Failed to add integration',
        err instanceof ApiClientError ? err.message : 'Check webhook URL or email.',
        'error',
      );
    } finally {
      setSavingInt(false);
    }
  };

  const handleToggleIntegration = async (integration: NotificationIntegrationView) => {
    if (!activeProject) return;
    try {
      await integrationsApi.update(integration.id, {
        projectId: activeProject.id,
        enabled: !integration.enabled,
      });
      await loadAll();
    } catch (err) {
      onNotify('Update failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleTestIntegration = async (integration: NotificationIntegrationView) => {
    if (!activeProject) return;
    setTestingIntId(integration.id);
    try {
      const res = await integrationsApi.test(activeProject.id, integration.id);
      onNotify(
        res.status === 'ok'
          ? 'Test notification delivered'
          : res.status === 'skipped'
            ? 'Test skipped'
            : 'Test delivery failed',
        res.error ?? `Completed in ${res.attempts} attempt(s).`,
        res.status === 'ok' ? 'success' : res.status === 'skipped' ? 'neutral' : 'error',
      );
      await loadAll();
    } catch (err) {
      onNotify('Test failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    } finally {
      setTestingIntId(null);
    }
  };

  const handleDeleteIntegration = async (integration: NotificationIntegrationView) => {
    if (!activeProject) return;
    try {
      await integrationsApi.remove(activeProject.id, integration.id);
      onNotify('Integration removed', integration.name);
      await loadAll();
    } catch (err) {
      onNotify('Delete failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleMarkRead = async (id: string) => {
    try {
      await notificationsApi.markRead(id);
      await loadAll();
    } catch {
      // ignore transient error
    }
  };

  const handleMarkAllRead = async () => {
    if (!activeProject) return;
    try {
      await notificationsApi.markAllRead(activeProject.id);
      await loadAll();
    } catch {
      // ignore transient error
    }
  };

  const handleSavePrefs = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      const updated = await notificationsApi.updatePreferences({
        inAppEnabled: prefInApp,
        emailEnabled: prefEmail,
        emailAddress: prefEmailAddr.trim() || null,
        minSeverity: prefMinSeverity,
      });
      setPrefs(updated);
      onNotify('Preferences saved', 'Notification settings updated.', 'success');
    } catch (err) {
      onNotify(
        'Save failed',
        err instanceof ApiClientError ? err.message : 'Unable to save preferences.',
        'error',
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Alerts"
          description="Smart alerting, custom rules, escalations, and notification integrations."
        />
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="Sign in to manage alerts"
          description="Configure threshold rules, acknowledge or silence active alerts, set up escalations, and connect Slack, Discord, email, or webhook channels."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  const escalationRules = rules.filter((r) => r.escalationEnabled);
  const escalatedEvents = events.filter((e) => e.escalationLevel > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts"
        meta={activeProject?.name ?? undefined}
        description="Smart alerting with deduplication, lifecycle tracking, escalation policies, and encrypted webhook integrations."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={!activeProject || evaluating}
              onClick={() => void handleEvaluateNow()}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{evaluating ? 'Evaluating…' : 'Evaluate now'}</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!activeProject}
              onClick={openCreateRuleModal}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New rule</span>
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-5 border-t border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div className="py-4 pr-4 lg:pr-5">
          <p className="text-[12.5px] text-ink-muted">Active alerts</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              eventsSummary.active > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {eventsSummary.active}
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-5">
          <p className="text-[12.5px] text-ink-muted">Critical active</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              eventsSummary.criticalActive > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {eventsSummary.criticalActive}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-5">
          <p className="text-[12.5px] text-ink-muted">Enabled rules</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {rules.filter((r) => r.enabled).length}
            <span className="text-[13px] font-normal text-ink-muted"> / {rules.length}</span>
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-5">
          <p className="text-[12.5px] text-ink-muted">Integrations</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {integrations.filter((i) => i.enabled).length}
            <span className="text-[13px] font-normal text-ink-muted"> / {integrations.length}</span>
          </p>
        </div>
        <div className="py-4 col-span-2 lg:col-span-1 lg:pl-5">
          <p className="text-[12.5px] text-ink-muted">Delivery failed</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              deliveryStats.failed > 0 ? 'text-status-err' : 'text-ink',
            )}
          >
            {deliveryStats.failed}
          </p>
        </div>
      </section>

      <div className="border-b border-line overflow-x-auto">
        <SegmentedTabs
          ariaLabel="Alerts sections"
          variant="underline"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'events', label: 'Active Alerts', count: eventsSummary.active || events.length },
            { id: 'rules', label: 'Rules', count: rules.length },
            { id: 'escalation', label: 'Escalation', count: escalationRules.length || undefined },
            { id: 'integrations', label: 'Integrations', count: integrations.length || undefined },
            {
              id: 'inbox',
              label: 'Delivery & Inbox',
              count: unreadCount > 0 ? unreadCount : undefined,
            },
            { id: 'preferences', label: 'Preferences' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadAll()} />}

      {tab === 'events' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by status"
                value={filterStatus}
                onChange={(e) => {
                  setFilterStatus(e.target.value);
                  setEventsPage(1);
                }}
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
              >
                <option value="all">All statuses</option>
                <option value="active">Active ({eventsSummary.active})</option>
                <option value="acknowledged">Acknowledged ({eventsSummary.acknowledged})</option>
                <option value="resolved">Resolved ({eventsSummary.resolved})</option>
                <option value="silenced">Silenced ({eventsSummary.silenced})</option>
              </select>

              <select
                aria-label="Filter by priority"
                value={filterPriority}
                onChange={(e) => {
                  setFilterPriority(e.target.value);
                  setEventsPage(1);
                }}
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
              >
                <option value="all">All priorities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <input
                type="text"
                aria-label="Filter by service"
                value={filterService}
                onChange={(e) => {
                  setFilterService(e.target.value);
                  setEventsPage(1);
                }}
                placeholder="Filter service…"
                className="h-8 w-40 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink placeholder:text-ink-muted"
              />

              <select
                aria-label="Sort alerts"
                value={filterSort}
                onChange={(e) =>
                  setFilterSort(e.target.value as 'newest' | 'oldest' | 'priority')
                }
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="priority">Highest priority</option>
              </select>
            </div>

            {selectedAlertIds.length > 0 && (
              <Button variant="primary" size="sm" onClick={openIncidentFromAlerts}>
                <Siren className="h-3.5 w-3.5" />
                <span>Create incident ({selectedAlertIds.length})</span>
              </Button>
            )}
          </div>

          {loading && events.length === 0 ? (
            <div className="h-32 border-b border-line bg-surface/40 animate-pulse" />
          ) : events.length === 0 ? (
            <EmptyState
              icon={<Bell className="h-5 w-5" />}
              title="No matching alert events"
              description="Triggered alerts from custom rules and smart issue detection appear here with deduplication counts and audit history."
            />
          ) : (
            <div className="divide-y divide-line border-t border-b border-line">
              {events.map((ev) => {
                const isExpanded = expandedAlertId === ev.id;
                const isSelected = selectedAlertIds.includes(ev.id);
                return (
                  <div key={ev.id} className="py-4 space-y-2.5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleAlertSelection(ev.id)}
                          aria-label={`Select alert ${ev.title}`}
                          className="mt-1 h-4 w-4 accent-accent cursor-pointer shrink-0"
                        />
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 text-[12px] font-medium',
                                priorityColor(ev.priority),
                              )}
                            >
                              <span
                                className={cn('h-1.5 w-1.5 rounded-full', priorityDot(ev.priority))}
                                aria-hidden="true"
                              />
                              {PRIORITY_LABELS[ev.priority]}
                            </span>
                            <span className={cn('text-[12px] font-medium', statusColor(ev.status))}>
                              {STATUS_LABELS[ev.status]}
                            </span>
                            {ev.escalationLevel > 0 && (
                              <span className="font-mono text-[11.5px] text-status-err">
                                L{ev.escalationLevel} escalated
                              </span>
                            )}
                            {ev.occurrenceCount > 1 && (
                              <span className="font-mono text-[11.5px] text-ink-muted">
                                ×{ev.occurrenceCount} grouped
                              </span>
                            )}
                            {ev.source === 'issue' && (
                              <span className="text-[11.5px] text-accent">Smart issue</span>
                            )}
                          </div>
                          <p className="text-[14px] font-medium text-ink">{ev.title}</p>
                          <p className="text-[13px] text-ink-secondary">{ev.message}</p>
                          <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono text-ink-muted">
                            <span>{ev.environment ?? 'all envs'}</span>
                            {ev.serviceName && <span>{ev.serviceName}</span>}
                            <span>Triggered {formatTimestamp(ev.triggeredAt, timezone)}</span>
                            {ev.silencedUntil && ev.status === 'silenced' && (
                              <span>Until {formatTimestamp(ev.silencedUntil, timezone)}</span>
                            )}
                            {ev.incidentId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigate(`/incidents?id=${encodeURIComponent(ev.incidentId!)}`)
                                }
                                className="text-accent hover:underline cursor-pointer"
                              >
                                View incident
                              </button>
                            )}
                            {ev.issueId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigate(`/issues/${encodeURIComponent(ev.issueId!)}`)
                                }
                                className="text-accent hover:underline cursor-pointer"
                              >
                                View issue
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-7 lg:pl-0">
                        {ev.status === 'active' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAlertLifecycle(ev, 'acknowledge')}
                          >
                            Acknowledge
                          </Button>
                        )}
                        {(ev.status === 'active' || ev.status === 'acknowledged') && (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleAlertLifecycle(ev, 'resolve')}
                            >
                              Resolve
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSilenceTarget(ev);
                                setSilenceMinutes('60');
                                setSilenceNote('');
                              }}
                              title="Silence alert"
                            >
                              <VolumeX className="h-3.5 w-3.5" />
                              <span>Silence</span>
                            </Button>
                          </>
                        )}
                        {(ev.status === 'resolved' || ev.status === 'silenced') && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleAlertLifecycle(ev, 'reopen')}
                          >
                            Reopen
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setExpandedAlertId(isExpanded ? null : ev.id)}
                          aria-label="Toggle audit trail"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="ml-7 border-l border-line pl-4 pt-1 space-y-1.5">
                        <p className="text-[12px] font-medium text-ink-muted">Audit trail</p>
                        {ev.auditTrail.length === 0 ? (
                          <p className="text-[12px] text-ink-muted">No lifecycle events recorded.</p>
                        ) : (
                          ev.auditTrail.map((entry, idx) => (
                            <div
                              key={`${entry.at}-${idx}`}
                              className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]"
                            >
                              <span className="text-ink-secondary">
                                <span className="font-mono text-ink capitalize">
                                  {entry.action.replace(/_/g, ' ')}
                                </span>
                                {' — '}
                                {entry.note}
                              </span>
                              <span className="font-mono text-ink-muted tabular-nums">
                                {formatTimestamp(entry.at, timezone)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {eventsTotalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-[12.5px] text-ink-muted">
              <span>
                Page {eventsPage} of {eventsTotalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={eventsPage <= 1}
                  onClick={() => setEventsPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={eventsPage >= eventsTotalPages}
                  onClick={() => setEventsPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'rules' && (
        loading && rules.length === 0 ? (
          <div className="h-32 border-b border-line bg-surface/40 animate-pulse" />
        ) : rules.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title="No alert rules configured"
            description="Create custom rules for error rate, latency, request volume, service or dependency failures, and issue severity."
            action={
              <Button variant="primary" size="sm" onClick={openCreateRuleModal}>
                Create first rule
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto border-b border-line">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                  <th className="py-2.5 pr-4 font-medium">Rule</th>
                  <th className="py-2.5 px-3 font-medium">Condition</th>
                  <th className="py-2.5 px-3 font-medium">Priority</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Window / Cooldown</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Escalation</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Last triggered</th>
                  <th className="py-2.5 pl-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-surface-hover/50 transition-colors">
                    <td className="py-3.5 pr-4 min-w-[180px]">
                      <p className="text-[13.5px] font-medium text-ink">{rule.name}</p>
                      <p className="mt-0.5 text-[12px] font-mono text-ink-muted">
                        {rule.environment ?? 'all envs'}
                        {rule.serviceName ? ` · ${rule.serviceName}` : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] text-ink-secondary font-mono whitespace-nowrap">
                      {CONDITION_LABELS[rule.conditionType]} &gt;= {rule.threshold}
                      {rule.minOccurrences > 1 ? ` (min ${rule.minOccurrences})` : ''}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 text-[12.5px] font-medium',
                          priorityColor(rule.priority),
                        )}
                      >
                        <span
                          className={cn('h-1.5 w-1.5 rounded-full', priorityDot(rule.priority))}
                          aria-hidden="true"
                        />
                        {PRIORITY_LABELS[rule.priority]}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[12.5px] text-ink-muted whitespace-nowrap tabular-nums">
                      {rule.evaluationWindowMinutes}m / {rule.cooldownMinutes}m
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[12px] text-ink-muted whitespace-nowrap">
                      {rule.escalationEnabled ? `After ${rule.escalationAfterMinutes}m` : 'Off'}
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[12.5px] text-ink-muted whitespace-nowrap tabular-nums">
                      {rule.lastTriggeredAt
                        ? formatTimestamp(rule.lastTriggeredAt, timezone)
                        : 'Never'}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rule.enabled}
                          aria-label={rule.enabled ? `Disable ${rule.name}` : `Enable ${rule.name}`}
                          onClick={() => void handleToggleRule(rule)}
                          className={cn(
                            'relative h-5 w-9 rounded-full transition-colors cursor-pointer',
                            rule.enabled ? 'bg-accent' : 'bg-line-strong',
                          )}
                          title={rule.enabled ? 'Disable rule' : 'Enable rule'}
                        >
                          <span
                            className={cn(
                              'absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform',
                              rule.enabled && 'translate-x-4',
                            )}
                          />
                        </button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Edit rule"
                          aria-label={`Edit ${rule.name}`}
                          onClick={() => openEditRuleModal(rule)}
                        >
                          <Edit3 className="h-3.5 w-3.5 text-ink-muted" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Delete rule"
                          aria-label={`Delete ${rule.name}`}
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
        )
      )}

      {tab === 'escalation' && (
        <div className="space-y-6">
          <div className="space-y-2">
            <h2 className="text-[15px] font-semibold text-ink">Escalation policies</h2>
            <p className="text-[13px] text-ink-secondary">
              Unacknowledged critical and high-priority alerts escalate automatically after the
              configured interval. Escalation stops immediately when an alert is acknowledged,
              resolved, or silenced.
            </p>
          </div>

          {escalationRules.length === 0 ? (
            <EmptyState
              icon={<ShieldAlert className="h-5 w-5" />}
              title="No escalation policies enabled"
              description="Edit any rule or create a new rule with Escalation enabled to automatically notify integrations on unacknowledged alerts."
              action={
                <Button variant="primary" size="sm" onClick={openCreateRuleModal}>
                  Create escalating rule
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-line border-t border-b border-line">
              {escalationRules.map((rule) => (
                <div
                  key={rule.id}
                  className="py-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-[13.5px] font-medium text-ink">{rule.name}</p>
                    <p className="text-[12.5px] text-ink-secondary">
                      {rule.escalationPolicy ||
                        `Auto-escalate unacknowledged ${rule.priority} alert after ${rule.escalationAfterMinutes}m (max 2 levels).`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[12px] text-ink-muted">
                      Every {rule.escalationAfterMinutes}m
                    </span>
                    <Button variant="secondary" size="sm" onClick={() => openEditRuleModal(rule)}>
                      Configure
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {escalatedEvents.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-[14px] font-semibold text-ink">Escalated alerts</h3>
              <div className="divide-y divide-line border-t border-b border-line">
                {escalatedEvents.map((ev) => (
                  <div key={ev.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13.5px] font-medium text-ink">{ev.title}</p>
                      <p className="text-[12px] text-ink-muted font-mono">
                        Level {ev.escalationLevel} · {STATUS_LABELS[ev.status]}
                        {ev.escalatedAt
                          ? ` · Escalated ${formatTimestamp(ev.escalatedAt, timezone)}`
                          : ''}
                      </p>
                    </div>
                    {ev.status === 'active' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleAlertLifecycle(ev, 'acknowledge')}
                      >
                        Acknowledge
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'integrations' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13px] text-ink-secondary">
              Connect Email, Slack, Discord, or signed generic webhooks. Target URLs and signing
              secrets are encrypted at rest and never exposed after saving.
            </p>
            <Button variant="primary" size="sm" onClick={() => setIntModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add integration</span>
            </Button>
          </div>

          {integrations.length === 0 ? (
            <EmptyState
              icon={<Webhook className="h-5 w-5" />}
              title="No notification integrations configured"
              description="Add a Slack incoming webhook, Discord webhook, email recipient, or HTTPS webhook endpoint with optional HMAC signing."
              action={
                <Button variant="primary" size="sm" onClick={() => setIntModalOpen(true)}>
                  Add first integration
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-line border-t border-b border-line">
              {integrations.map((item) => (
                <div
                  key={item.id}
                  className="py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-[14px] font-medium text-ink">{item.name}</span>
                      <span className="font-mono text-[12px] text-ink-muted">
                        {CHANNEL_LABELS[item.channel] ?? item.channel}
                      </span>
                      <span className="text-[12px] text-ink-muted">
                        Min: {PRIORITY_LABELS[item.minPriority]}
                      </span>
                      {item.hasSecret && (
                        <span className="text-[11.5px] font-mono text-status-ok">HMAC signed</span>
                      )}
                    </div>
                    <p className="font-mono text-[12px] text-ink-secondary truncate">
                      {item.targetSummary}
                      {item.environment ? ` · env: ${item.environment}` : ' · all envs'}
                    </p>
                    <p className="text-[12px] text-ink-muted font-mono">
                      {item.lastSuccessAt
                        ? `Last delivered ${formatTimestamp(item.lastSuccessAt, timezone)}`
                        : 'No successful deliveries yet'}
                      {item.consecutiveFailures > 0
                        ? ` · ${item.consecutiveFailures} consecutive failure(s)`
                        : ''}
                    </p>
                    {item.lastError && (
                      <p className="text-[12px] font-mono text-status-err">{item.lastError}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.enabled}
                      aria-label={item.enabled ? `Disable ${item.name}` : `Enable ${item.name}`}
                      onClick={() => void handleToggleIntegration(item)}
                      className={cn(
                        'relative h-5 w-9 rounded-full transition-colors cursor-pointer',
                        item.enabled ? 'bg-accent' : 'bg-line-strong',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform',
                          item.enabled && 'translate-x-4',
                        )}
                      />
                    </button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={testingIntId === item.id}
                      onClick={() => void handleTestIntegration(item)}
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{testingIntId === item.id ? 'Testing…' : 'Test send'}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${item.name}`}
                      onClick={() => void handleDeleteIntegration(item)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-ink-muted hover:text-status-err" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-[12.5px] font-mono tabular-nums">
              <span className="text-status-ok">Sent: {deliveryStats.sent}</span>
              <span className="text-ink-muted">Pending: {deliveryStats.pending}</span>
              <span className={deliveryStats.failed > 0 ? 'text-status-err' : 'text-ink-muted'}>
                Failed: {deliveryStats.failed}
              </span>
              <span className="text-ink-muted">Skipped: {deliveryStats.skipped}</span>
            </div>
            {unreadCount > 0 && (
              <Button variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </Button>
            )}
          </div>
          {notifications.length === 0 ? (
            <EmptyState
              title="No notifications delivered"
              description="In-app inbox entries and email, Slack, Discord, and webhook delivery attempts are recorded here."
            />
          ) : (
            <div className="divide-y divide-line border-t border-b border-line">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={cn(
                    'py-4 px-2 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between transition-colors',
                    n.channel === 'in_app' && !n.readAt && 'bg-accent-subtle/60',
                  )}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-[12px] font-medium text-ink-muted">
                        {CHANNEL_LABELS[n.channel] ?? n.channel}
                      </span>
                      <span className="text-line-strong" aria-hidden="true">·</span>
                      <span
                        className={cn(
                          'text-[12px] font-medium capitalize',
                          n.status === 'sent'
                            ? 'text-status-ok'
                            : n.status === 'failed'
                              ? 'text-status-err'
                              : 'text-ink-muted',
                        )}
                      >
                        {n.status}
                        {n.responseStatus ? ` (HTTP ${n.responseStatus})` : ''}
                        {n.attempts > 1 ? ` · ${n.attempts} attempts` : ''}
                      </span>
                      <span className="text-[13.5px] font-medium text-ink">{n.title}</span>
                    </div>
                    <p className="text-[13px] text-ink-secondary">{n.message}</p>
                    {n.lastError && (
                      <p className="text-[12px] font-mono text-ink-muted">{n.lastError}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums">
                      {formatTimestamp(n.createdAt, timezone)}
                    </span>
                    {n.channel === 'in_app' && !n.readAt && (
                      <Button variant="ghost" size="sm" onClick={() => void handleMarkRead(n.id)}>
                        Mark read
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'preferences' && (
        <form onSubmit={handleSavePrefs} className="max-w-xl space-y-6 pt-1">
          <div className="space-y-1">
            <h2 className="text-[15px] font-semibold text-ink">Delivery preferences</h2>
            <p className="text-[13px] text-ink-secondary">
              Choose default in-app and personal email delivery. Project-wide Slack, Discord,
              email, and webhook channels are managed under Integrations.
            </p>
          </div>

          <div className="divide-y divide-line border-t border-b border-line">
            <div className="flex items-center justify-between gap-4 py-4">
              <div>
                <p className="text-[13.5px] font-medium text-ink">In-app notifications</p>
                <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                  Store triggered alerts in the Ghost Request notification inbox.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefInApp}
                onClick={() => setPrefInApp((v) => !v)}
                className={cn(
                  'relative h-6 w-11 rounded-full transition-colors cursor-pointer shrink-0',
                  prefInApp ? 'bg-accent' : 'bg-line-strong',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform',
                    prefInApp && 'translate-x-5',
                  )}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 py-4">
              <div>
                <p className="text-[13.5px] font-medium text-ink">Email notifications</p>
                <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                  {prefs?.smtpConfigured
                    ? 'SMTP configured on server.'
                    : 'SMTP is not configured on this server; email attempts are safely marked skipped.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefEmail}
                onClick={() => setPrefEmail((v) => !v)}
                className={cn(
                  'relative h-6 w-11 rounded-full transition-colors cursor-pointer shrink-0',
                  prefEmail ? 'bg-accent' : 'bg-line-strong',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform',
                    prefEmail && 'translate-x-5',
                  )}
                />
              </button>
            </div>
          </div>

          <div className="space-y-4">
            <Input
              label="Override email address (optional)"
              type="email"
              value={prefEmailAddr}
              onChange={(e) => setPrefEmailAddr(e.target.value)}
              placeholder={prefs?.effectiveEmail ?? 'Defaults to account email'}
            />

            <Select
              label="Minimum severity"
              value={prefMinSeverity}
              onChange={(e) => setPrefMinSeverity(e.target.value as AlertSeverity)}
            >
              <option value="info">Info and above</option>
              <option value="warning">Warning and critical</option>
              <option value="critical">Critical only</option>
            </Select>
          </div>

          <div className="flex justify-end border-t border-line pt-4">
            <Button type="submit" variant="primary" size="sm" disabled={savingPrefs}>
              {savingPrefs ? 'Saving…' : 'Save preferences'}
            </Button>
          </div>
        </form>
      )}

      {/* Create / Edit Rule Modal */}
      <Modal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRuleId ? 'Edit alert rule' : 'Create alert rule'}
        description="Configure condition thresholds, deduplication cooldown, and escalation behavior."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSaveRule} className="space-y-4">
          <Input
            label="Rule name"
            required
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            placeholder="High production error rate"
          />
          <Input
            label="Description (optional)"
            value={ruleDescription}
            onChange={(e) => setRuleDescription(e.target.value)}
            placeholder="Pages on-call if checkout errors spike"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Condition"
              value={conditionType}
              onChange={(e) => {
                setConditionType(e.target.value as AlertConditionType);
                setPreviewResult(null);
              }}
            >
              {Object.entries(CONDITION_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            <Input
              label="Threshold"
              type="number"
              min="0"
              step="any"
              required
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input
              label="Min occurrences"
              type="number"
              min="1"
              max="100000"
              required
              value={minOccurrences}
              onChange={(e) => setMinOccurrences(e.target.value)}
            />
            <Input
              label="Window (min)"
              type="number"
              min="1"
              max="1440"
              required
              value={windowMinutes}
              onChange={(e) => setWindowMinutes(e.target.value)}
            />
            <Input
              label="Cooldown (min)"
              type="number"
              min="0"
              max="10080"
              required
              value={cooldownMinutes}
              onChange={(e) => setCooldownMinutes(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Priority"
              value={rulePriority}
              onChange={(e) => setRulePriority(e.target.value as AlertPriorityLevel)}
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
            <Input
              label="Environment"
              value={ruleEnvironment}
              onChange={(e) => setRuleEnvironment(e.target.value)}
              placeholder="production"
            />
            <Input
              label="Service (optional)"
              value={ruleService}
              onChange={(e) => setRuleService(e.target.value)}
              placeholder="api-gateway"
            />
          </div>

          <div className="border-t border-line pt-3 space-y-3">
            <label className="flex items-center gap-2 text-[13px] font-medium text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={escalationEnabled}
                onChange={(e) => setEscalationEnabled(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Enable escalation for unacknowledged alerts
            </label>
            {escalationEnabled && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Escalate after (minutes)"
                  type="number"
                  min="1"
                  max="1440"
                  value={escalationAfterMinutes}
                  onChange={(e) => setEscalationAfterMinutes(e.target.value)}
                />
                <Input
                  label="Escalation policy note"
                  value={escalationPolicy}
                  onChange={(e) => setEscalationPolicy(e.target.value)}
                  placeholder="Notify secondary on-call"
                />
              </div>
            )}
          </div>

          {previewResult && (
            <div
              className={cn(
                'rounded-md border px-3 py-2.5 text-[12.5px] space-y-1',
                previewResult.wouldTrigger
                  ? 'border-status-warn/50 bg-status-warn/10 text-ink'
                  : 'border-line bg-canvas text-ink-secondary',
              )}
            >
              <p className="font-medium">
                {previewResult.wouldTrigger
                  ? 'Would trigger right now'
                  : 'Would not trigger right now'}
                {' · '}
                <span className="font-mono">
                  observed {previewResult.observedValue} ({previewResult.sampleCount} samples)
                </span>
              </p>
              <p className="text-ink-muted">{previewResult.message}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={previewLoading}
              onClick={() => void handlePreviewRule()}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{previewLoading ? 'Checking…' : 'Preview condition'}</span>
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={() => setRuleModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={savingRule}>
                {savingRule ? 'Saving…' : editingRuleId ? 'Save changes' : 'Create rule'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Silence Modal */}
      <Modal
        open={Boolean(silenceTarget)}
        onClose={() => setSilenceTarget(null)}
        title="Silence alert"
        description={silenceTarget?.title}
      >
        <form onSubmit={handleSilenceSubmit} className="space-y-4">
          <Select
            label="Duration"
            value={silenceMinutes}
            onChange={(e) => setSilenceMinutes(e.target.value)}
          >
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="240">4 hours</option>
            <option value="1440">24 hours</option>
            <option value="10080">7 days</option>
          </Select>
          <Input
            label="Reason (optional)"
            value={silenceNote}
            onChange={(e) => setSilenceNote(e.target.value)}
            placeholder="Known maintenance window"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setSilenceTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={silencing}>
              {silencing ? 'Silencing…' : 'Silence alert'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Incident from Alerts Modal */}
      <Modal
        open={incidentModalOpen}
        onClose={() => setIncidentModalOpen(false)}
        title="Create incident from alerts"
        description={`Linking ${selectedAlertIds.length} alert(s) to a new incident timeline.`}
      >
        <form onSubmit={handleCreateIncident} className="space-y-4">
          <Input
            label="Incident title"
            required
            value={incidentTitle}
            onChange={(e) => setIncidentTitle(e.target.value)}
          />
          <Select
            label="Severity"
            value={incidentSeverity}
            onChange={(e) =>
              setIncidentSeverity(e.target.value as 'critical' | 'high' | 'medium' | 'low')
            }
          >
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
          <Textarea
            label="Initial summary"
            value={incidentSummary}
            onChange={(e) => setIncidentSummary(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setIncidentModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={creatingIncident}>
              {creatingIncident ? 'Creating…' : 'Create incident'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Integration Modal */}
      <Modal
        open={intModalOpen}
        onClose={() => setIntModalOpen(false)}
        title="Add notification integration"
        description="Secrets and webhook URLs are encrypted before storage and masked in all API responses."
      >
        <form onSubmit={handleCreateIntegration} className="space-y-4">
          <Input
            label="Integration name"
            required
            value={intName}
            onChange={(e) => setIntName(e.target.value)}
            placeholder="On-call Slack channel"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Channel"
              value={intChannel}
              onChange={(e) => setIntChannel(e.target.value as IntegrationChannel)}
            >
              <option value="slack">Slack Webhook</option>
              <option value="discord">Discord Webhook</option>
              <option value="webhook">Generic HTTPS Webhook</option>
              <option value="email">Email</option>
            </Select>
            <Select
              label="Minimum priority"
              value={intMinPriority}
              onChange={(e) => setIntMinPriority(e.target.value as AlertPriorityLevel)}
            >
              <option value="low">Low and above</option>
              <option value="medium">Medium and above</option>
              <option value="high">High and critical</option>
              <option value="critical">Critical only</option>
            </Select>
          </div>
          <Input
            label={intChannel === 'email' ? 'Recipient email address' : 'Webhook HTTPS URL'}
            type={intChannel === 'email' ? 'email' : 'url'}
            required
            value={intTarget}
            onChange={(e) => setIntTarget(e.target.value)}
            placeholder={
              intChannel === 'slack'
                ? 'https://hooks.slack.com/services/...'
                : intChannel === 'discord'
                  ? 'https://discord.com/api/webhooks/...'
                  : intChannel === 'email'
                    ? 'oncall@company.com'
                    : 'https://example.com/webhooks/ghost-request'
            }
          />
          {intChannel === 'webhook' && (
            <Input
              label="Signing secret (optional)"
              type="password"
              value={intSecret}
              onChange={(e) => setIntSecret(e.target.value)}
              placeholder="Used to sign X-GhostRequest-Signature"
            />
          )}
          <Input
            label="Environment filter (optional)"
            value={intEnv}
            onChange={(e) => setIntEnv(e.target.value)}
            placeholder="production"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setIntModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingInt}>
              {savingInt ? 'Saving…' : 'Save integration'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
