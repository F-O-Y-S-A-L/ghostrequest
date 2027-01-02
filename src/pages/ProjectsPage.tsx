import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, FolderPlus, Plus } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Textarea } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SkeletonRows } from '../components/ui/Skeleton';
import {
  ApiClientError,
  projectsApi,
  type BackendProject,
} from '../services/apiClient';
import { cn, formatDateShort } from '../utils/format';

type ProjectHealthSummary = Awaited<ReturnType<typeof projectsApi.summary>>[number];

interface ProjectsPageProps {
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  projects: BackendProject[];
  activeProjectId: string;
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  onCreateProject: (input: { name: string; description?: string }) => Promise<BackendProject>;
  onArchiveProject: (projectId: string) => Promise<void>;
  onRetry: () => void;
  onNavigate: (path: string) => void;
}

const HEALTH_META: Record<
  ProjectHealthSummary['healthStatus'],
  { label: string; text: string; dot: string }
> = {
  healthy: { label: 'Healthy', text: 'text-status-ok', dot: 'bg-status-ok' },
  degraded: { label: 'Degraded', text: 'text-status-warn', dot: 'bg-status-warn' },
  critical: { label: 'Critical', text: 'text-status-err', dot: 'bg-status-err' },
  no_data: { label: 'No data', text: 'text-ink-muted', dot: 'bg-line-strong' },
};

