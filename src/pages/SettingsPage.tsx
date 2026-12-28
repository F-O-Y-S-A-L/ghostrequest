import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { PasswordInput } from '../components/auth/PasswordInput';
import { SocialAuthButtons } from '../components/auth/SocialAuthButtons';
import { Button } from '../components/ui/Button';
import { Input, Select, Textarea } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import {
  ApiClientError,
  opsApi,
  type PlatformLimitsResponse,
} from '../services/apiClient';
import type { Project, TableDensity, ThemeMode, UserProfile, WorkspacePreferences } from '../types';
import { cn } from '../utils/format';

interface SettingsPageProps {
  isAuthenticated?: boolean;
  user: UserProfile;
  activeProject: Project | null;
  preferences: WorkspacePreferences;
  onUpdateUser: (patch: Partial<UserProfile>) => void;
  onUpdateProject: (id: string, patch: Partial<Project>) => void;
  onDeleteProject: (id: string) => void;
  onPermanentDeleteProject?: (id: string) => Promise<void>;
  onDeleteAccount?: (payload: {
    confirmation: 'DELETE';
    password?: string;
    reauthToken?: string;
  }) => Promise<void>;
  onUpdatePreferences: (patch: Partial<WorkspacePreferences>) => void;
  onResetWorkspace: () => void;
}

type SettingsTab = 'account' | 'project' | 'limits' | 'preferences';

const SETTINGS_SECTIONS: { id: SettingsTab; label: string; description: string }[] = [
  { id: 'account', label: 'Account', description: 'Profile & account deletion' },
  { id: 'project', label: 'Project', description: 'Thresholds & lifecycle' },
  { id: 'limits', label: 'Usage limits', description: 'Server-enforced caps' },
  { id: 'preferences', label: 'Preferences', description: 'Appearance & display' },
];

