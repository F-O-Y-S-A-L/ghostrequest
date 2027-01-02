import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { GlobalSearchModal } from './components/dashboard/GlobalSearchModal';
import { ToastStack } from './components/ui/Toast';
import { PREVIEW_TRACES } from './data/previewData';
import { useAuth } from './hooks/useAuth';
import { useDashboardRefresh } from './hooks/useDashboardRefresh';
import { useRouter } from './hooks/useRouter';
import { useWorkspaceState } from './hooks/useWorkspaceState';
import { AppLayout } from './layouts/AppLayout';
import { PublicFooter, PublicHeader } from './layouts/PublicHeader';
import type { DocSection } from './pages/DocsPage';
import {
  ApiClientError,
  accountDeletionApi,
  apiKeysApi,
  deleteProjectPermanently,
  projectsApi,
  setAccessToken,
  tracesApi,
  type BackendApiKey,
  type BackendProject,
  type LiveActivityEvent,
  type ProjectTraceStatsResponse,
} from './services/apiClient';
import type { ApiKey, Project, TraceTimeRange } from './types';
import { mergeActivityEvents, resolveDateRangeBounds } from './utils/format';

const AlertsPage = lazy(() =>
  import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage })),
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
);
const ApiKeysPage = lazy(() =>
  import('./pages/ApiKeysPage').then((m) => ({ default: m.ApiKeysPage })),
);
const DocsPage = lazy(() =>
  import('./pages/DocsPage').then((m) => ({ default: m.DocsPage })),
);
const ErrorDetailsPage = lazy(() =>
  import('./pages/ErrorDetailsPage').then((m) => ({ default: m.ErrorDetailsPage })),
);
const ErrorsPage = lazy(() =>
  import('./pages/ErrorsPage').then((m) => ({ default: m.ErrorsPage })),
);
const FeedbackPage = lazy(() =>
  import('./pages/FeedbackPage').then((m) => ({ default: m.FeedbackPage })),
);
const IssueDetailsPage = lazy(() =>
  import('./pages/IssueDetailsPage').then((m) => ({ default: m.IssueDetailsPage })),
);
const IssuesPage = lazy(() =>
  import('./pages/IssuesPage').then((m) => ({ default: m.IssuesPage })),
);
const LandingPage = lazy(() =>
  import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const LogsPage = lazy(() =>
  import('./pages/LogsPage').then((m) => ({ default: m.LogsPage })),
);
const MonitoringPage = lazy(() =>
  import('./pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })),
);
const IncidentsPage = lazy(() =>
  import('./pages/IncidentsPage').then((m) => ({ default: m.IncidentsPage })),
);
const OperationsPage = lazy(() =>
  import('./pages/OperationsPage').then((m) => ({ default: m.OperationsPage })),
);
const ReleasesPage = lazy(() =>
  import('./pages/ReleasesPage').then((m) => ({ default: m.ReleasesPage })),
);
const ServiceMapPage = lazy(() =>
  import('./pages/ServiceMapPage').then((m) => ({ default: m.ServiceMapPage })),
);
const TeamPage = lazy(() =>
  import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })),
);
const SyntheticsPage = lazy(() =>
  import('./pages/SyntheticsPage').then((m) => ({ default: m.SyntheticsPage })),
);
const SlosPage = lazy(() =>
  import('./pages/SlosPage').then((m) => ({ default: m.SlosPage })),
);
const CostPage = lazy(() =>
  import('./pages/CostPage').then((m) => ({ default: m.CostPage })),
);
const DashboardsPage = lazy(() =>
  import('./pages/DashboardsPage').then((m) => ({ default: m.DashboardsPage })),
);
const SecurityPage = lazy(() =>
  import('./pages/SecurityPage').then((m) => ({ default: m.SecurityPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/auth/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  })),
);
const LoginPage = lazy(() =>
  import('./pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('./pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/auth/ResetPasswordPage').then((m) => ({
    default: m.ResetPasswordPage,
  })),
);
const AccountRecoveryPage = lazy(() =>
  import('./pages/auth/AccountRecoveryPage').then((m) => ({
    default: m.AccountRecoveryPage,
  })),
);
const VerifyEmailPage = lazy(() =>
  import('./pages/auth/VerifyEmailPage').then((m) => ({
    default: m.VerifyEmailPage,
  })),
);
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
);
const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const ProjectsPage = lazy(() =>
  import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const TraceDetailsPage = lazy(() =>
  import('./pages/TraceDetailsPage').then((m) => ({ default: m.TraceDetailsPage })),
);
const TraceExplorerPage = lazy(() =>
  import('./pages/TraceExplorerPage').then((m) => ({ default: m.TraceExplorerPage })),
);

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-60 w-full items-center justify-center bg-canvas text-xs text-ink-muted"
      role="status"
      aria-live="polite"
    >
      Loading…
    </div>
  );
}

