import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bell, CheckCheck, Play, Plus, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import {
  ApiClientError,
  alertsApi,
  notificationsApi,
  type AlertConditionType,
  type AlertSeverity,
  type BackendAlertEvent,
  type BackendAlertRule,
  type BackendNotification,
  type NotificationPreferenceResponse,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface AlertsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

type AlertsTab = 'rules' | 'events' | 'inbox' | 'preferences';

const CONDITION_LABELS: Record<AlertConditionType, string> = {
  error_rate: 'Error rate (%)',
  error_count: 'Error count',
  p95_latency: 'p95 latency (ms)',
  new_error_group: 'New error group',
  resolved_error_reappeared: 'Resolved error reappeared',
};

const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
};

function severityColor(severity: AlertSeverity): string {
  if (severity === 'critical') return 'text-status-err';
  if (severity === 'warning') return 'text-status-warn';
  return 'text-accent';
}

function severityDot(severity: AlertSeverity): string {
  if (severity === 'critical') return 'bg-status-err';
  if (severity === 'warning') return 'bg-status-warn';
  return 'bg-accent';
}

export function AlertsPage({
  isAuthenticated,
  activeProject,
  timezone,
  onNotify,
  onNavigate,
}: AlertsPageProps) {
  const [tab, setTab] = useState<AlertsTab>('rules');
  const [rules, setRules] = useState<BackendAlertRule[]>([]);
  const [events, setEvents] = useState<BackendAlertEvent[]>([]);
  const [notifications, setNotifications] = useState<BackendNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [prefs, setPrefs] = useState<NotificationPreferenceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create rule modal
  const [createOpen, setCreateOpen] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [conditionType, setConditionType] = useState<AlertConditionType>('error_rate');
  const [threshold, setThreshold] = useState('5');
  const [windowMinutes, setWindowMinutes] = useState('15');
  const [cooldownMinutes, setCooldownMinutes] = useState('30');
  const [environment, setEnvironment] = useState('');
  const [severity, setSeverity] = useState<AlertSeverity>('warning');
  const [savingRule, setSavingRule] = useState(false);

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
      setUnreadCount(0);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [rulesRes, eventsRes, notifRes, prefsRes] = await Promise.all([
        alertsApi.listRules(activeProject.id),
        alertsApi.listEvents({ projectId: activeProject.id, limit: 30 }),
        notificationsApi.list({ projectId: activeProject.id, limit: 30 }),
        notificationsApi.getPreferences(),
      ]);
      setRules(rulesRes);
      setEvents(eventsRes.items);
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unreadCount);
      setPrefs(prefsRes);
      setPrefInApp(prefsRes.inAppEnabled);
      setPrefEmail(prefsRes.emailEnabled);
      setPrefEmailAddr(prefsRes.emailAddress ?? '');
      setPrefMinSeverity(prefsRes.minSeverity);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !ruleName.trim()) return;
    setSavingRule(true);
    try {
      await alertsApi.createRule({
        projectId: activeProject.id,
        name: ruleName.trim(),
        conditionType,
        threshold: Number(threshold),
        evaluationWindowMinutes: Number(windowMinutes),
        cooldownMinutes: Number(cooldownMinutes),
        environment: environment.trim() || null,
        severity,
        enabled: true,
      });
      setCreateOpen(false);
      setRuleName('');
      onNotify('Alert rule created', 'Evaluation runs automatically on schedule.', 'success');
      await loadAll();
    } catch (err) {
      onNotify(
        'Failed to create rule',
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
        `Evaluated ${res.evaluatedCount} rule(s), triggered ${res.triggeredCount}, cooldown skipped ${res.skippedCooldownCount}.`,
        res.triggeredCount > 0 ? 'success' : 'neutral',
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
          description="Alert evaluation rules, cooldown history, and notification delivery."
        />
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="Sign in to manage alerts"
          description="Configure threshold rules, inspect triggered events, and control in-app or SMTP email delivery."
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
        title="Alerts"
        meta={activeProject?.name ?? undefined}
        description="Threshold evaluation rules with cooldown protection and in-app or SMTP delivery."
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
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New rule</span>
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div className="py-4 pr-4 lg:pr-6">
          <p className="text-[12.5px] text-ink-muted">Enabled rules</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {rules.filter((r) => r.enabled).length}
            <span className="text-[13px] font-normal text-ink-muted"> / {rules.length}</span>
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-6">
          <p className="text-[12.5px] text-ink-muted">Recent events</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums text-ink leading-none">
            {events.length}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-6">
          <p className="text-[12.5px] text-ink-muted">Unread inbox</p>
          <p
            className={cn(
              'mt-1.5 font-mono text-[24px] font-semibold tracking-[-0.02em] tabular-nums leading-none',
              unreadCount > 0 ? 'text-accent' : 'text-ink',
            )}
          >
            {unreadCount}
          </p>
        </div>
        <div className="py-4 pl-4 lg:pl-6">
          <p className="text-[12.5px] text-ink-muted">Email channel</p>
          <p
            className={cn(
              'mt-2 inline-flex items-center gap-1.5 text-[14px] font-medium leading-none',
              prefs?.smtpConfigured ? 'text-status-ok' : 'text-ink-secondary',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                prefs?.smtpConfigured ? 'bg-status-ok' : 'bg-line-strong',
              )}
              aria-hidden="true"
            />
            {prefs?.smtpConfigured ? 'SMTP ready' : 'Not configured'}
          </p>
        </div>
      </section>

      <div className="border-b border-line">
        <SegmentedTabs<AlertsTab>
          ariaLabel="Alerts sections"
          variant="underline"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'rules', label: 'Rules', count: rules.length },
            { id: 'events', label: 'Events', count: events.length },
            {
              id: 'inbox',
              label: 'Notifications',
              count: unreadCount > 0 ? unreadCount : undefined,
            },
            { id: 'preferences', label: 'Preferences' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadAll()} />}

      {tab === 'rules' && (
        loading && rules.length === 0 ? (
          <div className="h-32 border-b border-line bg-surface/40 animate-pulse" />
        ) : rules.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title="No alert rules configured"
            description="Create a rule for error rate spikes, error counts, p95 latency, new error groups, or reopened regressions."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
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
                  <th className="py-2.5 px-3 font-medium">Severity</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Window / Cooldown</th>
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
                        {rule.environment ?? 'all environments'}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-[13px] text-ink-secondary font-mono whitespace-nowrap">
                      {CONDITION_LABELS[rule.conditionType]} &gt;= {rule.threshold}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 text-[12.5px] font-medium',
                          severityColor(rule.severity),
                        )}
                      >
                        <span
                          className={cn('h-1.5 w-1.5 rounded-full', severityDot(rule.severity))}
                          aria-hidden="true"
                        />
                        {SEVERITY_LABELS[rule.severity]}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[12.5px] text-ink-muted whitespace-nowrap tabular-nums">
                      {rule.evaluationWindowMinutes}m / {rule.cooldownMinutes}m
                    </td>
                    <td className="py-3.5 px-3 font-mono text-[12.5px] text-ink-muted whitespace-nowrap tabular-nums">
                      {rule.lastTriggeredAt
                        ? formatTimestamp(rule.lastTriggeredAt, timezone)
                        : 'Never'}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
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

      {tab === 'events' && (
        events.length === 0 ? (
          <EmptyState
            title="No alert events yet"
            description="Triggered alerts will appear here with observed values and timestamps."
          />
        ) : (
          <div className="divide-y divide-line border-b border-line">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="py-4 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 text-[12.5px] font-medium',
                        severityColor(ev.severity),
                      )}
                    >
                      <span
                        className={cn('h-1.5 w-1.5 rounded-full', severityDot(ev.severity))}
                        aria-hidden="true"
                      />
                      {SEVERITY_LABELS[ev.severity]}
                    </span>
                    <span className="text-[13.5px] font-medium text-ink">{ev.title}</span>
                  </div>
                  <p className="text-[13px] text-ink-secondary">{ev.message}</p>
                </div>
                <span className="font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums">
                  {formatTimestamp(ev.triggeredAt, timezone)}
                </span>
              </div>
            ))}
          </div>
        )
      )}

      {tab === 'inbox' && (
        <div className="space-y-3">
          {unreadCount > 0 && (
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </Button>
            </div>
          )}
          {notifications.length === 0 ? (
            <EmptyState
              title="No notifications delivered"
              description="In-app inbox entries and email delivery attempts are recorded here."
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
                        {n.channel === 'in_app' ? 'In-app' : 'Email'}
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
                        {n.attempts > 1 ? ` (${n.attempts} attempts)` : ''}
                      </span>
                      <span className={cn('text-[13.5px] font-medium', severityColor(n.severity))}>
                        {n.title}
                      </span>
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
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleMarkRead(n.id)}
                      >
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
              Choose which channels receive alerts. Email delivery requires SMTP environment
              variables on the backend server.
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

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create alert rule"
        description="Rules are evaluated on schedule and protected by race-safe cooldown locks."
      >
        <form onSubmit={handleCreateRule} className="space-y-4">
          <Input
            label="Rule name"
            required
            value={ruleName}
            onChange={(e) => setRuleName(e.target.value)}
            placeholder="High production error rate"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Condition"
              value={conditionType}
              onChange={(e) => setConditionType(e.target.value as AlertConditionType)}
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Window (minutes)"
              type="number"
              min="1"
              max="1440"
              required
              value={windowMinutes}
              onChange={(e) => setWindowMinutes(e.target.value)}
            />
            <Input
              label="Cooldown (minutes)"
              type="number"
              min="0"
              max="10080"
              required
              value={cooldownMinutes}
              onChange={(e) => setCooldownMinutes(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as AlertSeverity)}
            >
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </Select>
            <Input
              label="Environment (optional)"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              placeholder="production"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={savingRule}>
              {savingRule ? 'Creating…' : 'Create rule'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