export function SettingsPage({
  isAuthenticated = false,
  user,
  activeProject,
  preferences,
  onUpdateUser,
  onUpdateProject,
  onDeleteProject,
  onPermanentDeleteProject,
  onDeleteAccount,
  onUpdatePreferences,
  onResetWorkspace,
}: SettingsPageProps) {
  const [tab, setTab] = useState<SettingsTab>('account');

  // Account form state
  const [fullName, setFullName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [organization, setOrganization] = useState(user.organization);
  const [role, setRole] = useState(user.role);

  // Project form state
  const [projName, setProjName] = useState(activeProject?.name ?? '');
  const [projDesc, setProjDesc] = useState(activeProject?.description ?? '');
  const [retention, setRetention] = useState(
    activeProject?.traceRetentionDays ? String(activeProject.traceRetentionDays) : '',
  );
  const [sampleRate, setSampleRate] = useState(String(activeProject?.sampleRatePercent ?? 100));
  const [slowThreshold, setSlowThreshold] = useState(
    activeProject?.slowTraceThresholdMs ? String(activeProject.slowTraceThresholdMs) : '',
  );
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmPermProjectOpen, setConfirmPermProjectOpen] = useState(false);
  const [permProjectInput, setPermProjectInput] = useState('');
  const [confirmDeleteAccountOpen, setConfirmDeleteAccountOpen] = useState(false);
  const [deleteAccountInput, setDeleteAccountInput] = useState('');
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deleteReauthToken, setDeleteReauthToken] = useState<string | null>(null);
  const [deleteReauthProvider, setDeleteReauthProvider] = useState<'google' | 'github' | null>(
    null,
  );
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);

  const authProviders = user.authProviders ?? [];
  const hasPasswordAuth = authProviders.length === 0 || authProviders.includes('password');
  const oauthDeleteProviders = authProviders.filter(
    (p): p is 'google' | 'github' => p === 'google' || p === 'github',
  );

  // Real configured usage limits (never fake quotas)
  const [limits, setLimits] = useState<PlatformLimitsResponse | null>(null);
  const [limitsLoading, setLimitsLoading] = useState(false);
  const [limitsError, setLimitsError] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== 'limits' || !isAuthenticated) return;
    let cancelled = false;
    setLimitsLoading(true);
    setLimitsError(null);
    void opsApi
      .limits()
      .then((data) => {
        if (!cancelled) setLimits(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setLimitsError(
            err instanceof ApiClientError ? err.message : 'Unable to load platform limits.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLimitsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isAuthenticated]);

  useEffect(() => {
    setFullName(user.name);
    setEmail(user.email);
    setOrganization(user.organization);
    setRole(user.role);
  }, [user]);

  useEffect(() => {
    setProjName(activeProject?.name ?? '');
    setProjDesc(activeProject?.description ?? '');
    setRetention(
      activeProject?.traceRetentionDays ? String(activeProject.traceRetentionDays) : '',
    );
    setSampleRate(String(activeProject?.sampleRatePercent ?? 100));
    setSlowThreshold(
      activeProject?.slowTraceThresholdMs ? String(activeProject.slowTraceThresholdMs) : '',
    );
  }, [activeProject]);

  const handleSaveAccount = (e: FormEvent) => {
    e.preventDefault();
    onUpdateUser({
      name: fullName.trim() || user.name,
      email: email.trim() || user.email,
      organization: organization.trim() || user.organization,
      role: role.trim() || user.role,
    });
  };

  const handleSaveProject = (e: FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    const parsedThreshold = slowThreshold.trim() ? Number(slowThreshold) : null;
    const parsedRetention = retention.trim() ? Number(retention) : null;
    const validRetention =
      parsedRetention !== null &&
      Number.isFinite(parsedRetention) &&
      parsedRetention >= 1 &&
      parsedRetention <= 365
        ? Math.round(parsedRetention)
        : null;
    onUpdateProject(activeProject.id, {
      name: projName.trim() || activeProject.name,
      description: projDesc.trim(),
      retentionDays: validRetention ?? activeProject.retentionDays,
      traceRetentionDays: validRetention,
      sampleRatePercent: Number(sampleRate),
      slowTraceThresholdMs:
        parsedThreshold !== null && Number.isFinite(parsedThreshold) && parsedThreshold > 0
          ? Math.round(parsedThreshold)
          : null,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description={
          isAuthenticated
            ? 'Manage your project configuration, server-enforced limits, data deletion, and interface preferences.'
            : 'Manage local preview preferences. Sign in to edit backend project settings, view limits, or delete account data.'
        }
      />

      <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-12">
        <nav
          aria-label="Settings sections"
          className="flex gap-1 overflow-x-auto border-b border-line pb-0 lg:w-52 lg:shrink-0 lg:flex-col lg:border-b-0 lg:gap-0.5"
        >
          {SETTINGS_SECTIONS.map((section) => {
            const active = tab === section.id;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => setTab(section.id)}
                className={cn(
                  'relative shrink-0 px-3 py-2.5 text-left transition-colors cursor-pointer lg:rounded-md lg:py-2',
                  active
                    ? 'text-ink lg:bg-surface-elevated'
                    : 'text-ink-muted hover:text-ink lg:hover:bg-surface-hover',
                )}
              >
                <span className={cn('block text-[13.5px]', active ? 'font-medium' : 'font-normal')}>
                  {section.label}
                </span>
                <span className="hidden lg:block text-[12px] text-ink-muted mt-0.5">
                  {section.description}
                </span>
                {active && (
                  <span
                    className="absolute inset-x-0 bottom-0 h-[1.5px] bg-accent lg:hidden"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 max-w-2xl space-y-8">
          {tab === 'account' && (
            <>
              <form onSubmit={handleSaveAccount} className="space-y-5">
                <div className="space-y-1 border-b border-line pb-4">
                  <h2 className="text-[15px] font-semibold text-ink">Account profile</h2>
                  <p className="text-[13px] text-ink-secondary">
                    {isAuthenticated
                      ? 'Signed-in profile details loaded from your account. Profile editing is not yet available in this beta.'
                      : 'Displayed across your local preview workspace.'}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label="Full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    disabled={isAuthenticated}
                  />
                  <Input
                    label="Email address"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isAuthenticated}
                  />
                  <Input
                    label="Organization"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    disabled={isAuthenticated}
                  />
                  <Input
                    label="Role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    disabled={isAuthenticated}
                  />
                </div>

                {!isAuthenticated && (
                  <div className="flex justify-end border-t border-line pt-4">
                    <Button type="submit" variant="primary" size="sm">
                      Save account
                    </Button>
                  </div>
                )}
              </form>

              {isAuthenticated && onDeleteAccount && (
                <section className="border-t border-line pt-6 space-y-4">
                  <h3 className="text-[14px] font-semibold text-status-err">Danger zone</h3>
                  <div className="flex flex-col gap-4 rounded-lg border border-status-err/25 bg-status-err-bg/40 p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1.5 max-w-lg">
                      <p className="text-[13.5px] font-medium text-ink">
                        Delete account (30-day grace period)
                      </p>
                      <p className="text-[13px] text-ink-secondary leading-relaxed">
                        Scheduling deletion immediately signs you out, permanently revokes all project
                        API keys, and stops telemetry ingestion. Your account and data are permanently
                        erased after 30 days unless you cancel before the deadline. Previously revoked
                        API keys remain revoked even if you recover your account.
                      </p>
                    </div>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        setDeleteAccountInput('');
                        setDeleteAccountPassword('');
                        setDeleteReauthToken(null);
                        setDeleteReauthProvider(null);
                        setDangerError(null);
                        setConfirmDeleteAccountOpen(true);
                      }}
                    >
                      Delete account
                    </Button>
                  </div>
                </section>
              )}
            </>
          )}

          {tab === 'project' && (
            <>
              {!activeProject ? (
                <div className="border-t border-b border-line py-8 text-[13.5px] text-ink-secondary">
                  No active project selected. Create a project first to manage its settings.
                </div>
              ) : (
                <>
                  <form onSubmit={handleSaveProject} className="space-y-5">
                    <div className="space-y-1 border-b border-line pb-4">
                      <h2 className="text-[15px] font-semibold text-ink">Project settings</h2>
                      <p className="text-[13px] text-ink-secondary">
                        Editing <span className="text-ink font-medium">{activeProject.name}</span>{' '}
                        (<span className="font-mono text-[12.5px]">{activeProject.slug}</span>)
                      </p>
                    </div>

                    <Input
                      label="Project name"
                      value={projName}
                      onChange={(e) => setProjName(e.target.value)}
                    />
                    <Textarea
                      label="Description"
                      value={projDesc}
                      onChange={(e) => setProjDesc(e.target.value)}
                    />

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Input
                        label="Trace retention override (days)"
                        type="number"
                        min="1"
                        max="365"
                        placeholder="Server default (30d)"
                        value={retention}
                        onChange={(e) => setRetention(e.target.value)}
                      />

                      {isAuthenticated ? (
                        <div className="space-y-1.5">
                          <p className="text-[13px] font-medium text-ink">Sampling rate</p>
                          <div className="rounded-md border border-line bg-canvas px-3 py-2 text-[12.5px] leading-relaxed text-ink-secondary">
                            Configured in <code className="font-mono text-ink">@ghost-request/node</code>{' '}
                            via <code className="font-mono text-ink">sampleRate</code> (0–1). Server-side
                            sampling overrides are not yet supported.
                          </div>
                        </div>
                      ) : (
                        <Select
                          label="Sampling rate"
                          value={sampleRate}
                          onChange={(e) => setSampleRate(e.target.value)}
                        >
                          <option value="100">100% (capture all)</option>
                          <option value="50">50%</option>
                          <option value="25">25%</option>
                          <option value="10">10%</option>
                        </Select>
                      )}
                    </div>

                    <Input
                      label="Slow trace threshold override (ms)"
                      type="number"
                      min="1"
                      max="86400000"
                      placeholder="Server default (500ms)"
                      value={slowThreshold}
                      onChange={(e) => setSlowThreshold(e.target.value)}
                    />

                    <div className="flex justify-end border-t border-line pt-4">
                      <Button type="submit" variant="primary" size="sm">
                        Save project
                      </Button>
                    </div>
                  </form>

                  <section className="border-t border-line pt-6 space-y-5">
                    <h3 className="text-[14px] font-semibold text-ink">Danger zone</h3>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-0.5 max-w-md">
                        <p className="text-[13.5px] font-medium text-ink">
                          Archive project (soft delete)
                        </p>
                        <p className="text-[13px] text-ink-secondary">
                          Hides this project and stops telemetry ingestion while keeping historical data in MongoDB.
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setConfirmDeleteOpen(true)}
                      >
                        Archive project
                      </Button>
                    </div>

                    {isAuthenticated && onPermanentDeleteProject && (
                      <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-0.5 max-w-md">
                          <p className="text-[13.5px] font-medium text-status-err">
                            Permanently delete project
                          </p>
                          <p className="text-[13px] text-ink-secondary">
                            Cascades permanent deletion across API keys, traces, spans, error groups,
                            occurrences, alert rules/events, and notifications. Cannot be undone.
                          </p>
                        </div>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setPermProjectInput('');
                            setDangerError(null);
                            setConfirmPermProjectOpen(true);
                          }}
                        >
                          Delete permanently
                        </Button>
                      </div>
                    )}
                  </section>
                </>
              )}
            </>
          )}

          {tab === 'limits' && (
            <div className="space-y-4">
              <div className="space-y-1 border-b border-line pb-4">
                <h2 className="text-[15px] font-semibold text-ink">Beta usage limits &amp; retention</h2>
                <p className="text-[13px] text-ink-secondary">
                  Actual server-enforced caps for this instance. No billing plans or fake quotas exist in beta.
                </p>
              </div>
              {!isAuthenticated ? (
                <p className="text-[13px] text-ink-muted">
                  Sign in to inspect live configured limits and your current project count.
                </p>
              ) : limitsLoading ? (
                <p className="text-[13px] text-ink-muted">Loading live limits…</p>
              ) : limitsError ? (
                <div className="rounded-md border border-status-err/30 bg-status-err-bg px-3.5 py-2.5 text-[12.5px] text-status-err">
                  {limitsError}
                </div>
              ) : limits ? (
                <dl className="divide-y divide-line border-b border-line text-[13px]">
                  {[
                    ['Version', limits.appVersion],
                    ['Your projects', `${limits.currentUsage.activeProjects} active / ${limits.currentUsage.totalProjects} total (no hard project cap)`],
                    ['Ingest batch size', `${limits.ingestion.maxBatchSize} events max per request`],
                    ['Ingest payload cap', `${Math.round(limits.ingestion.maxBodyBytes / 1024)} KB JSON body`],
                    ['Metadata cap', `${Math.round(limits.ingestion.maxMetadataBytes / 1024)} KB per event`],
                    ['Stack trace cap', `${limits.ingestion.maxStackTraceChars} characters`],
                    ['Ingest rate limit', `${limits.ingestion.requestsPerWindow} req / ${Math.round(limits.ingestion.windowMs / 1000)}s per API key (429 + Retry-After)`],
                    ['Ingest event quota', `${limits.ingestion.eventsPerWindow} events / ${Math.round(limits.ingestion.windowMs / 1000)}s per project`],
                    ['Dashboard API limit', `${limits.api.requestsPerWindow} req / ${Math.round(limits.api.windowMs / 1000)}s`],
                    ['Auth endpoint limit', `${limits.api.authRequestsPerWindow} req / ${Math.round(limits.api.authWindowMs / 1000)}s`],
                    ['Default trace retention', `${limits.retention.defaultTraceRetentionDays} days (override per project: 1–365d)`],
                    ['Settled notifications / closed errors', `${limits.retention.notificationRetentionDays}d / ${limits.retention.resolvedErrorRetentionDays}d`],
                    ['Rate-limit enforcement scope', 'Per API instance (in-memory)'],
                  ].map(([label, val]) => (
                    <div key={label} className="grid sm:grid-cols-2 gap-1 py-3">
                      <dt className="text-ink-muted">{label}</dt>
                      <dd className="font-mono text-[12.5px] text-ink tabular-nums">{val}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
          )}

          {tab === 'preferences' && (
            <div className="space-y-4">
              <div className="space-y-1 border-b border-line pb-4">
                <h2 className="text-[15px] font-semibold text-ink">Display preferences</h2>
                <p className="text-[13px] text-ink-secondary">
                  Customize theme, density, timestamps, and inspection defaults for this browser.
                </p>
              </div>

              <div className="divide-y divide-line border-b border-line">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between py-4">
                  <div>
                    <h3 className="text-[13.5px] font-medium text-ink">Appearance</h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                      Switch between dark and light interface modes.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="Appearance theme"
                    className="inline-flex items-center rounded-md border border-line bg-canvas p-0.5 self-start sm:self-auto"
                  >
                    {(['dark', 'light'] as ThemeMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={preferences.theme === mode}
                        onClick={() => onUpdatePreferences({ theme: mode })}
                        className={cn(
                          'h-7.5 rounded px-3 text-[12.5px] font-medium capitalize transition-colors cursor-pointer',
                          preferences.theme === mode
                            ? 'bg-surface-elevated text-ink shadow-xs'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between py-4">
                  <div>
                    <h3 className="text-[13.5px] font-medium text-ink">Table density</h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                      Adjust row spacing inside Trace Explorer.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="Table density"
                    className="inline-flex items-center rounded-md border border-line bg-canvas p-0.5 self-start sm:self-auto"
                  >
                    {(['comfortable', 'compact'] as TableDensity[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={preferences.density === mode}
                        onClick={() => onUpdatePreferences({ density: mode })}
                        className={cn(
                          'h-7.5 rounded px-3 text-[12.5px] font-medium capitalize transition-colors cursor-pointer',
                          preferences.density === mode
                            ? 'bg-surface-elevated text-ink shadow-xs'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between py-4">
                  <div>
                    <h3 className="text-[13.5px] font-medium text-ink">Timestamp timezone</h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                      Display trace timestamps in UTC or your browser timezone.
                    </p>
                  </div>
                  <div
                    role="group"
                    aria-label="Timestamp timezone"
                    className="inline-flex items-center rounded-md border border-line bg-canvas p-0.5 self-start sm:self-auto"
                  >
                    {(['UTC', 'local'] as const).map((tz) => (
                      <button
                        key={tz}
                        type="button"
                        aria-pressed={preferences.timezone === tz}
                        onClick={() => onUpdatePreferences({ timezone: tz })}
                        className={cn(
                          'h-7.5 rounded px-3 text-[12.5px] font-medium transition-colors cursor-pointer',
                          preferences.timezone === tz
                            ? 'bg-surface-elevated text-ink shadow-xs'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {tz === 'UTC' ? 'UTC' : 'Local'}
                      </button>
                    ))}
                  </div>
                </div>

                {!isAuthenticated && (
                  <div className="flex items-center justify-between gap-4 py-4">
                    <div>
                      <h3 id="pref-preview-data-label" className="text-[13.5px] font-medium text-ink">
                        Isolated preview data
                      </h3>
                      <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                        Toggle between sample UI preview records and empty onboarding states.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-labelledby="pref-preview-data-label"
                      aria-checked={preferences.showPreviewData}
                      onClick={() =>
                        onUpdatePreferences({ showPreviewData: !preferences.showPreviewData })
                      }
                      className={cn(
                        'relative h-6 w-11 rounded-full transition-colors duration-150 shrink-0 cursor-pointer',
                        preferences.showPreviewData ? 'bg-accent' : 'bg-line-strong',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform duration-150',
                          preferences.showPreviewData && 'translate-x-5',
                        )}
                      />
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4 py-4">
                  <div>
                    <h3 id="pref-auto-expand-label" className="text-[13.5px] font-medium text-ink">
                      Auto-select failing span
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                      Automatically highlight the first error span when opening Trace Details.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby="pref-auto-expand-label"
                    aria-checked={preferences.autoExpandErrors}
                    onClick={() =>
                      onUpdatePreferences({ autoExpandErrors: !preferences.autoExpandErrors })
                    }
                    className={cn(
                      'relative h-6 w-11 rounded-full transition-colors duration-150 shrink-0 cursor-pointer',
                      preferences.autoExpandErrors ? 'bg-accent' : 'bg-line-strong',
                    )}
                  >
                    <span
                      className={cn(
                        'absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform duration-150',
                        preferences.autoExpandErrors && 'translate-x-5',
                      )}
                    />
                  </button>
                </div>

                {!isAuthenticated && (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between py-4">
                    <div>
                      <h3 className="text-[13.5px] font-medium text-ink">Reset preview workspace</h3>
                      <p className="mt-0.5 text-[12.5px] text-ink-secondary">
                        Restore default sample projects, API keys, onboarding state, and preferences.
                      </p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={onResetWorkspace}>
                      Reset workspace
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <Modal
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title="Archive project?"
        description={`"${activeProject?.name ?? ''}" will be archived and hidden from active projects. Existing records remain stored until permanently deleted or expired by retention.`}
      >
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => setConfirmDeleteOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (activeProject) onDeleteProject(activeProject.id);
              setConfirmDeleteOpen(false);
            }}
          >
            Archive project
          </Button>
        </div>
      </Modal>

      <Modal
        open={confirmPermProjectOpen}
        onClose={() => setConfirmPermProjectOpen(false)}
        title="Permanently delete project?"
        description={`Type "${activeProject?.name ?? ''}" to permanently erase this project and all associated API keys, traces, spans, errors, alerts, and notifications.`}
      >
        <div className="space-y-3 pt-1">
          <Input
            label="Confirm project name"
            value={permProjectInput}
            onChange={(e) => setPermProjectInput(e.target.value)}
            placeholder={activeProject?.name ?? ''}
          />
          {dangerError && (
            <p className="text-[12.5px] text-status-err">{dangerError}</p>
          )}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => setConfirmPermProjectOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={
                dangerBusy ||
                !activeProject ||
                permProjectInput.trim() !== activeProject.name ||
                !onPermanentDeleteProject
              }
              onClick={() => {
                if (!activeProject || !onPermanentDeleteProject) return;
                setDangerBusy(true);
                setDangerError(null);
                void onPermanentDeleteProject(activeProject.id)
                  .then(() => setConfirmPermProjectOpen(false))
                  .catch((err) =>
                    setDangerError(
                      err instanceof ApiClientError ? err.message : 'Permanent deletion failed.',
                    ),
                  )
                  .finally(() => setDangerBusy(false));
              }}
            >
              {dangerBusy ? 'Deleting…' : 'Delete permanently'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={confirmDeleteAccountOpen}
        onClose={() => {
          if (!dangerBusy) setConfirmDeleteAccountOpen(false);
        }}
        title="Schedule account deletion?"
        description="Your sessions and all project API keys will be revoked immediately. Permanent erasure of all projects, traces, errors, alerts, notifications, and feedback runs after 30 days unless you cancel."
      >
        <div className="space-y-4 pt-1">
          <Input
            label="Type DELETE to confirm"
            value={deleteAccountInput}
            onChange={(e) => setDeleteAccountInput(e.target.value)}
            placeholder="DELETE"
            disabled={dangerBusy}
          />

          {hasPasswordAuth && (
            <PasswordInput
              id="delete-account-password"
              label="Current password"
              autoComplete="current-password"
              placeholder="Confirm with your password"
              value={deleteAccountPassword}
              onChange={(e) => setDeleteAccountPassword(e.target.value)}
              disabled={dangerBusy || Boolean(deleteReauthToken)}
            />
          )}

          {oauthDeleteProviders.length > 0 && (
            <div className="space-y-2">
              {hasPasswordAuth && (
                <div className="relative flex items-center" aria-hidden="true">
                  <div className="flex-1 border-t border-line" />
                  <span className="px-2.5 text-[11.5px] text-ink-muted">or re-verify via OAuth</span>
                  <div className="flex-1 border-t border-line" />
                </div>
              )}
              {deleteReauthToken ? (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-md border border-status-ok/30 bg-status-ok-bg px-3 py-2 text-[12.5px] text-status-ok"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Identity verified with{' '}
                    {deleteReauthProvider === 'github' ? 'GitHub' : 'Google'}.
                  </span>
                </div>
              ) : (
                <SocialAuthButtons
                  mode="reauth_delete"
                  providers={oauthDeleteProviders}
                  disabled={dangerBusy}
                  hideDivider
                  onReauthSuccess={(token, provider) => {
                    setDangerError(null);
                    setDeleteReauthToken(token);
                    setDeleteReauthProvider(provider);
                  }}
                  onError={(msg) => setDangerError(msg || null)}
                />
              )}
            </div>
          )}

          {dangerError && (
            <p role="alert" className="text-[12.5px] text-status-err">
              {dangerError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              variant="ghost"
              disabled={dangerBusy}
              onClick={() => setConfirmDeleteAccountOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={
                dangerBusy ||
                deleteAccountInput.trim() !== 'DELETE' ||
                (!deleteReauthToken && (!hasPasswordAuth || !deleteAccountPassword)) ||
                !onDeleteAccount
              }
              onClick={() => {
                if (!onDeleteAccount) return;
                setDangerBusy(true);
                setDangerError(null);
                void onDeleteAccount({
                  confirmation: 'DELETE',
                  password: deleteReauthToken ? undefined : deleteAccountPassword || undefined,
                  reauthToken: deleteReauthToken ?? undefined,
                })
                  .then(() => setConfirmDeleteAccountOpen(false))
                  .catch((err) => {
                    if (
                      err instanceof ApiClientError &&
                      err.code === 'INVALID_REAUTH_TOKEN'
                    ) {
                      setDeleteReauthToken(null);
                      setDeleteReauthProvider(null);
                    }
                    setDangerError(
                      err instanceof ApiClientError
                        ? err.message
                        : 'Unable to schedule account deletion.',
                    );
                  })
                  .finally(() => setDangerBusy(false));
              }}
            >
              {dangerBusy ? 'Scheduling…' : 'Schedule deletion'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
