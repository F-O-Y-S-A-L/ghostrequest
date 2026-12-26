import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, FolderPlus, Plus } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Input, Textarea } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { SkeletonRows } from '../components/ui/Skeleton';
import { ApiClientError, type BackendProject } from '../services/apiClient';
import { cn, formatDateShort } from '../utils/format';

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

  const detailProject = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId) ?? null
    : null;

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
          description="Projects are scoped strictly to their authenticated owner on the Ghost Request backend."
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
    return (
      <div className="space-y-8 max-w-3xl">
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
              {detailProject.status === 'active' && (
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

        <section className="space-y-3">
          <h2 className="text-[14px] font-semibold text-ink">Configuration summary</h2>
          <dl className="divide-y divide-line border-t border-b border-line text-[13px]">
            {[
              ['Project ID', detailProject.id],
              ['Slug', detailProject.slug],
              ['Owner ID', detailProject.ownerId],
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
        meta={`${projects.filter((p) => p.status === 'active').length} active`}
        description="Manage your Node.js service projects and isolation boundaries."
        actions={
          <Button variant="primary" size="sm" onClick={() => setModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>New project</span>
          </Button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={onRetry} />}

      {isLoading ? (
        <div className="border-t border-b border-line">
          <SkeletonRows rows={4} columns={4} />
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
                <th className="py-2.5 px-4 font-medium hidden sm:table-cell">Status</th>
                <th className="py-2.5 px-4 font-medium hidden md:table-cell">Created</th>
                <th className="py-2.5 pl-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {projects.map((project) => {
                const isCurrent = project.id === activeProjectId;
                return (
                  <tr
                    key={project.id}
                    onClick={() => {
                      onSelectProject(project.id);
                      onNavigate(`/projects/${project.id}`);
                    }}
                    className="group cursor-pointer hover:bg-surface-hover/50 transition-colors"
                  >
                    <td className="py-3.5 pr-4 min-w-[220px]">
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
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] hidden sm:table-cell whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium',
                          project.status === 'active' ? 'text-status-ok' : 'text-ink-muted',
                        )}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            project.status === 'active' ? 'bg-status-ok' : 'bg-line-strong',
                          )}
                          aria-hidden="true"
                        />
                        {project.status === 'active' ? 'Active' : 'Archived'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] font-mono tabular-nums text-ink-secondary hidden md:table-cell whitespace-nowrap">
                      {formatDateShort(project.createdAt)}
                    </td>
                    <td className="py-3.5 pl-4 text-right whitespace-nowrap">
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