function toUiProject(project: BackendProject): Project {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    framework: 'OpenTelemetry',
    runtimeVersion: '',
    createdAt: project.createdAt,
    environments: (project.environments && project.environments.length > 0
      ? project.environments
      : ['production', 'staging', 'development']) as Project['environments'],
    retentionDays: project.traceRetentionDays ?? 30,
    traceRetentionDays: project.traceRetentionDays ?? null,
    sampleRatePercent: 100,
    slowTraceThresholdMs: project.slowTraceThresholdMs ?? null,
  };
}

function toUiApiKey(key: BackendApiKey): ApiKey {
  return {
    id: key.id,
    projectId: key.projectId,
    name: key.name,
    environment: key.environment,
    prefix: key.prefix,
    lastFour: key.lastFour,
    status: key.status,
    createdAt: key.createdAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt ?? undefined,
  };
}

export default function App() {
  const { route, navigate } = useRouter();
  const auth = useAuth();
  const workspace = useWorkspaceState();

  const [backendProjects, setBackendProjects] = useState<BackendProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [selectedBackendProjectId, setSelectedBackendProjectId] = useState<string>('');

  const [backendKeys, setBackendKeys] = useState<BackendApiKey[]>([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [keysError, setKeysError] = useState<string | null>(null);

  const [selectedEnvironment, setSelectedEnvironment] = useState<string>('all');
  const [statsRange, setStatsRange] = useState<TraceTimeRange>('7d');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo] = useState<string>('');
  const [projectStats, setProjectStats] = useState<ProjectTraceStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [activityEvents, setActivityEvents] = useState<LiveActivityEvent[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const projectsReqRef = useRef(0);
  const keysReqRef = useRef(0);
  const statsReqRef = useRef(0);
  const activityReqRef = useRef(0);

  const loadProjects = useCallback(async () => {
    const reqId = ++projectsReqRef.current;
    if (!auth.isAuthenticated) {
      setBackendProjects([]);
      setSelectedBackendProjectId('');
      setProjectsError(null);
      setProjectsLoading(false);
      return;
    }
    setProjectsLoading(true);
    setProjectsError(null);
    try {
      const res = await projectsApi.list({ status: 'active', limit: 50 });
      if (reqId !== projectsReqRef.current) return;
      setBackendProjects(res.items);
      setSelectedBackendProjectId((prev) =>
        prev && res.items.some((p) => p.id === prev) ? prev : res.items[0]?.id ?? '',
      );
    } catch (err) {
      if (reqId !== projectsReqRef.current) return;
      setProjectsError(
        err instanceof ApiClientError ? err.message : 'Unable to load projects.',
      );
    } finally {
      if (reqId === projectsReqRef.current) {
        setProjectsLoading(false);
      }
    }
  }, [auth.isAuthenticated]);

  const loadKeys = useCallback(async () => {
    const reqId = ++keysReqRef.current;
    if (!auth.isAuthenticated || !selectedBackendProjectId) {
      setBackendKeys([]);
      setKeysError(null);
      setKeysLoading(false);
      return;
    }
    setKeysLoading(true);
    setKeysError(null);
    try {
      const list = await apiKeysApi.list(selectedBackendProjectId);
      if (reqId !== keysReqRef.current) return;
      setBackendKeys(list);
    } catch (err) {
      if (reqId !== keysReqRef.current) return;
      setKeysError(
        err instanceof ApiClientError ? err.message : 'Unable to load API keys.',
      );
    } finally {
      if (reqId === keysReqRef.current) {
        setKeysLoading(false);
      }
    }
  }, [auth.isAuthenticated, selectedBackendProjectId]);

  const loadStats = useCallback(async () => {
    const reqId = ++statsReqRef.current;
    if (!auth.isAuthenticated || !selectedBackendProjectId) {
      setProjectStats(null);
      setStatsError(null);
      setStatsLoading(false);
      return;
    }
    const { from, to } = resolveDateRangeBounds(statsRange, customFrom, customTo);
    setStatsLoading(true);
    setStatsError(null);
    try {
      const stats = await tracesApi.stats({
        projectId: selectedBackendProjectId,
        environment: selectedEnvironment === 'all' ? undefined : selectedEnvironment,
        from,
        to,
      });
      if (reqId !== statsReqRef.current) return;
      setProjectStats(stats);
    } catch (err) {
      if (reqId !== statsReqRef.current) return;
      setStatsError(
        err instanceof ApiClientError ? err.message : 'Unable to load project metrics.',
      );
    } finally {
      if (reqId === statsReqRef.current) {
        setStatsLoading(false);
      }
    }
  }, [
    auth.isAuthenticated,
    selectedBackendProjectId,
    selectedEnvironment,
    statsRange,
    customFrom,
    customTo,
  ]);

  const loadActivity = useCallback(async () => {
    const reqId = ++activityReqRef.current;
    if (!auth.isAuthenticated || !selectedBackendProjectId) {
      setActivityEvents([]);
      setActivityError(null);
      setActivityLoading(false);
      return;
    }
    const { from, to } = resolveDateRangeBounds(statsRange, customFrom, customTo);
    setActivityLoading(true);
    setActivityError(null);
    try {
      const items = await tracesApi.activity({
        projectId: selectedBackendProjectId,
        environment: selectedEnvironment === 'all' ? undefined : selectedEnvironment,
        from,
        to,
        limit: 40,
      });
      if (reqId !== activityReqRef.current) return;
      setActivityEvents(items);
    } catch (err) {
      if (reqId !== activityReqRef.current) return;
      setActivityError(
        err instanceof ApiClientError ? err.message : 'Unable to load activity feed.',
      );
    } finally {
      if (reqId === activityReqRef.current) {
        setActivityLoading(false);
      }
    }
  }, [
    auth.isAuthenticated,
    selectedBackendProjectId,
    selectedEnvironment,
    statsRange,
    customFrom,
    customTo,
  ]);

  const syncDashboard = useCallback(async () => {
    await Promise.all([loadStats(), loadActivity()]);
  }, [loadStats, loadActivity]);

  const handleIncomingActivity = useCallback((event: LiveActivityEvent) => {
    setActivityEvents((prev) => mergeActivityEvents(prev, [event], 50));
  }, []);

  const refreshState = useDashboardRefresh({
    enabled: auth.isAuthenticated && route.pattern === '/overview',
    projectId: selectedBackendProjectId,
    environment: selectedEnvironment,
    mode: workspace.preferences.refreshMode,
    onSync: syncDashboard,
    onActivityEvent: handleIncomingActivity,
  });

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    void loadActivity();
  }, [loadActivity]);

  useEffect(() => {
    if (!auth.isAuthenticated) return;
    setSelectedBackendProjectId((prev) => {
      if (prev && backendProjects.some((p) => p.id === prev)) return prev;
      return backendProjects[0]?.id ?? '';
    });
  }, [auth.isAuthenticated, backendProjects]);

  // Returning authenticated users landing on bare root go straight to the dashboard.
  useEffect(() => {
    if (!auth.isCheckingSession && auth.isAuthenticated) {
      const raw = window.location.hash;
      if (raw === '' || raw === '#') {
        navigate('/overview');
      }
    }
  }, [auth.isCheckingSession, auth.isAuthenticated, navigate]);

  const activeBackendProject =
    backendProjects.find((p) => p.id === selectedBackendProjectId) ?? null;

  const uiProjects = auth.isAuthenticated
    ? backendProjects.map(toUiProject)
    : workspace.projects;
  const uiActiveProject = auth.isAuthenticated
    ? activeBackendProject
      ? toUiProject(activeBackendProject)
      : null
    : workspace.activeProject;
  const uiProjectKeys = auth.isAuthenticated
    ? backendKeys.map(toUiApiKey)
    : workspace.projectApiKeys;
  const activeUser = auth.user
    ? {
        name: auth.user.name,
        email: auth.user.email,
        role: auth.user.role,
        organization: auth.user.organization,
        authProviders: auth.user.authProviders,
        accountStatus: auth.user.accountStatus,
        deletionRequestedAt: auth.user.deletionRequestedAt,
        scheduledDeletionAt: auth.user.scheduledDeletionAt,
      }
    : workspace.user;

  const handleCreateBackendProject = async (input: {
    name: string;
    description?: string;
  }) => {
    const created = await projectsApi.create(input);
    setBackendProjects((prev) => [created, ...prev]);
    setSelectedBackendProjectId(created.id);
    workspace.notify('Project created', `${created.name} saved to your workspace.`, 'success');
    return created;
  };

  const handleArchiveBackendProject = async (projectId: string) => {
    await projectsApi.archive(projectId);
    setBackendProjects((prev) => prev.filter((p) => p.id !== projectId));
    workspace.notify('Project archived', 'Soft-deleted and hidden from active projects.');
  };

  const handleGenerateBackendKey = async (
    projectId: string,
    name?: string,
    environment?: 'development' | 'staging' | 'production',
  ) => {
    const created = await apiKeysApi.generate(projectId, { name, environment });
    setBackendKeys((prev) => [created.apiKey, ...prev]);
    workspace.notify('API key created', 'Copy it now. Full key is shown only once.', 'success');
    return created;
  };

  const handleRevokeBackendKey = async (projectId: string, keyId: string) => {
    const revoked = await apiKeysApi.revoke(projectId, keyId);
    setBackendKeys((prev) => prev.map((k) => (k.id === keyId ? revoked : k)));
    workspace.notify('API key revoked', 'The key is now permanently invalid.');
  };

  const handleRotateBackendKey = async (projectId: string, keyId: string) => {
    const res = await apiKeysApi.rotate(projectId, keyId);
    setBackendKeys((prev) => [
      res.newKey.apiKey,
      ...prev.map((k) => (k.id === keyId ? res.revokedKey : k)),
    ]);
    workspace.notify(
      'API key rotated',
      'Copy the replacement key now. The previous key has been revoked.',
      'success',
    );
    return res;
  };

  const handlePermanentDeleteProject = async (projectId: string) => {
    await deleteProjectPermanently(projectId);
    setBackendProjects((prev) => prev.filter((p) => p.id !== projectId));
    workspace.notify(
      'Project permanently deleted',
      'Removed project and all associated API keys, traces, errors, alerts, and notifications.',
      'success',
    );
  };

  const handleDeleteAccount = async (payload: {
    confirmation: 'DELETE';
    password?: string;
    reauthToken?: string;
  }) => {
    const email = auth.user?.email ?? '';
    const res = await accountDeletionApi.requestDeletion(payload);
    setAccessToken(null);
    auth.clearSession();
    setBackendProjects([]);
    setBackendKeys([]);
    setSelectedBackendProjectId('');
    setProjectStats(null);
    workspace.notify(
      'Deletion scheduled',
      `Your account is scheduled for permanent deletion on ${res.scheduledDeletionAt}.`,
      'neutral',
    );
    const params = new URLSearchParams();
    if (email) params.set('email', email);
    params.set('scheduled', res.scheduledDeletionAt);
    params.set('revoked', String(res.apiKeysRevokedCount));
    navigate(`/account/pending-deletion?${params.toString()}`);
  };

  const handleSignOut = async () => {
    await auth.logout();
    setBackendProjects([]);
    setBackendKeys([]);
    setSelectedBackendProjectId('');
    setProjectStats(null);
    setSelectedEnvironment('all');
    workspace.notify('Signed out', 'Your session has been revoked.');
    navigate('/auth/login');
  };

  if (route.pattern === '/auth/login') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <LoginPage
            resetSuccess={route.query.reset === '1'}
            onLogin={async (email, password) => {
              await auth.login(email, password);
              workspace.notify('Signed in', 'Authenticated with Ghost Request API.', 'success');
            }}
            onOAuthSuccess={async () => {
              await auth.completeOAuthSession();
              workspace.notify('Signed in', 'Authenticated via OAuth provider.', 'success');
            }}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }
  if (route.pattern === '/auth/register') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <RegisterPage
            onRegister={async (input) => {
              const res = await auth.register(input);
              workspace.notify(
                'Check your email',
                res.emailSent
                  ? `We sent a 6-digit verification code to ${res.email}.`
                  : 'Account created. Configure SMTP to deliver verification codes.',
                res.emailSent ? 'success' : 'neutral',
              );
              return res;
            }}
            onOAuthSuccess={async () => {
              await auth.completeOAuthSession();
              workspace.notify('Signed in', 'Authenticated via OAuth provider.', 'success');
            }}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }
  if (route.pattern === '/auth/verify-email') {
    const cooldownParam = Number(route.query.cooldown);
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <VerifyEmailPage
            initialEmail={route.query.email || ''}
            initialCooldownSeconds={
              Number.isFinite(cooldownParam) && cooldownParam > 0 ? cooldownParam : 60
            }
            emailDeliveryWarning={route.query.sent === '0'}
            onVerify={async (email, code) => {
              await auth.verifyEmail(email, code);
              workspace.notify('Email verified', 'Your account is now active.', 'success');
            }}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }
  if (route.pattern === '/auth/forgot-password') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <ForgotPasswordPage onNavigate={navigate} />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }
  if (route.pattern === '/auth/reset-password') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <ResetPasswordPage
            token={route.query.token || ''}
            onResetComplete={() => {
              workspace.notify(
                'Password updated',
                'All previous sessions were signed out. Please sign in again.',
                'success',
              );
            }}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }

  if (route.pattern === '/account/pending-deletion') {
    const revokedParam = route.query.revoked ? Number(route.query.revoked) : undefined;
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <AccountRecoveryPage
            mode="pending"
            initialEmail={route.query.email || ''}
            initialScheduledAt={route.query.scheduled || ''}
            revokedKeysCount={
              typeof revokedParam === 'number' && Number.isFinite(revokedParam)
                ? revokedParam
                : undefined
            }
            onRecovered={(msg) => workspace.notify('Account restored', msg, 'success')}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }
  if (route.pattern === '/account/recover') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <AccountRecoveryPage
            mode="recover"
            initialEmail={route.query.email || ''}
            initialScheduledAt={route.query.scheduled || ''}
            recoveryToken={route.query.token || ''}
            onRecovered={(msg) => workspace.notify('Account restored', msg, 'success')}
            onNavigate={navigate}
          />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }

  const validDocSections: DocSection[] = [
    'getting-started',
    'sdk',
    'investigation',
    'api',
    'privacy',
    'operations',
  ];
  const docSection = validDocSections.includes(route.query.section as DocSection)
    ? (route.query.section as DocSection)
    : undefined;

  if (route.pattern === '/') {
    return (
      <>
        <Suspense fallback={<RouteLoadingFallback />}>
          <LandingPage isAuthenticated={auth.isAuthenticated} onNavigate={navigate} />
        </Suspense>
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </>
    );
  }

  if (route.pattern === '/docs' && !auth.isAuthenticated) {
    return (
      <div className="min-h-dvh bg-canvas text-ink flex flex-col">
        <PublicHeader
          isAuthenticated={false}
          onNavigate={navigate}
          activePage="docs"
        />
        <main className="flex-1 mx-auto w-full max-w-300 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
          <Suspense fallback={<RouteLoadingFallback />}>
            <DocsPage initialSection={docSection} onNavigate={navigate} />
          </Suspense>
        </main>
        <PublicFooter onNavigate={navigate} />
        <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
      </div>
    );
  }

  if (auth.isCheckingSession) {
    return (
      <div className="min-h-dvh bg-canvas text-ink flex items-center justify-center">
        <RouteLoadingFallback />
      </div>
    );
  }

  // Honest remaining count derived from real backend state when signed in
  const onboardingRemaining = auth.isAuthenticated
    ? [
        true, // account
        backendProjects.length > 0, // project
        backendKeys.some((k) => k.status === 'active'), // active API key
        Boolean(projectStats?.hasTelemetry), // verified real telemetry
      ].filter((done) => !done).length
    : workspace.onboardingSteps.filter((s) => !s.completed).length;

  const getBreadcrumb = (): string[] => {
    switch (route.pattern) {
      case '/overview':
        return ['Workspace', 'Overview'];
      case '/traces':
        return ['Workspace', 'Trace Explorer'];
      case '/traces/:id':
        return ['Trace Explorer', route.params.id ?? 'Details'];
      case '/errors':
        return ['Workspace', 'Errors'];
      case '/errors/:id':
        return ['Errors', route.params.id ? route.params.id.slice(0, 10) : 'Details'];
      case '/issues':
        return ['Workspace', 'Issues'];
      case '/issues/:id':
        return ['Issues', route.params.id ? route.params.id.slice(0, 10) : 'Details'];
      case '/logs':
        return ['Workspace', 'Logs'];
      case '/monitoring':
        return ['Workspace', 'Monitoring'];
      case '/service-map':
        return ['Workspace', 'Service Map'];
      case '/analytics':
        return ['Workspace', 'Analytics'];
      case '/operations':
        return ['Workspace', 'Operations'];
      case '/alerts':
        return ['Workspace', 'Alerts'];
      case '/incidents':
        return ['Workspace', 'Incidents'];
      case '/releases':
        return ['Workspace', 'Releases'];
      case '/synthetics':
        return ['Workspace', 'Synthetics'];
      case '/slos':
        return ['Workspace', 'SLOs'];
      case '/costs':
        return ['Workspace', 'Cost Intelligence'];
      case '/dashboards':
        return ['Workspace', 'Custom Dashboards'];
      case '/security':
        return ['Workspace', 'Security'];
      case '/team':
        return ['Workspace', 'Team'];
      case '/onboarding':
        return ['Workspace', 'Onboarding'];
      case '/docs':
        return ['Workspace', 'Documentation'];
      case '/feedback':
        return ['Workspace', 'Beta Feedback'];
      case '/projects':
        return ['Workspace', 'Projects'];
      case '/projects/:id': {
        const proj = uiProjects.find((p) => p.id === route.params.id);
        return ['Projects', proj?.name ?? 'Details'];
      }
      case '/api-keys':
        return ['Workspace', 'API Keys'];
      case '/settings':
        return ['Workspace', 'Settings'];
      default:
        return ['Workspace', 'Overview'];
    }
  };

  const renderPage = () => {
    switch (route.pattern) {
      case '/traces':
        return (
          <TraceExplorerPage
            key={route.query.serviceName || 'all-services'}
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            availableServices={projectStats?.services ?? []}
            availableEnvironments={Array.from(
              new Set([
                'production',
                'staging',
                'development',
                ...(projectStats?.environments ?? []),
              ]),
            )}
            initialServiceName={route.query.serviceName}
            previewTraces={workspace.visibleTraces}
            density={workspace.preferences.density}
            timezone={workspace.preferences.timezone}
            showPreviewData={workspace.preferences.showPreviewData}
            onEnablePreviewData={() =>
              workspace.updatePreferences({ showPreviewData: true })
            }
            onNavigate={navigate}
          />
        );

      case '/traces/:id': {
        const rawTraceId = decodeURIComponent(route.params.id ?? '');
        const match = auth.isAuthenticated
          ? null
          : PREVIEW_TRACES.find((t) => t.id === rawTraceId) ?? null;
        return (
          <TraceDetailsPage
            key={`${selectedBackendProjectId}-${rawTraceId}`}
            isAuthenticated={auth.isAuthenticated}
            projectId={selectedBackendProjectId}
            traceId={rawTraceId}
            previewTrace={match}
            timezone={workspace.preferences.timezone}
            autoExpandErrors={workspace.preferences.autoExpandErrors}
            onNavigate={navigate}
          />
        );
      }

      case '/errors':
        return (
          <ErrorsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/errors/:id':
        return (
          <ErrorDetailsPage
            key={`${selectedBackendProjectId}-${route.params.id ?? ''}`}
            isAuthenticated={auth.isAuthenticated}
            projectId={selectedBackendProjectId}
            errorId={decodeURIComponent(route.params.id ?? '')}
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/issues':
        return (
          <IssuesPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/issues/:id':
        return (
          <IssueDetailsPage
            key={`${selectedBackendProjectId}-${route.params.id ?? ''}`}
            isAuthenticated={auth.isAuthenticated}
            projectId={selectedBackendProjectId}
            issueId={decodeURIComponent(route.params.id ?? '')}
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/logs':
        return (
          <LogsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            initialTraceId={route.query.traceId}
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/monitoring':
        return (
          <MonitoringPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/service-map':
        return (
          <ServiceMapPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/analytics':
        return (
          <AnalyticsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNavigate={navigate}
          />
        );

      case '/operations':
        return (
          <OperationsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/alerts':
        return (
          <AlertsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/incidents':
        return (
          <IncidentsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            initialIncidentId={route.query.id}
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/releases':
        return (
          <ReleasesPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            initialReleaseId={route.query.id}
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/synthetics':
        return (
          <SyntheticsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/slos':
        return (
          <SlosPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/costs':
        return (
          <CostPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/dashboards':
        return (
          <DashboardsPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/security':
        return (
          <SecurityPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/team':
        return (
          <TeamPage
            isAuthenticated={auth.isAuthenticated}
            timezone={workspace.preferences.timezone}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/onboarding':
        return (
          <OnboardingPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            projectApiKeys={uiProjectKeys}
            hasReceivedTelemetry={Boolean(projectStats?.hasTelemetry)}
            telemetryTraceCount={projectStats?.total ?? 0}
            checkingConnection={statsLoading}
            onCheckConnection={() => void loadStats()}
            onNavigate={navigate}
          />
        );

      case '/docs':
        return <DocsPage initialSection={docSection} onNavigate={navigate} />;

      case '/feedback':
        return (
          <FeedbackPage
            isAuthenticated={auth.isAuthenticated}
            activeProject={uiActiveProject}
            projects={uiProjects}
            onNotify={workspace.notify}
            onNavigate={navigate}
          />
        );

      case '/projects':
      case '/projects/:id':
        return (
          <ProjectsPage
            isAuthenticated={auth.isAuthenticated}
            isLoading={projectsLoading}
            error={projectsError}
            projects={backendProjects}
            activeProjectId={selectedBackendProjectId}
            selectedProjectId={route.pattern === '/projects/:id' ? route.params.id : null}
            onSelectProject={setSelectedBackendProjectId}
            onCreateProject={handleCreateBackendProject}
            onArchiveProject={handleArchiveBackendProject}
            onRetry={() => void loadProjects()}
            onNavigate={navigate}
          />
        );

      case '/api-keys':
        return (
          <ApiKeysPage
            isAuthenticated={auth.isAuthenticated}
            isLoading={keysLoading}
            error={keysError}
            activeProject={activeBackendProject}
            keys={backendKeys}
            onGenerateKey={handleGenerateBackendKey}
            onRotateKey={handleRotateBackendKey}
            onRevokeKey={handleRevokeBackendKey}
            onRetry={() => void loadKeys()}
            onNavigate={navigate}
          />
        );

      case '/settings':
        return (
          <SettingsPage
            isAuthenticated={auth.isAuthenticated}
            user={activeUser}
            activeProject={uiActiveProject}
            preferences={workspace.preferences}
            onUpdateUser={workspace.updateUserProfile}
            onUpdateProject={(id, patch) => {
              if (auth.isAuthenticated && activeBackendProject?.id === id) {
                void projectsApi
                  .update(id, {
                    name: patch.name,
                    description: patch.description,
                    slowTraceThresholdMs: patch.slowTraceThresholdMs,
                    traceRetentionDays: patch.traceRetentionDays,
                  })
                  .then((updated) => {
                    setBackendProjects((prev) =>
                      prev.map((p) => (p.id === id ? updated : p)),
                    );
                    workspace.notify(
                      'Project settings saved',
                      'Updated on the Ghost Request backend.',
                      'success',
                    );
                  })
                  .catch((err) => {
                    workspace.notify(
                      'Update failed',
                      err instanceof ApiClientError ? err.message : 'Unable to save project.',
                      'error',
                    );
                  });
              } else {
                workspace.updateProject(id, patch);
              }
            }}
            onDeleteProject={(id) => {
              if (auth.isAuthenticated) {
                void handleArchiveBackendProject(id);
              } else {
                workspace.deleteProject(id);
              }
            }}
            onPermanentDeleteProject={
              auth.isAuthenticated ? handlePermanentDeleteProject : undefined
            }
            onDeleteAccount={auth.isAuthenticated ? handleDeleteAccount : undefined}
            onUpdatePreferences={workspace.updatePreferences}
            onResetWorkspace={workspace.resetPreviewWorkspace}
          />
        );

      case '/overview':
      default:
        return (
          <OverviewPage
            isAuthenticated={auth.isAuthenticated}
            user={activeUser}
            projects={uiProjects}
            activeProject={uiActiveProject}
            activeEnvironment={
              auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
            }
            onSelectProject={
              auth.isAuthenticated
                ? setSelectedBackendProjectId
                : workspace.setActiveProjectId
            }
            stats={projectStats}
            statsLoading={statsLoading}
            statsError={statsError}
            statsRange={statsRange}
            customFrom={customFrom}
            customTo={customTo}
            onChangeStatsRange={(nextRange, nextFrom, nextTo) => {
              setStatsRange(nextRange);
              if (nextRange === 'custom') {
                if (nextFrom) setCustomFrom(nextFrom);
                if (nextTo) setCustomTo(nextTo);
              }
            }}
            refreshMode={workspace.preferences.refreshMode}
            onChangeRefreshMode={(mode) =>
              workspace.updatePreferences({ refreshMode: mode })
            }
            connectionState={refreshState.connectionState}
            lastSyncedAt={refreshState.lastSyncedAt}
            activityEvents={activityEvents}
            activityLoading={activityLoading}
            activityError={activityError}
            onRetryStats={() => void refreshState.triggerSync()}
            previewTraces={workspace.visibleTraces}
            onboardingSteps={workspace.onboardingSteps}
            preferences={workspace.preferences}
            onTogglePreviewData={() =>
              workspace.updatePreferences({
                showPreviewData: !workspace.preferences.showPreviewData,
              })
            }
            onNavigate={navigate}
          />
        );
    }
  };

  const isFullBleedRoute =
    route.pattern === '/traces' || route.pattern === '/traces/:id';

  return (
    <>
      <AppLayout
        currentPattern={route.pattern}
        breadcrumb={getBreadcrumb()}
        projects={uiProjects}
        activeProject={uiActiveProject}
        activeEnvironment={
          auth.isAuthenticated ? selectedEnvironment : workspace.activeEnvironment
        }
        availableEnvironments={projectStats?.environments ?? []}
        onSelectProject={
          auth.isAuthenticated
            ? setSelectedBackendProjectId
            : workspace.setActiveProjectId
        }
        onSelectEnvironment={
          auth.isAuthenticated
            ? setSelectedEnvironment
            : (env) => workspace.setActiveEnvironment(env as typeof workspace.activeEnvironment)
        }
        onNavigate={navigate}
        user={activeUser}
        isAuthenticated={auth.isAuthenticated}
        onSignOut={() => void handleSignOut()}
        onboardingRemaining={onboardingRemaining}
        theme={workspace.preferences.theme}
        onToggleTheme={() =>
          workspace.updatePreferences({
            theme: workspace.preferences.theme === 'dark' ? 'light' : 'dark',
          })
        }
        onOpenSearch={() => setSearchOpen(true)}
        fullBleed={isFullBleedRoute}
      >
        <Suspense fallback={<RouteLoadingFallback />}>
          {renderPage()}
        </Suspense>
      </AppLayout>
      <GlobalSearchModal
        open={searchOpen}
        isAuthenticated={auth.isAuthenticated}
        projectId={selectedBackendProjectId}
        environment={selectedEnvironment}
        timezone={workspace.preferences.timezone}
        onClose={() => setSearchOpen(false)}
        onNavigate={navigate}
      />
      <ToastStack toasts={workspace.toasts} onDismiss={workspace.dismissToast} />
    </>
  );
}