export function ProjectsPage({
  isAuthenticated,
  isLoading,
  error,
  projects,
  activeProjectId,
  selectedProjectId,
  onSelectProject,
  onCreateProject,
  onArchiveProject,
  onRetry,
  onNavigate,
}: ProjectsPageProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [summaries, setSummaries] = useState<ProjectHealthSummary[]>([]);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const loadSummaries = useCallback(async () => {
    if (!isAuthenticated) {
      setSummaries([]);
      setSummaryError(null);
      return;
    }
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const data = await projectsApi.summary();
      setSummaries(data);
    } catch (err) {
      setSummaryError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load project health summaries.',
      );
    } finally {
      setSummaryLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries, projects.length]);

  const summaryMap = useMemo(
    () => new Map(summaries.map((item) => [item.id, item])),
    [summaries],
  );

  const aggregateStats = useMemo(() => {
    const activeCount = projects.filter((p) => p.status === 'active').length;
    const totalTraces24h = summaries.reduce((acc, s) => acc + s.traces24h, 0);
    const totalOpenIssues = summaries.reduce((acc, s) => acc + s.openIssues, 0);
    const totalIncidents = summaries.reduce((acc, s) => acc + s.activeIncidents, 0);
    const criticalCount = summaries.filter((s) => s.healthStatus === 'critical').length;
    return { activeCount, totalTraces24h, totalOpenIssues, totalIncidents, criticalCount };
  }, [projects, summaries]);

  const detailProject = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId) ?? null
    : null;
  const detailSummary = detailProject ? summaryMap.get(detailProject.id) ?? null : null;
  const detailCanAdmin =
    !detailSummary || detailSummary.role === 'OWNER' || detailSummary.role === 'ADMIN';

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setFormError('Enter a project name of at least 2 characters.');
      return;
    }
    setFormError(undefined);
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const created = await onCreateProject({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      setName('');
      setDescription('');
      setModalOpen(false);
      await loadSummaries();
      onNavigate(`/projects/${created.id}`);
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to create project.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleArchive = async () => {
    if (!detailProject) return;
    setIsSubmitting(true);
    try {
      await onArchiveProject(detailProject.id);
      setArchiveConfirmOpen(false);
      await loadSummaries();
      onNavigate('/projects');
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to archive project.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Projects"
          description="Sign in to create and manage projects stored in MongoDB."
        />
        <EmptyState
          icon={<FolderPlus className="h-5 w-5" />}
          title="Authentication required"
          description="Projects are scoped strictly to their authenticated owner or organization on the Ghost Request backend."
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/auth/login')}>
              Sign in
            </Button>
          }
          secondaryAction={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/auth/register')}>
              Create account
            </Button>
          }
        />
      </div>
    );
  }

  if (selectedProjectId && detailProject) {
    const health = detailSummary ? HEALTH_META[detailSummary.healthStatus] : null;
    return (
      <div className="space-y-8 max-w-4xl">
        <div className="space-y-4 border-b border-line pb-5">
          <button
            type="button"
            onClick={() => onNavigate('/projects')}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Projects</span>
          </button>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">
                {detailProject.name}
              </h1>
              <p className="text-[13.5px] text-ink-secondary">
                {detailProject.description || 'No description provided.'}
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-1 text-[12.5px] text-ink-muted">
                <span className="font-mono">{detailProject.slug}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 font-medium',
                    detailProject.status === 'active' ? 'text-status-ok' : 'text-ink-muted',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      detailProject.status === 'active' ? 'bg-status-ok' : 'bg-line-strong',
                    )}
                    aria-hidden="true"
                  />
                  {detailProject.status === 'active' ? 'Active' : 'Archived'}
                </span>
                {health && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={cn('inline-flex items-center gap-1.5 font-medium', health.text)}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', health.dot)} aria-hidden="true" />
                      {health.label}
                    </span>
                  </>
                )}
                {detailSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[12px]">Role: {detailSummary.role}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  onSelectProject(detailProject.id);
                  onNavigate('/traces');
                }}
              >
                View traces
              </Button>
              {detailCanAdmin && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onSelectProject(detailProject.id);
                    onNavigate('/api-keys');
                  }}
                >
                  API keys
                </Button>
              )}
              {detailProject.status === 'active' && detailCanAdmin && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setArchiveConfirmOpen(true)}
                >
                  Archive
                </Button>
              )}
            </div>
          </div>
        </div>

        {detailSummary && (
          <section className="space-y-3">
            <h2 className="text-[14px] font-semibold text-ink">24-hour health summary</h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 border-t border-b border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
              {[
                ['Traces (24h)', detailSummary.traces24h.toLocaleString()],
                ['Error rate', `${detailSummary.errorRate24h.toFixed(2)}%`],
                ['Open issues', String(detailSummary.openIssues)],
                ['Active incidents', String(detailSummary.activeIncidents)],
                ['Active API keys', String(detailSummary.activeApiKeys)],
              ].map(([label, val]) => (
                <div key={label} className="px-4 py-3 first:pl-0">
                  <p className="text-[12px] text-ink-muted">{label}</p>
                  <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-ink">
                    {val}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-[14px] font-semibold text-ink">Configuration summary</h2>
          <dl className="divide-y divide-line border-t border-b border-line text-[13px]">
            {[
              ['Project ID', detailProject.id],
              ['Slug', detailProject.slug],
              ['Owner ID', detailProject.ownerId],
              ['Organization ID', detailSummary?.organizationId ?? detailProject.organizationId ?? 'Personal project'],
              [
                'Environments',
                (detailSummary?.environments ?? detailProject.environments ?? ['production', 'staging', 'development']).join(', '),
              ],
              ['Status', detailProject.status === 'active' ? 'Active' : 'Archived'],
              ['Created', formatDateShort(detailProject.createdAt)],
              ['Last updated', formatDateShort(detailProject.updatedAt)],
            ].map(([label, val]) => (
              <div key={label} className="grid grid-cols-3 gap-4 py-3">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="col-span-2 font-mono text-[12.5px] text-ink break-all">
                  {val}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <Modal
          open={archiveConfirmOpen}
          onClose={() => setArchiveConfirmOpen(false)}
          title="Archive project?"
          description={`"${detailProject.name}" will be archived (soft deleted). Existing records remain preserved in the database.`}
        >
          {submitError && (
            <div className="mb-3 rounded-md border border-status-err/30 bg-status-err-bg px-3 py-2 text-[12.5px] text-status-err">
              {submitError}
            </div>
          )}
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setArchiveConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={isSubmitting} onClick={handleArchive}>
              {isSubmitting ? 'Archiving…' : 'Archive project'}
            </Button>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        meta={`${aggregateStats.activeCount} active`}
        description="Manage your service projects, health summaries, environments, and isolation boundaries."
        actions={
          <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>New project</span>
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}
      {summaryError && (
        <ErrorBanner message={summaryError} onRetry={() => void loadSummaries()} />
      )}

      {projects.length > 0 && !summaryLoading && summaries.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-b border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
          <div className="px-4 py-3 first:pl-0">
            <p className="text-[12px] text-ink-muted">Traces (24h)</p>
            <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-ink">
              {aggregateStats.totalTraces24h.toLocaleString()}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[12px] text-ink-muted">Open issues</p>
            <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-ink">
              {aggregateStats.totalOpenIssues}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[12px] text-ink-muted">Active incidents</p>
            <p className="mt-1 text-[18px] font-semibold font-mono tabular-nums text-ink">
              {aggregateStats.totalIncidents}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[12px] text-ink-muted">Critical projects</p>
            <p
              className={cn(
                'mt-1 text-[18px] font-semibold font-mono tabular-nums',
                aggregateStats.criticalCount > 0 ? 'text-status-err' : 'text-ink',
              )}
            >
              {aggregateStats.criticalCount}
            </p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={4} columns={6} />
        </div>
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderPlus className="h-5 w-5" />}
          title="No projects yet"
          description="Create your first Ghost Request project to begin generating scoped API keys."
          action={
            <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
              Create project
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto border-t border-b border-line">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[12px] font-medium text-ink-muted">
                <th className="py-2.5 pr-4 font-medium">Project</th>
                <th className="py-2.5 px-3 font-medium">Health</th>
                <th className="py-2.5 px-3 font-medium hidden md:table-cell text-right">Traces (24h)</th>
                <th className="py-2.5 px-3 font-medium hidden lg:table-cell text-right">Error rate</th>
                <th className="py-2.5 px-3 font-medium hidden lg:table-cell text-right">Issues / Incidents</th>
                <th className="py-2.5 px-3 font-medium hidden xl:table-cell">Role</th>
                <th className="py-2.5 pl-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {projects.map((project) => {
                const isCurrent = project.id === activeProjectId;
                const summary = summaryMap.get(project.id);
                const health = summary ? HEALTH_META[summary.healthStatus] : null;
                const canAdmin =
                  !summary || summary.role === 'OWNER' || summary.role === 'ADMIN';
                return (
                  <tr
                    key={project.id}
                    onClick={() => {
                      onSelectProject(project.id);
                      onNavigate(`/projects/${project.id}`);
                    }}
                    className="group cursor-pointer hover:bg-surface-hover/50 transition-colors"
                  >
                    <td className="py-3.5 pr-4 min-w-[200px]">
                      <p className="text-[13.5px] font-medium text-ink group-hover:text-accent transition-colors">
                        {project.name}
                        {isCurrent && (
                          <span className="ml-2 text-[12px] font-normal text-ink-muted">
                            Selected
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-[12px] font-mono text-ink-muted">
                        {project.slug}
                        {project.status === 'archived' ? ' · archived' : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] whitespace-nowrap">
                      {health ? (
                        <span className={cn('inline-flex items-center gap-1.5 font-medium', health.text)}>
                          <span className={cn('h-1.5 w-1.5 rounded-full', health.dot)} aria-hidden="true" />
                          {health.label}
                        </span>
                      ) : summaryLoading ? (
                        <span className="text-ink-muted">Loading…</span>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] font-mono tabular-nums text-ink-secondary hidden md:table-cell text-right whitespace-nowrap">
                      {summary ? summary.traces24h.toLocaleString() : '—'}
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] font-mono tabular-nums text-ink-secondary hidden lg:table-cell text-right whitespace-nowrap">
                      {summary ? `${summary.errorRate24h.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-3.5 px-3 text-[12.5px] font-mono tabular-nums text-ink-secondary hidden lg:table-cell text-right whitespace-nowrap">
                      {summary ? `${summary.openIssues} / ${summary.activeIncidents}` : '—'}
                    </td>
                    <td className="py-3.5 px-3 text-[12px] font-mono text-ink-muted hidden xl:table-cell whitespace-nowrap">
                      {summary ? summary.role : '—'}
                    </td>
                    <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectProject(project.id);
                            onNavigate('/traces');
                          }}
                          className="rounded-md px-2 py-1 text-[12.5px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer hidden sm:inline-flex"
                        >
                          Traces
                        </button>
                        {canAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectProject(project.id);
                              onNavigate('/api-keys');
                            }}
                            className="rounded-md px-2 py-1 text-[12.5px] font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink transition-colors cursor-pointer hidden sm:inline-flex"
                          >
                            Keys
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectProject(project.id);
                            onNavigate(`/projects/${project.id}`);
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12.5px] font-medium text-accent hover:bg-accent-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 transition-colors cursor-pointer"
                        >
                          <span>Details</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setSubmitError(null);
        }}
        title="Create project"
        description="Creates an owner-scoped project in your Ghost Request backend."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Project name"
            placeholder="Orders API"
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={formError}
            disabled={isSubmitting}
            autoFocus
          />

          <Textarea
            label="Description"
            placeholder="What requests does this service handle?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={isSubmitting}
          />

          {submitError && (
            <div
              role="alert"
              className="rounded-md border border-status-err/30 bg-status-err-bg px-3 py-2 text-[12.5px] text-status-err"
            >
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Creating…' : 'Create project'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
