import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PREVIEW_API_KEYS,
  PREVIEW_PROJECTS,
  PREVIEW_TRACES,
  PREVIEW_USER,
} from '../data/previewData';
import type {
  ApiKey,
  DashboardRefreshMode,
  EnvironmentName,
  OnboardingStepState,
  Project,
  ToastMessage,
  UserProfile,
  WorkspacePreferences,
} from '../types';

const VALID_REFRESH_MODES: DashboardRefreshMode[] = ['realtime', '10s', '30s', '60s', 'off'];

const STORAGE_KEY = 'ghost_request_phase1_state_v1';

interface PersistedState {
  user: UserProfile;
  projects: Project[];
  apiKeys: ApiKey[];
  activeProjectId: string;
  activeEnvironment: EnvironmentName | 'all';
  preferences: WorkspacePreferences;
  onboardingCompletedIds: string[];
}

const DEFAULT_PREFERENCES: WorkspacePreferences = {
  theme: 'dark',
  density: 'comfortable',
  showPreviewData: true,
  timezone: 'UTC',
  autoExpandErrors: true,
  refreshMode: 'realtime',
};

const DEFAULT_STATE: PersistedState = {
  user: PREVIEW_USER,
  projects: PREVIEW_PROJECTS,
  apiKeys: PREVIEW_API_KEYS,
  activeProjectId: PREVIEW_PROJECTS[0].id,
  activeEnvironment: 'all',
  preferences: DEFAULT_PREFERENCES,
  onboardingCompletedIds: ['project', 'api-key'],
};

function loadInitialState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      ...DEFAULT_STATE,
      ...parsed,
      preferences: {
        ...DEFAULT_PREFERENCES,
        ...(parsed.preferences ?? {}),
        refreshMode: VALID_REFRESH_MODES.includes(
          parsed.preferences?.refreshMode as DashboardRefreshMode,
        )
          ? (parsed.preferences!.refreshMode as DashboardRefreshMode)
          : DEFAULT_PREFERENCES.refreshMode,
      },
      projects:
        Array.isArray(parsed.projects) && parsed.projects.length > 0
          ? parsed.projects
          : DEFAULT_STATE.projects,
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : DEFAULT_STATE.apiKeys,
      onboardingCompletedIds: Array.isArray(parsed.onboardingCompletedIds)
        ? parsed.onboardingCompletedIds
        : DEFAULT_STATE.onboardingCompletedIds,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

function generatePreviewSecret(env: EnvironmentName): {
  prefix: string;
  lastFour: string;
  fullSecret: string;
} {
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const envTag = env === 'production' ? 'live' : env === 'staging' ? 'test' : 'dev';
  const prefix = `gr_${envTag}_${hex.slice(0, 4)}`;
  const lastFour = hex.slice(-4);
  return {
    prefix,
    lastFour,
    fullSecret: `${prefix}_${hex.slice(4)}`,
  };
}

