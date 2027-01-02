import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Link2,
  MessageSquarePlus,
  Plus,
  Siren,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Select, Textarea } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import {
  ApiClientError,
  incidentsApi,
  type IncidentInvestigationResponse,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentView,
} from '../services/apiClient';
import type { Project } from '../types';
import { cn, formatTimestamp } from '../utils/format';

interface IncidentsPageProps {
  isAuthenticated: boolean;
  activeProject: Project | null;
  activeEnvironment?: string;
  initialIncidentId?: string;
  timezone: 'UTC' | 'local';
  onNotify: (title: string, description?: string, tone?: 'neutral' | 'success' | 'error') => void;
  onNavigate: (path: string) => void;
}

const STATUS_LABELS: Record<IncidentStatus, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

function severityColor(severity: IncidentSeverity | string): string {
  if (severity === 'critical') return 'text-status-err';
  if (severity === 'high' || severity === 'medium') return 'text-status-warn';
  return 'text-accent';
}

function statusColor(status: IncidentStatus | string): string {
  if (status === 'resolved') return 'text-status-ok';
  if (status === 'monitoring') return 'text-accent';
  if (status === 'identified') return 'text-status-warn';
  return 'text-status-err';
}

export function IncidentsPage({
  isAuthenticated,
  activeProject,
  activeEnvironment = 'all',
  initialIncidentId,
  timezone,
  onNotify,
  onNavigate,
}: IncidentsPageProps) {
  const [incidents, setIncidents] = useState<IncidentView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');

  const [selectedId, setSelectedId] = useState<string | null>(initialIncidentId ?? null);
  const [investigation, setInvestigation] = useState<IncidentInvestigationResponse | null>(null);
  const [invLoading, setInvLoading] = useState(false);

  // Create incident modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('high');
  const [environment, setEnvironment] = useState('production');
  const [services, setServices] = useState('');
  const [assigneeEmail, setAssigneeEmail] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [deploymentVersion, setDeploymentVersion] = useState('');
  const [creating, setCreating] = useState(false);

  // Update & note state
  const [noteText, setNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [editAssigneeEmail, setEditAssigneeEmail] = useState('');
  const [editAssigneeName, setEditAssigneeName] = useState('');
  const [linkKind, setLinkKind] = useState<'alert' | 'issue' | 'trace' | 'release'>('trace');
  const [linkRefId, setLinkRefId] = useState('');
  const [linking, setLinking] = useState(false);

  useEffect(() => {
    if (initialIncidentId) setSelectedId(initialIncidentId);
  }, [initialIncidentId]);

  const loadList = useCallback(async () => {
    if (!isAuthenticated || !activeProject) {
      setIncidents([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await incidentsApi.list({
        projectId: activeProject.id,
        status: statusFilter === 'all' ? undefined : (statusFilter as IncidentStatus),
        severity: severityFilter === 'all' ? undefined : (severityFilter as IncidentSeverity),
        environment: activeEnvironment === 'all' ? undefined : activeEnvironment,
        limit: 40,
      });
      setIncidents(res.items);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load incidents.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, activeProject, activeEnvironment, statusFilter, severityFilter]);

  const loadInvestigation = useCallback(async () => {
    if (!isAuthenticated || !activeProject || !selectedId) {
      setInvestigation(null);
      return;
    }
    setInvLoading(true);
    try {
      const res = await incidentsApi.getInvestigation(activeProject.id, selectedId);
      setInvestigation(res);
      setEditAssigneeEmail(res.incident.assigneeEmail ?? '');
      setEditAssigneeName(res.incident.assigneeName ?? '');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load incident investigation.',
      );
      setInvestigation(null);
    } finally {
      setInvLoading(false);
    }
  }, [isAuthenticated, activeProject, selectedId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void loadInvestigation();
  }, [loadInvestigation]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !title.trim()) return;
    setCreating(true);
    try {
      const created = await incidentsApi.create({
        projectId: activeProject.id,
        title: title.trim(),
        summary: summary.trim(),
        severity,
        environment: environment.trim() || 'production',
        affectedServices: services
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        assigneeEmail: assigneeEmail.trim() || null,
        assigneeName: assigneeName.trim() || null,
        deploymentVersion: deploymentVersion.trim() || null,
      });
      setCreateOpen(false);
      setTitle('');
      setSummary('');
      setServices('');
      setAssigneeEmail('');
      setAssigneeName('');
      setDeploymentVersion('');
      onNotify('Incident created', created.title, 'success');
      await loadList();
      setSelectedId(created.id);
    } catch (err) {
      onNotify('Create failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateIncident = async (patch: {
    status?: IncidentStatus;
    severity?: IncidentSeverity;
    assigneeEmail?: string | null;
    assigneeName?: string | null;
  }) => {
    if (!activeProject || !selectedId) return;
    try {
      await incidentsApi.update(selectedId, {
        projectId: activeProject.id,
        ...patch,
      });
      onNotify('Incident updated', undefined, 'success');
      await Promise.all([loadInvestigation(), loadList()]);
    } catch (err) {
      onNotify('Update failed', err instanceof ApiClientError ? err.message : undefined, 'error');
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !selectedId || !noteText.trim()) return;
    setAddingNote(true);
    try {
      await incidentsApi.addNote(selectedId, activeProject.id, noteText.trim());
      setNoteText('');
      onNotify('Note added', 'Logged to incident timeline.', 'success');
      await loadInvestigation();
    } catch (err) {
      onNotify('Failed to add note', err instanceof ApiClientError ? err.message : undefined, 'error');
    } finally {
      setAddingNote(false);
    }
  };

  const handleLinkArtifact = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject || !selectedId || !linkRefId.trim()) return;
    setLinking(true);
    try {
      await incidentsApi.linkArtifact(selectedId, activeProject.id, linkKind, linkRefId.trim());
      setLinkRefId('');
      onNotify('Artifact linked', `${linkKind} attached to incident.`, 'success');
      await loadInvestigation();
    } catch (err) {
      onNotify(
        'Link failed',
        err instanceof ApiClientError ? err.message : 'Check the ID format.',
        'error',
      );
    } finally {
      setLinking(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Incidents"
          description="Coordinate incident response with linked alerts, traces, deployments, and root cause analysis."
        />
        <EmptyState
          icon={<Siren className="h-5 w-5" />}
          title="Sign in to manage incidents"
          description="Track active investigations, assign owners, maintain chronological timelines, and inspect linked telemetry evidence."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
        />
      </div>
    );
  }

  if (selectedId && investigation) {
    const inc = investigation.incident;
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelectedId(null);
              setInvestigation(null);
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All incidents</span>
          </Button>
        </div>

        <PageHeader
          title={inc.title}
          meta={`${inc.environment}${inc.deploymentVersion ? ` · ${inc.deploymentVersion}` : ''}`}
          description={inc.summary || 'No summary provided.'}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Incident status"
                value={inc.status}
                onChange={(e) =>
                  void handleUpdateIncident({ status: e.target.value as IncidentStatus })
                }
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-medium text-ink"
              >
                {Object.entries(STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Incident severity"
                value={inc.severity}
                onChange={(e) =>
                  void handleUpdateIncident({ severity: e.target.value as IncidentSeverity })
                }
                className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] font-medium text-ink"
              >
                {Object.entries(SEVERITY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          }
        />

        <section className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
          <div className="py-3.5 pr-4">
            <p className="text-[12px] text-ink-muted">Status</p>
            <p className={cn('mt-1 text-[14px] font-medium', statusColor(inc.status))}>
              {STATUS_LABELS[inc.status]}
            </p>
          </div>
          <div className="py-3.5 pl-4 lg:px-5">
            <p className="text-[12px] text-ink-muted">Severity</p>
            <p className={cn('mt-1 text-[14px] font-medium', severityColor(inc.severity))}>
              {SEVERITY_LABELS[inc.severity]}
            </p>
          </div>
          <div className="py-3.5 pr-4 lg:px-5">
            <p className="text-[12px] text-ink-muted">Started</p>
            <p className="mt-1 font-mono text-[12.5px] text-ink">
              {formatTimestamp(inc.startedAt, timezone)}
            </p>
          </div>
          <div className="py-3.5 pl-4 lg:pl-5">
            <p className="text-[12px] text-ink-muted">Affected services</p>
            <p className="mt-1 font-mono text-[12.5px] text-ink truncate">
              {inc.affectedServices.length > 0 ? inc.affectedServices.join(', ') : 'None tagged'}
            </p>
          </div>
        </section>

        <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
          <div className="space-y-8 min-w-0">
            {/* AI Root Cause Analysis */}
            {investigation.aiInvestigations.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-ink">
                  Linked AI root cause analysis
                </h2>
                <div className="divide-y divide-line border-t border-b border-line">
                  {investigation.aiInvestigations.map((ai) => (
                    <div key={ai.id} className="py-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-ink">
                          {ai.rootCause || ai.summary}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onNavigate(`/issues/${encodeURIComponent(ai.issueId)}`)
                          }
                          className="text-[12px] text-accent hover:underline cursor-pointer"
                        >
                          Open issue
                        </button>
                      </div>
                      <p className="text-[12.5px] text-ink-secondary">{ai.summary}</p>
                      {ai.suggestedFixes.length > 0 && (
                        <ul className="list-disc pl-5 text-[12.5px] text-ink-secondary space-y-0.5">
                          {ai.suggestedFixes.slice(0, 4).map((fix, idx) => (
                            <li key={idx}>{fix}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Investigation Timeline */}
            <section className="space-y-3">
              <h2 className="text-[15px] font-semibold text-ink">Timeline & updates</h2>
              <form onSubmit={handleAddNote} className="space-y-2">
                <Textarea
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Record an investigation finding, mitigation step, or status update…"
                  className="min-h-[72px]"
                />
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" size="sm" disabled={addingNote}>
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    <span>{addingNote ? 'Posting…' : 'Add note'}</span>
                  </Button>
                </div>
              </form>

              <div className="divide-y divide-line border-t border-b border-line">
                {inc.timeline.map((entry) => (
                  <div key={entry.id} className="py-3 flex flex-col gap-1 sm:flex-row sm:justify-between">
                    <div className="min-w-0">
                      <span className="font-mono text-[11.5px] text-ink-muted uppercase mr-2">
                        {entry.type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[13px] text-ink">{entry.message}</span>
                      {entry.actorLabel && (
                        <span className="ml-2 text-[12px] text-ink-muted">
                          ({entry.actorLabel})
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums">
                      {formatTimestamp(entry.at, timezone)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Related Traces & Errors */}
            <section className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2">
                <h3 className="text-[14px] font-semibold text-ink">
                  Related traces ({investigation.traces.length})
                </h3>
                {investigation.traces.length === 0 ? (
                  <p className="text-[12.5px] text-ink-muted">No traces linked yet.</p>
                ) : (
                  <div className="divide-y divide-line border-t border-b border-line">
                    {investigation.traces.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onNavigate(`/traces/${encodeURIComponent(t.traceId)}`)}
                        className="w-full py-2.5 text-left hover:bg-surface-hover/50 transition-colors cursor-pointer"
                      >
                        <p className="text-[12.5px] font-mono text-ink truncate">
                          {t.operationName}
                        </p>
                        <p className="text-[11.5px] font-mono text-ink-muted">
                          {t.serviceName} · {t.statusCode} · {t.duration}ms
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h3 className="text-[14px] font-semibold text-ink">
                  Related errors ({investigation.errors.length})
                </h3>
                {investigation.errors.length === 0 ? (
                  <p className="text-[12.5px] text-ink-muted">No errors linked yet.</p>
                ) : (
                  <div className="divide-y divide-line border-t border-b border-line">
                    {investigation.errors.map((err) => (
                      <button
                        key={err.id}
                        type="button"
                        onClick={() => onNavigate(`/errors/${encodeURIComponent(err.id)}`)}
                        className="w-full py-2.5 text-left hover:bg-surface-hover/50 transition-colors cursor-pointer"
                      >
                        <p className="text-[12.5px] font-medium text-ink truncate">{err.title}</p>
                        <p className="text-[11.5px] font-mono text-ink-muted">
                          ×{err.occurrenceCount} · {formatTimestamp(err.lastSeenAt, timezone)}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Related Logs */}
            {investigation.logs.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-[14px] font-semibold text-ink">
                  Correlated WARN/ERROR logs ({investigation.logs.length})
                </h3>
                <div className="divide-y divide-line border-t border-b border-line font-mono text-[12px]">
                  {investigation.logs.map((l) => (
                    <div key={l.id} className="py-2 flex flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={
                            l.level === 'ERROR' ? 'text-status-err' : 'text-status-warn'
                          }
                        >
                          {l.level} · {l.serviceName}
                        </span>
                        <span className="text-ink-muted tabular-nums">
                          {formatTimestamp(l.timestamp, timezone)}
                        </span>
                      </div>
                      <p className="text-ink-secondary break-words">{l.message}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right sidebar: Assignee, Links, Dependencies, Releases */}
          <aside className="space-y-6">
            <div className="space-y-3 border-b border-line pb-5">
              <h3 className="text-[13.5px] font-semibold text-ink">Assignee</h3>
              <Input
                label="Name"
                value={editAssigneeName}
                onChange={(e) => setEditAssigneeName(e.target.value)}
                placeholder="On-call engineer"
              />
              <Input
                label="Email"
                type="email"
                value={editAssigneeEmail}
                onChange={(e) => setEditAssigneeEmail(e.target.value)}
                placeholder="engineer@company.com"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void handleUpdateIncident({
                    assigneeName: editAssigneeName.trim() || null,
                    assigneeEmail: editAssigneeEmail.trim() || null,
                  })
                }
              >
                Save assignee
              </Button>
            </div>

            <form onSubmit={handleLinkArtifact} className="space-y-3 border-b border-line pb-5">
              <h3 className="text-[13.5px] font-semibold text-ink">Link evidence</h3>
              <Select
                label="Type"
                value={linkKind}
                onChange={(e) =>
                  setLinkKind(e.target.value as 'alert' | 'issue' | 'trace' | 'release')
                }
              >
                <option value="trace">Trace ID</option>
                <option value="issue">Issue ID</option>
                <option value="alert">Alert Event ID</option>
                <option value="release">Release ID</option>
              </Select>
              <Input
                label="Reference ID"
                value={linkRefId}
                onChange={(e) => setLinkRefId(e.target.value)}
                placeholder="Paste ID…"
              />
              <Button type="submit" variant="secondary" size="sm" disabled={linking}>
                <Link2 className="h-3.5 w-3.5" />
                <span>{linking ? 'Linking…' : 'Link artifact'}</span>
              </Button>
            </form>

            <div className="space-y-2 border-b border-line pb-5">
              <h3 className="text-[13.5px] font-semibold text-ink">
                Linked alerts ({investigation.alerts.length})
              </h3>
              {investigation.alerts.length === 0 ? (
                <p className="text-[12px] text-ink-muted">No linked alerts.</p>
              ) : (
                investigation.alerts.map((a) => (
                  <div key={a.id} className="text-[12.5px] py-1">
                    <p className="text-ink font-medium">{a.title}</p>
                    <p className="text-[11.5px] font-mono text-ink-muted">
                      {a.priority} · {a.status} · ×{a.occurrenceCount}
                    </p>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2 border-b border-line pb-5">
              <h3 className="text-[13.5px] font-semibold text-ink">
                Recent deployments ({investigation.releases.length})
              </h3>
              {investigation.releases.length === 0 ? (
                <p className="text-[12px] text-ink-muted">No releases found.</p>
              ) : (
                investigation.releases.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onNavigate(`/releases?id=${encodeURIComponent(r.id)}`)}
                    className="block w-full text-left py-1 text-[12.5px] hover:text-accent cursor-pointer"
                  >
                    <span className="font-mono text-ink">{r.version}</span>
                    <span className="ml-2 text-[11.5px] text-ink-muted">
                      {r.environment} · {formatTimestamp(r.deployedAt, timezone)}
                    </span>
                  </button>
                ))
              )}
            </div>

            {investigation.dependencies.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-[13.5px] font-semibold text-ink">
                  Service dependencies ({investigation.dependencies.length})
                </h3>
                {investigation.dependencies.map((d) => (
                  <div key={d.id} className="text-[12px] font-mono text-ink-secondary py-1">
                    {d.sourceName} → {d.targetName}
                    <span className="ml-2 text-ink-muted">
                      ({d.errorCount}/{d.callCount} errs)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incidents"
        meta={activeProject?.name ?? undefined}
        description="Incident lifecycle, chronological timelines, assignments, and linked telemetry investigations."
        actions={
          <Button
            variant="primary"
            size="sm"
            disabled={!activeProject}
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New incident</span>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter by incident status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
        >
          <option value="all">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by incident severity"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="h-8 rounded-md border border-line bg-surface px-2.5 text-[12.5px] text-ink"
        >
          <option value="all">All severities</option>
          {Object.entries(SEVERITY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadList()} />}

      {(loading || invLoading) && incidents.length === 0 ? (
        <div className="h-32 border-b border-line bg-surface/40 animate-pulse" />
      ) : incidents.length === 0 ? (
        <EmptyState
          icon={<Siren className="h-5 w-5" />}
          title="No incidents recorded"
          description="Create an incident manually or select active alerts on the Alerts page to promote them into an incident."
          action={
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              Create incident
            </Button>
          }
        />
      ) : (
        <div className="divide-y divide-line border-t border-b border-line">
          {incidents.map((inc) => (
            <button
              key={inc.id}
              type="button"
              onClick={() => setSelectedId(inc.id)}
              className="w-full py-4 text-left hover:bg-surface-hover/50 transition-colors flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between cursor-pointer"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-medium">
                  <span className={severityColor(inc.severity)}>
                    {SEVERITY_LABELS[inc.severity]}
                  </span>
                  <span className={statusColor(inc.status)}>{STATUS_LABELS[inc.status]}</span>
                  <span className="font-mono text-ink-muted">{inc.environment}</span>
                  {inc.deploymentVersion && (
                    <span className="font-mono text-ink-muted">{inc.deploymentVersion}</span>
                  )}
                </div>
                <p className="text-[14.5px] font-medium text-ink">{inc.title}</p>
                {inc.summary && (
                  <p className="text-[13px] text-ink-secondary line-clamp-2">{inc.summary}</p>
                )}
                <p className="text-[12px] font-mono text-ink-muted">
                  {inc.alertEventIds.length} alert(s) · {inc.issueIds.length} issue(s) ·{' '}
                  {inc.timeline.length} timeline event(s)
                  {inc.assigneeEmail ? ` · Owner: ${inc.assigneeName || inc.assigneeEmail}` : ''}
                </p>
              </div>
              <span className="font-mono text-[12px] text-ink-muted whitespace-nowrap tabular-nums">
                {formatTimestamp(inc.startedAt, timezone)}
              </span>
            </button>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create incident"
        description="Start a structured investigation with timeline tracking and linked telemetry."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Checkout API elevated 5xx rate"
          />
          <Textarea
            label="Summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Observed impact and initial hypothesis…"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}
            >
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </Select>
            <Input
              label="Environment"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              placeholder="production"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Affected services (comma-separated)"
              value={services}
              onChange={(e) => setServices(e.target.value)}
              placeholder="api-gateway, payments"
            />
            <Input
              label="Related deployment version"
              value={deploymentVersion}
              onChange={(e) => setDeploymentVersion(e.target.value)}
              placeholder="v2.4.1"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Assignee name (optional)"
              value={assigneeName}
              onChange={(e) => setAssigneeName(e.target.value)}
            />
            <Input
              label="Assignee email (optional)"
              type="email"
              value={assigneeEmail}
              onChange={(e) => setAssigneeEmail(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={creating}>
              {creating ? 'Creating…' : 'Create incident'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