export function useWorkspaceState() {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in restricted preview sandboxes.
    }
  }, [state]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.preferences.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.preferences.theme]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, description?: string, tone: ToastMessage['tone'] = 'neutral') => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    []
  );

  const setActiveProjectId = useCallback((projectId: string) => {
    setState((prev) => ({ ...prev, activeProjectId: projectId }));
  }, []);

  const setActiveEnvironment = useCallback((env: EnvironmentName | 'all') => {
    setState((prev) => ({ ...prev, activeEnvironment: env }));
  }, []);

  const updatePreferences = useCallback((patch: Partial<WorkspacePreferences>) => {
    setState((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, ...patch },
    }));
  }, []);

  const updateUserProfile = useCallback(
    (patch: Partial<UserProfile>) => {
      setState((prev) => ({
        ...prev,
        user: { ...prev.user, ...patch },
      }));
      notify('Account details updated', 'Changes are stored locally in this preview.', 'success');
    },
    [notify]
  );

  const createProject = useCallback(
    (input: {
      name: string;
      description: string;
      framework: Project['framework'];
      runtimeVersion: string;
      environments: EnvironmentName[];
    }): Project => {
      const slug = input.name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'untitled-service';
      const created: Project = {
        id: `proj_${Date.now().toString(36)}`,
        name: input.name.trim(),
        slug,
        description: input.description.trim() || 'Node.js API service workspace.',
        framework: input.framework,
        runtimeVersion: input.runtimeVersion,
        createdAt: new Date().toISOString(),
        environments: input.environments.length ? input.environments : ['development'],
        retentionDays: 14,
        sampleRatePercent: 100,
      };
      setState((prev) => ({
        ...prev,
        projects: [created, ...prev.projects],
        activeProjectId: created.id,
        onboardingCompletedIds: prev.onboardingCompletedIds.includes('project')
          ? prev.onboardingCompletedIds
          : [...prev.onboardingCompletedIds, 'project'],
      }));
      notify('Project created', `${created.name} added to preview workspace.`, 'success');
      return created;
    },
    [notify]
  );

  const updateProject = useCallback(
    (projectId: string, patch: Partial<Project>) => {
      setState((prev) => ({
        ...prev,
        projects: prev.projects.map((proj) =>
          proj.id === projectId ? { ...proj, ...patch } : proj
        ),
      }));
      notify('Project settings saved', 'Stored locally for this UI preview.', 'success');
    },
    [notify]
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      setState((prev) => {
        const remaining = prev.projects.filter((p) => p.id !== projectId);
        const fallbackId = remaining[0]?.id ?? '';
        return {
          ...prev,
          projects: remaining,
          apiKeys: prev.apiKeys.filter((k) => k.projectId !== projectId),
          activeProjectId: prev.activeProjectId === projectId ? fallbackId : prev.activeProjectId,
        };
      });
      notify('Project removed', 'Removed from your local preview workspace.');
    },
    [notify]
  );

  const generateApiKey = useCallback(
    (input: {
      projectId: string;
      name: string;
      environment: EnvironmentName;
    }): { key: ApiKey; fullSecret: string } => {
      const secret = generatePreviewSecret(input.environment);
      const created: ApiKey = {
        id: `key_${Date.now().toString(36)}`,
        projectId: input.projectId,
        name: input.name.trim(),
        environment: input.environment,
        prefix: secret.prefix,
        lastFour: secret.lastFour,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      };
      setState((prev) => ({
        ...prev,
        apiKeys: [created, ...prev.apiKeys],
        onboardingCompletedIds: prev.onboardingCompletedIds.includes('api-key')
          ? prev.onboardingCompletedIds
          : [...prev.onboardingCompletedIds, 'api-key'],
      }));
      notify('Preview key generated', 'Copy it now. Keys are shown only once.', 'success');
      return { key: created, fullSecret: secret.fullSecret };
    },
    [notify]
  );

  const revokeApiKey = useCallback(
    (keyId: string) => {
      setState((prev) => ({
        ...prev,
        apiKeys: prev.apiKeys.map((k) =>
          k.id === keyId
            ? { ...k, status: 'revoked', revokedAt: new Date().toISOString() }
            : k
        ),
      }));
      notify('Key revoked', 'Marked revoked in local preview state.');
    },
    [notify]
  );

  const regenerateApiKey = useCallback(
    (keyId: string): { key: ApiKey; fullSecret: string } | null => {
      const existing = state.apiKeys.find((k) => k.id === keyId);
      if (!existing) return null;
      const secret = generatePreviewSecret(existing.environment ?? 'development');
      const updated: ApiKey = {
        ...existing,
        id: `key_${Date.now().toString(36)}`,
        prefix: secret.prefix,
        lastFour: secret.lastFour,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: undefined,
      };
      setState((prev) => ({
        ...prev,
        apiKeys: [
          updated,
          ...prev.apiKeys.map((k) =>
            k.id === keyId
              ? { ...k, status: 'revoked' as const, revokedAt: new Date().toISOString() }
              : k
          ),
        ],
      }));
      notify('Key regenerated', 'Previous key revoked. Copy the new preview key.', 'success');
      return { key: updated, fullSecret: secret.fullSecret };
    },
    [state.apiKeys, notify]
  );

  const toggleOnboardingStep = useCallback((stepId: OnboardingStepState['id']) => {
    setState((prev) => {
      const exists = prev.onboardingCompletedIds.includes(stepId);
      return {
        ...prev,
        onboardingCompletedIds: exists
          ? prev.onboardingCompletedIds.filter((id) => id !== stepId)
          : [...prev.onboardingCompletedIds, stepId],
      };
    });
  }, []);

  const resetPreviewWorkspace = useCallback(() => {
    setState(DEFAULT_STATE);
    notify('Workspace reset', 'Restored default isolated preview state.');
  }, [notify]);

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0] ?? null,
    [state.projects, state.activeProjectId]
  );

  const visibleTraces = useMemo(() => {
    if (!state.preferences.showPreviewData || !activeProject) return [];
    return PREVIEW_TRACES.filter((trace) => {
      if (trace.projectId !== activeProject.id) return false;
      if (state.activeEnvironment !== 'all' && trace.environment !== state.activeEnvironment) {
        return false;
      }
      return true;
    });
  }, [activeProject, state.activeEnvironment, state.preferences.showPreviewData]);

  const projectApiKeys = useMemo(() => {
    if (!activeProject) return [];
    return state.apiKeys.filter((k) => k.projectId === activeProject.id);
  }, [activeProject, state.apiKeys]);

  const onboardingSteps = useMemo<OnboardingStepState[]>(() => {
    const done = new Set(state.onboardingCompletedIds);
    return [
      {
        id: 'project',
        title: 'Create your first project',
        description: 'Define your Node.js service name, framework, and environments.',
        completed: done.has('project'),
      },
      {
        id: 'api-key',
        title: 'Generate a project API key',
        description: 'Create a scoped environment key for future SDK ingestion.',
        completed: done.has('api-key'),
      },
      {
        id: 'install',
        title: 'Install the Node.js SDK',
        description: 'Add @ghost-request/node to your service dependencies.',
        completed: done.has('install'),
      },
      {
        id: 'configure',
        title: 'Configure your application',
        description: 'Register the request lifecycle middleware before your route handlers.',
        completed: done.has('configure'),
      },
      {
        id: 'first-trace',
        title: 'Send your first trace',
        description: 'Hit a local endpoint and confirm the trace appears in Trace Explorer.',
        completed: done.has('first-trace'),
      },
    ];
  }, [state.onboardingCompletedIds]);

  return {
    user: state.user,
    projects: state.projects,
    apiKeys: state.apiKeys,
    projectApiKeys,
    activeProject,
    activeProjectId: activeProject?.id ?? '',
    activeEnvironment: state.activeEnvironment,
    preferences: state.preferences,
    visibleTraces,
    onboardingSteps,
    toasts,
    dismissToast,
    notify,
    setActiveProjectId,
    setActiveEnvironment,
    updatePreferences,
    updateUserProfile,
    createProject,
    updateProject,
    deleteProject,
    generateApiKey,
    revokeApiKey,
    regenerateApiKey,
    toggleOnboardingStep,
    resetPreviewWorkspace,
  };
}
