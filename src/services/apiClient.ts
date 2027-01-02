/**
 * Centralized API client for the Ghost Request Phase 2 NestJS backend.
 *
 * Security design:
 * - Access tokens live strictly in JS memory (never localStorage or sessionStorage).
 * - Refresh tokens are managed exclusively by the server via HttpOnly cookies.
 * - Requests use credentials: 'include' so cookies flow on same-origin or allowed CORS origins.
 */

import {
  ConfigError,
  buildApiUrl,
  getApiBaseUrl,
  getApiOrigin,
  normalizeApiBaseUrl,
  resolveApiOrigin,
} from '../config/env';

export { getApiBaseUrl, getApiOrigin, normalizeApiBaseUrl, resolveApiOrigin };

export type AuthProviderKind = 'password' | 'google' | 'github';

export interface BackendUser {
  id: string;
  name: string;
  email: string;
  organization: string;
  role: string;
  emailVerified?: boolean;
  avatarUrl?: string | null;
  authProviders?: AuthProviderKind[];
  accountStatus?: 'active' | 'pending_deletion' | 'deleting';
  deletionRequestedAt?: string | null;
  scheduledDeletionAt?: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BackendProject {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  status: 'active' | 'archived';
  archivedAt: string | null;
  organizationId?: string | null;
  environments?: string[];
  slowTraceThresholdMs?: number | null;
  traceRetentionDays?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedProjectsResponse {
  items: BackendProject[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type ApiKeyEnvironment = 'development' | 'staging' | 'production';

export interface BackendApiKey {
  id: string;
  projectId: string;
  name: string;
  environment: ApiKeyEnvironment | null;
  prefix: string;
  lastFour: string;
  maskedKey: string;
  status: 'active' | 'revoked';
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKeyResponse {
  apiKey: BackendApiKey;
  secretKey: string;
}

export interface AuthResponse {
  user: BackendUser;
  accessToken: string;
}

interface ApiEnvelope<T> {
  success: true;
  data: T;
  timestamp: string;
}

export interface RegistrationResponse {
  verificationRequired: true;
  email: string;
  emailSent: boolean;
  expiresAt: string;
  resendAvailableAt: string;
  resendCooldownSeconds: number;
  message: string;
}

export interface OAuthProvidersStatus {
  google: boolean;
  github: boolean;
  callbackUrl: string;
}

interface ApiErrorEnvelope {
  success: false;
  statusCode: number;
  error: string;
  message: string | string[];
  code?: string;
  email?: string;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
  scheduledDeletionAt?: string;
  deletionRequestedAt?: string;
  path: string;
  timestamp: string;
}

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly isNetworkError: boolean;
  readonly code?: string;
  readonly email?: string;
  readonly retryAfterSeconds?: number;
  readonly attemptsRemaining?: number;
  readonly scheduledDeletionAt?: string;
  readonly deletionRequestedAt?: string;

  constructor(
    message: string,
    statusCode = 0,
    isNetworkError = false,
    meta: {
      code?: string;
      email?: string;
      retryAfterSeconds?: number;
      attemptsRemaining?: number;
      scheduledDeletionAt?: string;
      deletionRequestedAt?: string;
    } = {},
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.isNetworkError = isNetworkError;
    this.code = meta.code;
    this.email = meta.email;
    this.retryAfterSeconds = meta.retryAfterSeconds;
    this.attemptsRemaining = meta.attemptsRemaining;
    this.scheduledDeletionAt = meta.scheduledDeletionAt;
    this.deletionRequestedAt = meta.deletionRequestedAt;
  }
}

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<AuthResponse | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

async function parseErrorResponse(response: Response): Promise<{
  message: string;
  code?: string;
  email?: string;
  retryAfterSeconds?: number;
  attemptsRemaining?: number;
  scheduledDeletionAt?: string;
  deletionRequestedAt?: string;
}> {
  try {
    const body = (await response.json()) as Partial<ApiErrorEnvelope>;
    const meta = {
      code: typeof body.code === 'string' ? body.code : undefined,
      email: typeof body.email === 'string' ? body.email : undefined,
      retryAfterSeconds:
        typeof body.retryAfterSeconds === 'number' ? body.retryAfterSeconds : undefined,
      attemptsRemaining:
        typeof body.attemptsRemaining === 'number' ? body.attemptsRemaining : undefined,
      scheduledDeletionAt:
        typeof body.scheduledDeletionAt === 'string' ? body.scheduledDeletionAt : undefined,
      deletionRequestedAt:
        typeof body.deletionRequestedAt === 'string' ? body.deletionRequestedAt : undefined,
    };
    if (Array.isArray(body.message)) {
      return { message: body.message.join(' '), ...meta };
    }
    if (typeof body.message === 'string' && body.message.trim()) {
      return { message: body.message, ...meta };
    }
    if (typeof body.error === 'string' && body.error.trim()) {
      return { message: body.error, ...meta };
    }
  } catch {
    // Non-JSON response (e.g., proxy connection refused).
  }
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return {
      message:
        'Cannot reach the Ghost Request API server. Start the backend server and MongoDB, then retry.',
    };
  }
  return { message: `Request failed with status ${response.status}.` };
}

async function tryRefreshAccessToken(): Promise<AuthResponse | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    let refreshUrl: string;
    try {
      refreshUrl = buildApiUrl('/auth/refresh', getApiBaseUrl());
    } catch {
      setAccessToken(null);
      return null;
    }
    try {
      const response = await fetch(refreshUrl, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'GhostRequest',
        },
      });
      if (!response.ok) {
        setAccessToken(null);
        return null;
      }
      const envelope = (await response.json()) as ApiEnvelope<AuthResponse>;
      if (envelope?.data?.accessToken) {
        setAccessToken(envelope.data.accessToken);
        return envelope.data;
      }
      setAccessToken(null);
      return null;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
  allowRefresh = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'GhostRequest');
  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  let requestUrl: string;
  try {
    requestUrl = buildApiUrl(path, getApiBaseUrl());
  } catch (err) {
    throw new ApiClientError(
      err instanceof ConfigError
        ? err.message
        : 'API configuration is invalid. Check VITE_API_BASE_URL.',
      0,
      false,
    );
  }

  let response: Response;
  try {
    response = await fetch(requestUrl, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      'Unable to reach the Ghost Request API server. Ensure the backend is running.',
      0,
      true,
    );
  }

  const isAuthPath =
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/register') ||
    path.startsWith('/auth/verify-email') ||
    path.startsWith('/auth/resend-verification') ||
    path.startsWith('/auth/forgot-password') ||
    path.startsWith('/auth/reset-password') ||
    path.startsWith('/auth/oauth/') ||
    path.startsWith('/auth/refresh');

  if (response.status === 401 && allowRefresh && !isAuthPath) {
    const refreshed = await tryRefreshAccessToken();
    if (refreshed) {
      return request<T>(path, options, false);
    }
  }

  if (!response.ok) {
    const parsed = await parseErrorResponse(response);
    throw new ApiClientError(parsed.message, response.status, false, {
      code: parsed.code,
      email: parsed.email,
      retryAfterSeconds: parsed.retryAfterSeconds,
      attemptsRemaining: parsed.attemptsRemaining,
    });
  }

  const envelope = (await response.json()) as ApiEnvelope<T>;
  return envelope.data;
}

export const authApi = {
  register(input: {
    name: string;
    email: string;
    password: string;
    organization?: string;
  }): Promise<RegistrationResponse> {
    return request<RegistrationResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async verifyEmail(input: { email: string; code: string }): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setAccessToken(data.accessToken);
    return data;
  },

  resendVerification(email: string): Promise<{
    sent: true;
    resendCooldownSeconds: number;
    message: string;
  }> {
    return request('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  async login(input: { email: string; password: string }): Promise<AuthResponse> {
    const data = await request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setAccessToken(data.accessToken);
    return data;
  },

  forgotPassword(email: string): Promise<{ sent: true; message: string }> {
    return request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  validateResetToken(
    token: string,
  ): Promise<{ valid: boolean; reason?: 'invalid' | 'expired' | 'used' }> {
    return request(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`);
  },

  resetPassword(input: {
    token: string;
    password: string;
  }): Promise<{ reset: true; message: string }> {
    return request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getOAuthProviders(): Promise<OAuthProvidersStatus> {
    return request<OAuthProvidersStatus>('/auth/oauth/providers');
  },

  getOAuthUrl(
    provider: 'google' | 'github',
    mode?: 'login' | 'register' | 'reauth_cancel',
  ): Promise<{ url: string }> {
    const query = mode ? `?mode=${encodeURIComponent(mode)}` : '';
    return request<{ url: string }>(`/auth/oauth/${provider}/url${query}`);
  },

  getOAuthReauthUrl(provider: 'google' | 'github'): Promise<{ url: string }> {
    return request<{ url: string }>(`/auth/oauth/${provider}/reauth-url`, {
      method: 'POST',
    });
  },

  refresh: tryRefreshAccessToken,

  async logout(): Promise<void> {
    try {
      await request<{ loggedOut: boolean }>(
        '/auth/logout',
        { method: 'POST' },
        false,
      );
    } finally {
      setAccessToken(null);
    }
  },

  me(): Promise<BackendUser> {
    return request<BackendUser>('/auth/me');
  },
};

export const projectsApi = {
  list(params?: {
    page?: number;
    limit?: number;
    status?: 'active' | 'archived' | 'all';
  }): Promise<PaginatedProjectsResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return request<PaginatedProjectsResponse>(`/projects${qs ? `?${qs}` : ''}`);
  },

  get(projectId: string): Promise<BackendProject> {
    return request<BackendProject>(`/projects/${encodeURIComponent(projectId)}`);
  },

  summary(): Promise<
    Array<{
      id: string;
      name: string;
      status: 'active' | 'archived';
      organizationId: string | null;
      environments: string[];
      role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';
      traces24h: number;
      errorRate24h: number;
      openIssues: number;
      activeIncidents: number;
      activeApiKeys: number;
      healthStatus: 'healthy' | 'degraded' | 'critical' | 'no_data';
    }>
  > {
    return request('/projects/summary');
  },

  create(input: {
    name: string;
    description?: string;
    organizationId?: string;
    environments?: string[];
  }): Promise<BackendProject> {
    return request<BackendProject>('/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  update(
    projectId: string,
    input: {
      name?: string;
      description?: string;
      slowTraceThresholdMs?: number | null;
      traceRetentionDays?: number | null;
      environments?: string[];
      organizationId?: string | null;
    },
  ): Promise<BackendProject> {
    return request<BackendProject>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  archive(projectId: string): Promise<BackendProject> {
    return request<BackendProject>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  },
};

export const apiKeysApi = {
  list(projectId: string): Promise<BackendApiKey[]> {
    return request<BackendApiKey[]>(
      `/projects/${encodeURIComponent(projectId)}/api-keys`,
    );
  },

  generate(
    projectId: string,
    input: { name?: string; environment?: ApiKeyEnvironment },
  ): Promise<CreatedApiKeyResponse> {
    return request<CreatedApiKeyResponse>(
      `/projects/${encodeURIComponent(projectId)}/api-keys`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  rotate(
    projectId: string,
    keyId: string,
  ): Promise<{ revokedKey: BackendApiKey; newKey: CreatedApiKeyResponse }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(keyId)}/rotate`,
      {
        method: 'POST',
      },
    );
  },

  revoke(projectId: string, keyId: string): Promise<BackendApiKey> {
    return request<BackendApiKey>(
      `/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(keyId)}`,
      {
        method: 'DELETE',
      },
    );
  },
};

export interface BackendTrace {
  id: string;
  traceId: string;
  projectId: string;
  serviceName: string;
  environment: string;
  operationName: string;
  httpMethod: string | null;
  statusCode: number | null;
  startedAt: string;
  completedAt: string;
  duration: number;
  status: 'ok' | 'error';
  eventCount: number;
  errorCount: number;
  createdAt: string;
}

export interface BackendSpan {
  id: string;
  schemaVersion: string;
  eventId: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  projectId: string;
  serviceName: string;
  environment: string;
  eventType:
    | 'http.request'
    | 'http.client'
    | 'db.query'
    | 'cache.op'
    | 'middleware'
    | 'error'
    | 'custom';
  operationName: string;
  startedAt: string;
  completedAt: string;
  duration: number;
  status: 'ok' | 'error';
  request: {
    method: string;
    route: string;
    url: string;
  } | null;
  response: {
    statusCode: number;
    duration: number;
    outcome: 'success' | 'client_error' | 'server_error' | 'cancelled' | 'unknown';
  } | null;
  error: {
    name: string;
    message: string;
    stackTrace?: string;
  } | null;
  metadata: Record<string, unknown> | null;
}

export interface PaginatedTracesResponse {
  items: BackendTrace[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface TraceDetailResponse {
  trace: BackendTrace;
  spans: BackendSpan[];
}

export interface TraceActivityBucket {
  label: string;
  timestamp: string;
  requests: number;
  errors: number;
  avgDurationMs: number;
}

export type ServiceHealthStatus = 'healthy' | 'degraded' | 'down' | 'unknown';

export interface ServiceHealthItem {
  serviceName: string;
  status: ServiceHealthStatus;
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  maxDuration: number;
  lastSeenAt: string;
  environments: string[];
}

export interface ProjectTraceStatsResponse {
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  hasTelemetry: boolean;
  services: string[];
  environments: string[];
  serviceHealth: ServiceHealthItem[];
  buckets: TraceActivityBucket[];
  recentTraces: BackendTrace[];
  recentErrors: BackendTrace[];
}

export type LiveActivityEventKind = 'trace' | 'error' | 'log' | 'alert';

export interface LiveActivityEvent {
  id: string;
  kind: LiveActivityEventKind;
  projectId: string;
  environment: string | null;
  serviceName: string | null;
  title: string;
  subtitle: string | null;
  status: 'ok' | 'error' | 'warning' | 'info';
  statusCode: number | null;
  duration: number | null;
  traceId: string | null;
  errorGroupId: string | null;
  httpMethod: string | null;
  timestamp: string;
}

export interface GlobalSearchResponse {
  query: string;
  traces: BackendTrace[];
  errors: Array<{
    id: string;
    name: string;
    title: string;
    message: string;
    status: string;
    occurrenceCount: number;
    latestTraceId: string;
    affectedServices: string[];
    lastSeenAt: string;
  }>;
  logs: Array<{
    id: string;
    eventId: string;
    traceId: string;
    spanId: string;
    serviceName: string;
    environment: string;
    eventType: string;
    operationName: string;
    status: 'ok' | 'error';
    duration: number;
    errorMessage: string | null;
    startedAt: string;
  }>;
  services: Array<{
    serviceName: string;
    status: ServiceHealthStatus;
    total: number;
    failed: number;
    errorRate: number;
    avgDuration: number;
    lastSeenAt: string;
  }>;
  alerts: Array<{
    id: string;
    title: string;
    message: string;
    severity: string;
    environment: string | null;
    triggeredAt: string;
  }>;
  totalMatches: number;
}

export interface ListTracesParams {
  projectId: string;
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  status?: 'ok' | 'error';
  httpMethod?: string;
  environment?: string;
  serviceName?: string;
  minDuration?: number;
  maxDuration?: number;
  search?: string;
  sortBy?: 'startedAt' | 'duration' | 'eventCount' | 'errorCount';
  sortOrder?: 'asc' | 'desc';
}

export const tracesApi = {
  list(params: ListTracesParams): Promise<PaginatedTracesResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.status) query.set('status', params.status);
    if (params.httpMethod) query.set('httpMethod', params.httpMethod);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.minDuration !== undefined) query.set('minDuration', String(params.minDuration));
    if (params.maxDuration !== undefined) query.set('maxDuration', String(params.maxDuration));
    if (params.search && params.search.trim()) query.set('search', params.search.trim());
    if (params.sortBy) query.set('sortBy', params.sortBy);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    return request<PaginatedTracesResponse>(`/traces?${query.toString()}`);
  },

  stats(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    from?: string;
    to?: string;
  }): Promise<ProjectTraceStatsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    return request<ProjectTraceStatsResponse>(`/traces/stats?${query.toString()}`);
  },

  activity(params: {
    projectId: string;
    environment?: string;
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<LiveActivityEvent[]> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.limit) query.set('limit', String(params.limit));
    return request<LiveActivityEvent[]>(`/traces/activity?${query.toString()}`);
  },

  search(params: {
    projectId: string;
    q: string;
    environment?: string;
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<GlobalSearchResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    query.set('q', params.q);
    if (params.environment) query.set('environment', params.environment);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.limit) query.set('limit', String(params.limit));
    return request<GlobalSearchResponse>(`/traces/search?${query.toString()}`);
  },

  /**
   * Opens a project-scoped SSE stream using fetch() so the Bearer JWT is sent
   * strictly in the Authorization header (never exposed in URL query strings).
   */
  async streamActivity(
    params: {
      projectId: string;
      environment?: string;
    },
    handlers: {
      signal: AbortSignal;
      onOpen?: () => void;
      onEvent: (event: LiveActivityEvent) => void;
    },
    allowRefresh = true,
  ): Promise<void> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);

    const streamUrl = buildApiUrl(`/traces/stream?${query.toString()}`, getApiBaseUrl());
    const headers = new Headers({
      Accept: 'text/event-stream',
      'X-Requested-With': 'GhostRequest',
    });
    if (inMemoryAccessToken) {
      headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
    }

    const response = await fetch(streamUrl, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: handlers.signal,
    });

    if (response.status === 401 && allowRefresh) {
      const refreshed = await tryRefreshAccessToken();
      if (refreshed && !handlers.signal.aborted) {
        return tracesApi.streamActivity(params, handlers, false);
      }
    }

    if (!response.ok || !response.body) {
      throw new ApiClientError(`Stream connection failed (${response.status}).`, response.status);
    }

    handlers.onOpen?.();

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (!handlers.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryIdx = buffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const rawBlock = buffer.slice(0, boundaryIdx);
          buffer = buffer.slice(boundaryIdx + 2);
          boundaryIdx = buffer.indexOf('\n\n');

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of rawBlock.split(/\r?\n/)) {
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (eventName === 'activity' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as LiveActivityEvent;
              if (parsed && typeof parsed.id === 'string' && typeof parsed.timestamp === 'string') {
                handlers.onEvent(parsed);
              }
            } catch {
              // Ignore malformed SSE payload frames.
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  },

  detail(projectId: string, traceId: string): Promise<TraceDetailResponse> {
    const query = new URLSearchParams({ projectId });
    return request<TraceDetailResponse>(
      `/traces/${encodeURIComponent(traceId)}?${query.toString()}`,
    );
  },

  spans(projectId: string, traceId: string): Promise<BackendSpan[]> {
    const query = new URLSearchParams({ projectId });
    return request<BackendSpan[]>(
      `/traces/${encodeURIComponent(traceId)}/spans?${query.toString()}`,
    );
  },
};

export type ErrorGroupStatus = 'open' | 'resolved' | 'ignored';
export type ErrorCategory = 'expected_http' | 'unexpected_app' | 'unknown';

export interface BackendErrorGroup {
  id: string;
  projectId: string;
  fingerprint: string;
  name: string;
  title: string;
  message: string;
  normalizedMessage: string;
  operationName: string;
  sampleStackTrace: string | null;
  affectedServices: string[];
  affectedEnvironments: string[];
  status: ErrorGroupStatus;
  errorCategory: ErrorCategory;
  statusCode: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrenceCount: number;
  affectedTraceCount: number;
  latestTraceId: string;
  resolvedAt: string | null;
  reopenedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedErrorsResponse {
  items: BackendErrorGroup[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  facets: {
    services: string[];
    environments: string[];
  };
}

export interface ErrorDetailResponse {
  error: BackendErrorGroup;
  occurrenceHistory: Array<{
    timestamp: string;
    label: string;
    count: number;
  }>;
  recentOccurrences: Array<{
    eventId: string;
    traceId: string;
    serviceName: string;
    environment: string;
    occurredAt: string;
  }>;
}

export interface ErrorAffectedTraceItem {
  id: string;
  traceId: string;
  serviceName: string;
  environment: string;
  operationName: string;
  httpMethod: string | null;
  statusCode: number | null;
  startedAt: string;
  duration: number;
  status: 'ok' | 'error';
  errorCount: number;
  errorSummary: { name?: string; message?: string } | null;
}

export interface PaginatedErrorTracesResponse {
  items: ErrorAffectedTraceItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ErrorOccurrenceItem {
  eventId: string;
  traceId: string;
  spanId: string | null;
  serviceName: string;
  environment: string;
  occurredAt: string;
  eventType: string | null;
  operationName: string | null;
  duration: number | null;
  request: { method: string; route: string; url: string } | null;
  response: { statusCode: number; duration: number; outcome: string } | null;
  error: { name: string; message: string; stackTrace?: string } | null;
  metadata: Record<string, unknown> | null;
}

export interface PaginatedErrorOccurrencesResponse {
  items: ErrorOccurrenceItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const errorsApi = {
  list(params: {
    projectId: string;
    page?: number;
    limit?: number;
    status?: ErrorGroupStatus;
    category?: ErrorCategory;
    serviceName?: string;
    environment?: string;
    from?: string;
    to?: string;
    search?: string;
    sortBy?: 'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount' | 'affectedTraceCount';
    sortOrder?: 'asc' | 'desc';
  }): Promise<PaginatedErrorsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.status) query.set('status', params.status);
    if (params.category) query.set('category', params.category);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.environment) query.set('environment', params.environment);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.search && params.search.trim()) query.set('search', params.search.trim());
    if (params.sortBy) query.set('sortBy', params.sortBy);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    return request<PaginatedErrorsResponse>(`/errors?${query.toString()}`);
  },

  detail(projectId: string, errorId: string): Promise<ErrorDetailResponse> {
    const query = new URLSearchParams({ projectId });
    return request<ErrorDetailResponse>(
      `/errors/${encodeURIComponent(errorId)}?${query.toString()}`,
    );
  },

  updateStatus(
    projectId: string,
    errorId: string,
    status: ErrorGroupStatus,
  ): Promise<BackendErrorGroup> {
    return request<BackendErrorGroup>(
      `/errors/${encodeURIComponent(errorId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ projectId, status }),
      },
    );
  },

  occurrences(params: {
    projectId: string;
    errorId: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedErrorOccurrencesResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedErrorOccurrencesResponse>(
      `/errors/${encodeURIComponent(params.errorId)}/occurrences?${query.toString()}`,
    );
  },

  traces(params: {
    projectId: string;
    errorId: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedErrorTracesResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedErrorTracesResponse>(
      `/errors/${encodeURIComponent(params.errorId)}/traces?${query.toString()}`,
    );
  },
};

export interface AnalyticsOverviewResponse {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  errorRate: number;
  avgDuration: number;
  throughputRpm: number;
  windowMinutes: number;
  bucketGranularity: 'minute' | 'hour' | 'day';
  percentiles: {
    p50: number | null;
    p75: number | null;
    p90: number | null;
    p95: number | null;
    p99: number | null;
  };
  percentileMethod: 'mongodb-tdigest-approximate';
  slowThresholdMs: number;
  thresholdSource: 'project' | 'default';
  slowTraceCount: number;
  slowSpanCount: number;
  services: string[];
  environments: string[];
  slowestOperations: Array<{
    operationName: string;
    serviceName: string;
    count: number;
    errorCount: number;
    avgDuration: number;
    maxDuration: number;
    p95Duration: number | null;
    sampleTraceId: string;
  }>;
  slowestServices: Array<{
    serviceName: string;
    count: number;
    errorCount: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
  trends: Array<{
    timestamp: string;
    label: string;
    requests: number;
    errors: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
  environmentComparison: Array<{
    environment: string;
    total: number;
    failed: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
  }>;
}

export interface SlowItemsResponse {
  thresholdMs: number;
  thresholdSource: 'project' | 'default' | 'override';
  slowTraces: Array<{
    id: string;
    traceId: string;
    serviceName: string;
    environment: string;
    operationName: string;
    httpMethod: string | null;
    statusCode: number | null;
    duration: number;
    status: 'ok' | 'error';
    startedAt: string;
  }>;
  slowSpans: Array<{
    id: string;
    traceId: string;
    spanId: string;
    serviceName: string;
    environment: string;
    eventType: string;
    operationName: string;
    duration: number;
    status: 'ok' | 'error';
    startedAt: string;
  }>;
}

export const analyticsApi = {
  overview(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    from?: string;
    to?: string;
  }): Promise<AnalyticsOverviewResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    return request<AnalyticsOverviewResponse>(`/analytics/overview?${query.toString()}`);
  },

  slow(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    from?: string;
    to?: string;
    thresholdMs?: number;
    limit?: number;
  }): Promise<SlowItemsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.thresholdMs) query.set('thresholdMs', String(params.thresholdMs));
    if (params.limit) query.set('limit', String(params.limit));
    return request<SlowItemsResponse>(`/analytics/slow?${query.toString()}`);
  },

  database(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    from?: string;
    to?: string;
    thresholdMs?: number;
    limit?: number;
  }): Promise<DatabaseMonitoringResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.thresholdMs) query.set('thresholdMs', String(params.thresholdMs));
    if (params.limit) query.set('limit', String(params.limit));
    return request<DatabaseMonitoringResponse>(`/analytics/database?${query.toString()}`);
  },

  external(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    from?: string;
    to?: string;
    thresholdMs?: number;
    limit?: number;
  }): Promise<ExternalMonitoringResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.environment) query.set('environment', params.environment);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.thresholdMs) query.set('thresholdMs', String(params.thresholdMs));
    if (params.limit) query.set('limit', String(params.limit));
    return request<ExternalMonitoringResponse>(`/analytics/external?${query.toString()}`);
  },
};

export interface DatabaseMonitoringResponse {
  summary: {
    totalOperations: number;
    failedOperations: number;
    slowOperations: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
    slowThresholdMs: number;
    thresholdSource: 'project' | 'default' | 'override';
  };
  slowestOperations: Array<{
    operationName: string;
    serviceName: string;
    count: number;
    errorCount: number;
    avgDuration: number;
    maxDuration: number;
    p95Duration: number | null;
    sampleTraceId: string;
  }>;
  recentIssues: Array<{
    id: string;
    traceId: string;
    spanId: string;
    parentSpanId: string | null;
    serviceName: string;
    environment: string;
    operationName: string;
    duration: number;
    status: 'ok' | 'error';
    error: { name: string; message: string } | null;
    startedAt: string;
  }>;
  trends: Array<{
    timestamp: string;
    label: string;
    requests: number;
    errors: number;
    avgDuration: number;
  }>;
  connectionPool: {
    readyState: number;
    stateLabel: 'disconnected' | 'connected' | 'connecting' | 'disconnecting';
    poolStatsSupported: boolean;
    current: number | null;
    available: number | null;
    totalCreated: number | null;
    maxPoolSize: number | null;
    note: string;
  };
  facets: {
    services: string[];
    environments: string[];
  };
}

export interface ExternalMonitoringResponse {
  summary: {
    totalCalls: number;
    failedCalls: number;
    timeoutCalls: number;
    connectionErrorCalls: number;
    slowCalls: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
    slowThresholdMs: number;
    thresholdSource: 'project' | 'default' | 'override';
  };
  destinations: Array<{
    destination: string;
    methods: string[];
    count: number;
    errorCount: number;
    timeoutCount: number;
    connectionErrorCount: number;
    errorRate: number;
    avgDuration: number;
    p95Duration: number | null;
    sampleTraceId: string;
  }>;
  recentFailures: Array<{
    id: string;
    traceId: string;
    spanId: string;
    parentSpanId: string | null;
    serviceName: string;
    environment: string;
    method: string | null;
    destination: string;
    url: string | null;
    statusCode: number | null;
    duration: number;
    status: 'ok' | 'error';
    failureKind: 'timeout' | 'connection' | 'http_error' | 'error' | null;
    error: { name: string; message: string } | null;
    startedAt: string;
  }>;
  trends: Array<{
    timestamp: string;
    label: string;
    requests: number;
    errors: number;
    avgDuration: number;
  }>;
  facets: {
    services: string[];
    environments: string[];
  };
}

export type StructuredLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface BackendLogEntry {
  id: string;
  projectId: string;
  eventId: string | null;
  level: StructuredLogLevel;
  message: string;
  serviceName: string;
  environment: string;
  traceId: string | null;
  spanId: string | null;
  requestId: string | null;
  errorGroupId: string | null;
  metadata: Record<string, unknown> | null;
  timestamp: string;
  createdAt: string;
}

export interface PaginatedLogsResponse {
  items: BackendLogEntry[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  summary: {
    levelCounts: Record<StructuredLogLevel, number>;
  };
  facets: {
    services: string[];
    environments: string[];
  };
}

export const logsApi = {
  list(params: {
    projectId: string;
    page?: number;
    limit?: number;
    level?: StructuredLogLevel;
    serviceName?: string;
    environment?: string;
    traceId?: string;
    requestId?: string;
    search?: string;
    from?: string;
    to?: string;
    sortOrder?: 'asc' | 'desc';
  }): Promise<PaginatedLogsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.level) query.set('level', params.level);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.environment) query.set('environment', params.environment);
    if (params.traceId) query.set('traceId', params.traceId);
    if (params.requestId) query.set('requestId', params.requestId);
    if (params.search && params.search.trim()) query.set('search', params.search.trim());
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    return request<PaginatedLogsResponse>(`/logs?${query.toString()}`);
  },
};

export type IssueType = 'error' | 'anomaly' | 'spike' | 'regression' | 'warning';

export type IssueCategory =
  | 'application_error'
  | 'database_error'
  | 'network_error'
  | 'authentication_error'
  | 'performance_issue'
  | 'configuration_error'
  | 'external_api_error'
  | 'unknown';

export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';

export type IssueStatus = 'open' | 'investigating' | 'resolved' | 'ignored';

export type DetectionRuleType =
  | 'error_classification'
  | 'error_spike'
  | 'latency_anomaly'
  | 'error_rate_anomaly'
  | 'volume_anomaly'
  | 'db_degradation'
  | 'regression'
  | 'smart_warning';

export interface IssueEvidence {
  reason: string;
  detectionTime: string;
  windowMinutes: number;
  baselineWindowMinutes: number | null;
  currentValue: number | null;
  baselineValue: number | null;
  changePercent: number | null;
  unit: string | null;
  confidence: 'low' | 'medium' | 'high';
  sampleCount: number;
  baselineSampleCount: number | null;
  affectedEndpoint: string | null;
  affectedService: string | null;
  relevantTelemetry: Array<{
    kind: 'trace' | 'span' | 'error_group' | 'log';
    id: string;
    label: string;
    timestamp: string;
  }>;
}

export interface IssueDeploymentCorrelation {
  deploymentId: string;
  version: string | null;
  deployedAt: string | null;
  evidence: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface BackendIssue {
  id: string;
  projectId: string;
  fingerprint: string;
  issueType: IssueType;
  category: IssueCategory;
  severity: IssueSeverity;
  priorityScore: number;
  priorityFactors: {
    frequencyScore: number;
    serviceImpactScore: number;
    userFacingScore: number;
    degradationScore: number;
    durationScore: number;
    historicalScore: number;
    totalScore: number;
  } | null;
  status: IssueStatus;
  title: string;
  summary: string;
  environment: string;
  serviceName: string | null;
  endpoint: string | null;
  affectedServices: string[];
  affectedEnvironments: string[];
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastEvaluatedAt: string;
  resolvedAt: string | null;
  reopenedAt: string | null;
  ruleId: string | null;
  linkedErrorGroupIds: string[];
  sampleTraceIds: string[];
  deploymentCorrelation: IssueDeploymentCorrelation | null;
  evidence: IssueEvidence;
  statusHistory: Array<{
    fromStatus: IssueStatus | null;
    toStatus: IssueStatus;
    reason: string;
    changedAt: string;
    actorId: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedIssuesResponse {
  items: BackendIssue[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  summary: {
    open: number;
    investigating: number;
    resolved: number;
    ignored: number;
    openCritical: number;
    openHigh: number;
    openMedium: number;
    openLow: number;
  };
  facets: {
    services: string[];
    environments: string[];
  };
}

export interface DetectionThresholds {
  errorRatePercent?: number;
  errorRateMultiplier?: number;
  latencyThresholdMs?: number;
  latencyMultiplier?: number;
  volumeChangePercent?: number;
  spikeMultiplier?: number;
  minSampleCount?: number;
  minErrorCount?: number;
  externalApiFailureCount?: number;
  slowRequestCount?: number;
  warningThresholdRatio?: number;
  dbPoolUtilizationRatio?: number;
}

export interface BackendDetectionRule {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  description: string;
  ruleType: DetectionRuleType;
  enabled: boolean;
  environment: string | null;
  serviceName: string | null;
  evaluationWindowMinutes: number;
  baselineWindowMinutes: number;
  evaluationIntervalMinutes: number;
  cooldownMinutes: number;
  thresholds: DetectionThresholds;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DetectionRunResponse {
  evaluatedRules: number;
  skippedLockedRules: number;
  skippedIntervalRules: number;
  issuesCreated: number;
  issuesUpdated: number;
  issuesReopened: number;
  ranAt: string;
}

export const issuesApi = {
  list(params: {
    projectId: string;
    page?: number;
    limit?: number;
    status?: IssueStatus;
    severity?: IssueSeverity;
    category?: IssueCategory;
    issueType?: IssueType;
    serviceName?: string;
    environment?: string;
    search?: string;
    sortBy?: 'priorityScore' | 'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount';
    sortOrder?: 'asc' | 'desc';
  }): Promise<PaginatedIssuesResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.status) query.set('status', params.status);
    if (params.severity) query.set('severity', params.severity);
    if (params.category) query.set('category', params.category);
    if (params.issueType) query.set('issueType', params.issueType);
    if (params.serviceName) query.set('serviceName', params.serviceName);
    if (params.environment) query.set('environment', params.environment);
    if (params.search?.trim()) query.set('search', params.search.trim());
    if (params.sortBy) query.set('sortBy', params.sortBy);
    if (params.sortOrder) query.set('sortOrder', params.sortOrder);
    return request<PaginatedIssuesResponse>(`/issues?${query.toString()}`);
  },

  detail(projectId: string, issueId: string): Promise<BackendIssue> {
    const query = new URLSearchParams({ projectId });
    return request<BackendIssue>(`/issues/${encodeURIComponent(issueId)}?${query.toString()}`);
  },

  updateStatus(
    projectId: string,
    issueId: string,
    status: IssueStatus,
    reason?: string,
  ): Promise<BackendIssue> {
    return request<BackendIssue>(`/issues/${encodeURIComponent(issueId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ projectId, status, ...(reason ? { reason } : {}) }),
    });
  },

  detect(projectId: string, opts?: { force?: boolean; environment?: string }): Promise<DetectionRunResponse> {
    return request<DetectionRunResponse>('/issues/detect', {
      method: 'POST',
      body: JSON.stringify({ projectId, ...opts }),
    });
  },

  listRules(projectId: string): Promise<BackendDetectionRule[]> {
    const query = new URLSearchParams({ projectId });
    return request<BackendDetectionRule[]>(`/issues/rules?${query.toString()}`);
  },

  createRule(input: {
    projectId: string;
    name: string;
    description?: string;
    ruleType: DetectionRuleType;
    enabled?: boolean;
    environment?: string | null;
    serviceName?: string | null;
    evaluationWindowMinutes?: number;
    baselineWindowMinutes?: number;
    evaluationIntervalMinutes?: number;
    cooldownMinutes?: number;
    thresholds?: DetectionThresholds;
  }): Promise<BackendDetectionRule> {
    return request<BackendDetectionRule>('/issues/rules', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateRule(
    ruleId: string,
    input: {
      projectId: string;
      name?: string;
      description?: string;
      enabled?: boolean;
      environment?: string | null;
      serviceName?: string | null;
      evaluationWindowMinutes?: number;
      baselineWindowMinutes?: number;
      evaluationIntervalMinutes?: number;
      cooldownMinutes?: number;
      thresholds?: DetectionThresholds;
    },
  ): Promise<BackendDetectionRule> {
    return request<BackendDetectionRule>(`/issues/rules/${encodeURIComponent(ruleId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteRule(projectId: string, ruleId: string): Promise<{ deleted: true }> {
    const query = new URLSearchParams({ projectId });
    return request<{ deleted: true }>(
      `/issues/rules/${encodeURIComponent(ruleId)}?${query.toString()}`,
      { method: 'DELETE' },
    );
  },
};

export type InvestigationStatus = 'processing' | 'completed' | 'failed';
export type AiConfidenceLevel = 'low' | 'medium' | 'high';
export type FixVerificationVerdict =
  | 'improved'
  | 'persisting'
  | 'regressed'
  | 'insufficient_data';

export interface RootCauseHypothesis {
  title: string;
  explanation: string;
  whyItHappened: string;
  whereItHappened: string;
  confidence: AiConfidenceLevel;
  supportingEvidence: string[];
  uncertainties: string[];
}

export interface CodeContextFrame {
  file: string;
  line: number | null;
  column: number | null;
  fn: string | null;
  observation: string;
}

export interface CodeContextAnalysis {
  available: boolean;
  summary: string;
  frames: CodeContextFrame[];
  suspiciousPatterns: string[];
}

export interface SuggestedFix {
  title: string;
  description: string;
  rationale: string;
  codeExample: string | null;
  language: string | null;
  riskLevel: AiConfidenceLevel;
}

export interface InvestigationResult {
  executiveSummary: string;
  whatHappened: string;
  errorExplanation: string;
  stackTraceExplanation: string;
  confirmedFacts: string[];
  rootCauseHypotheses: RootCauseHypothesis[];
  affectedServices: string[];
  affectedEndpoints: string[];
  affectedDependencies: string[];
  codeContextAnalysis: CodeContextAnalysis;
  suggestedFixes: SuggestedFix[];
  impact: { technical: string; business: string };
  verificationSteps: string[];
  missingEvidence: string[];
}

export interface InvestigationTimelineEvent {
  timestamp: string;
  kind: 'error' | 'trace' | 'log' | 'db' | 'external' | 'deployment';
  label: string;
  detail: string;
  traceId?: string;
  errorGroupId?: string;
  contributing: boolean;
}

export interface RelatedIssueSummary {
  issueId: string;
  title: string;
  category: string;
  severity: string;
  status: string;
  similarityScore: number;
  resolutionNote: string | null;
  matchReasons: string[];
}

export interface InvestigationEvidenceStats {
  tracesIncluded: number;
  spansIncluded: number;
  logsIncluded: number;
  errorGroupsIncluded: number;
  charsUsed: number;
  redactedCount: number;
  codeContextAvailable: boolean;
}

export interface FixVerificationMetrics {
  windowStart: string;
  windowEnd: string;
  traceCount: number;
  errorTraceCount: number;
  errorOccurrenceCount: number;
  errorRatePercent: number;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface FixVerificationResult {
  checkedAt: string;
  referenceTimestamp: string;
  windowMinutes: number;
  verdict: FixVerificationVerdict;
  summary: string;
  evidenceSufficient: boolean;
  before: FixVerificationMetrics;
  after: FixVerificationMetrics;
  errorFrequencyChangePercent: number | null;
  latencyChangePercent: number | null;
}

export interface BackendInvestigation {
  id: string;
  projectId: string;
  issueId: string;
  evidenceHash: string;
  status: InvestigationStatus;
  provider: string;
  model: string;
  promptVersion: string;
  inputTokensEstimate: number;
  outputTokensEstimate: number;
  totalDurationMs: number;
  attemptCount: number;
  isStale: boolean;
  cacheHit?: boolean;
  completedAt: string | null;
  error: { code: string; message: string; retryable: boolean } | null;
  result: InvestigationResult | null;
  timeline: InvestigationTimelineEvent[];
  relatedIssues: RelatedIssueSummary[];
  evidenceStats: InvestigationEvidenceStats;
  lastFixVerification: FixVerificationResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvestigationEvidencePreview {
  issueId: string;
  aiConfigured: boolean;
  provider: string;
  model: string;
  evidenceHash: string;
  evidenceStats: InvestigationEvidenceStats;
  estimatedInputTokens: number;
  truncatedForBudget: boolean;
  stackFrames: Array<{
    file: string;
    line: number | null;
    column: number | null;
    fn: string | null;
    raw: string;
    isInternal: boolean;
  }>;
  timeline: InvestigationTimelineEvent[];
  relatedIssues: RelatedIssueSummary[];
}

export interface InvestigationHistoryResponse {
  aiConfigured: boolean;
  provider: string;
  model: string;
  items: BackendInvestigation[];
}

export const investigationsApi = {
  history(projectId: string, issueId: string): Promise<InvestigationHistoryResponse> {
    const query = new URLSearchParams({ projectId });
    return request<InvestigationHistoryResponse>(
      `/issues/${encodeURIComponent(issueId)}/investigations?${query.toString()}`,
    );
  },

  evidence(projectId: string, issueId: string): Promise<InvestigationEvidencePreview> {
    const query = new URLSearchParams({ projectId });
    return request<InvestigationEvidencePreview>(
      `/issues/${encodeURIComponent(issueId)}/investigations/evidence?${query.toString()}`,
    );
  },

  analyze(
    projectId: string,
    issueId: string,
    opts?: { force?: boolean; codeContext?: string },
  ): Promise<BackendInvestigation> {
    return request<BackendInvestigation>(
      `/issues/${encodeURIComponent(issueId)}/investigations`,
      {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          ...(opts?.force ? { force: true } : {}),
          ...(opts?.codeContext?.trim() ? { codeContext: opts.codeContext.trim() } : {}),
        }),
      },
    );
  },

  retry(
    projectId: string,
    issueId: string,
    investigationId: string,
  ): Promise<BackendInvestigation> {
    return request<BackendInvestigation>(
      `/issues/${encodeURIComponent(issueId)}/investigations/${encodeURIComponent(investigationId)}/retry`,
      {
        method: 'POST',
        body: JSON.stringify({ projectId }),
      },
    );
  },

  verifyFix(
    projectId: string,
    issueId: string,
    opts?: { since?: string; windowMinutes?: number },
  ): Promise<FixVerificationResult> {
    return request<FixVerificationResult>(
      `/issues/${encodeURIComponent(issueId)}/investigations/verify-fix`,
      {
        method: 'POST',
        body: JSON.stringify({ projectId, ...opts }),
      },
    );
  },
};

export type DependencyNodeKind =
  | 'service'
  | 'frontend'
  | 'api'
  | 'database'
  | 'cache'
  | 'broker'
  | 'external'
  | 'infrastructure'
  | 'unknown';
export type DependencyEdgeKind =
  | 'sync'
  | 'async'
  | 'db'
  | 'cache'
  | 'external'
  | 'infra'
  | 'unknown';
export type DependencyOrigin = 'discovered' | 'manual';
export type ArchitectureHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export type HealthDisplayLabel = 'Healthy' | 'Degraded' | 'Critical' | 'No Data';

export interface NodeInfrastructureInfo {
  name: string;
  technology: string;
  category: 'kubernetes' | 'docker' | 'nginx' | 'cloud' | 'host';
  evidence: string;
}

export interface ArchitectureMapNode {
  id: string;
  name: string;
  displayName?: string;
  namespace?: string | null;
  kind: DependencyNodeKind;
  technology?: string | null;
  category?: string | null;
  health: ArchitectureHealthStatus;
  healthLabel?: HealthDisplayLabel;
  origin: DependencyOrigin;
  environments: string[];
  versions?: string[];
  instances?: string[];
  instanceCount?: number;
  sdkLanguage?: string | null;
  runtime?: string | null;
  frameworks?: string[];
  infrastructure?: NodeInfrastructureInfo[];
  dataQualityWarnings?: string[];
  requestCount: number;
  errorCount: number;
  errorRate: number;
  throughputRpm: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  incomingCount: number;
  outgoingCount: number;
  openIssueCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
}

export interface ArchitectureMapEdge {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceKind: DependencyNodeKind;
  sourceNamespace?: string | null;
  sourceTechnology?: string | null;
  targetId: string;
  targetName: string;
  targetKind: DependencyNodeKind;
  targetNamespace?: string | null;
  targetTechnology?: string | null;
  targetCategory?: string | null;
  edgeKind?: DependencyEdgeKind;
  messagingSystem?: string | null;
  messagingDestination?: string | null;
  evidence?: string | null;
  environment: string;
  origin: DependencyOrigin;
  protocol: string | null;
  description: string | null;
  callCount: number;
  errorCount: number;
  errorRate: number;
  timeoutCount: number;
  connectionErrorCount: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  health: ArchitectureHealthStatus;
  healthLabel?: HealthDisplayLabel;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleTraceIds: string[];
  lastErrorMessage: string | null;
  lastErrorAt: string | null;
}

export interface DependencyFailureAlert {
  dependencyId: string;
  sourceId: string;
  sourceName: string;
  targetId: string;
  targetName: string;
  targetKind: DependencyNodeKind;
  environment: string;
  failureType:
    | 'database_failure'
    | 'external_api_failure'
    | 'service_communication_failure'
    | 'repeated_timeouts'
    | 'connection_failures';
  severity: 'critical' | 'high' | 'medium';
  callCount: number;
  errorCount: number;
  errorRate: number;
  timeoutCount: number;
  connectionErrorCount: number;
  avgLatencyMs: number;
  evidence: string;
  sampleTraceIds: string[];
  lastErrorMessage: string | null;
  lastSeenAt: string;
}

export interface ServiceMapResponse {
  projectId: string;
  environment: string | null;
  from: string;
  to: string;
  windowMinutes: number;
  slowThresholdMs: number;
  hasTelemetry: boolean;
  cacheHit: boolean;
  generatedAt: string;
  truncated?: boolean;
  nodes: ArchitectureMapNode[];
  edges: ArchitectureMapEdge[];
  dependencyFailures: DependencyFailureAlert[];
  summary: {
    totalNodes: number;
    totalEdges: number;
    discoveredEdges: number;
    manualEdges: number;
    healthyNodes: number;
    degradedNodes: number;
    unhealthyNodes: number;
    unknownNodes: number;
    activeFailures: number;
    applicationServices?: number;
    frontendApps?: number;
    databases?: number;
    caches?: number;
    brokers?: number;
    externalServices?: number;
    infrastructureNodes?: number;
    dataQualityWarningCount?: number;
  };
  facets: {
    environments: string[];
    services: string[];
    kinds?: DependencyNodeKind[];
    technologies?: string[];
  };
}

export interface ImpactAnalysisResult {
  targetNodeId: string;
  targetNodeName: string;
  targetNodeKind: DependencyNodeKind;
  targetHealth: ArchitectureHealthStatus;
  directDependentsCount: number;
  transitiveDependentsCount: number;
  totalAffectedCount: number;
  blastRadiusScore: number;
  affectedDependents: Array<{
    nodeId: string;
    nodeName: string;
    nodeKind: DependencyNodeKind;
    health: ArchitectureHealthStatus;
    depth: number;
    impactScore: number;
    relation: 'direct' | 'transitive';
    evidence: string;
  }>;
  criticalPaths: Array<{
    nodeIds: string[];
    nodeNames: string[];
    callCount: number;
    errorRate: number;
  }>;
  evidenceSummary: string;
}

export interface ServiceDetailResponse {
  node: ArchitectureMapNode;
  incomingDependencies: ArchitectureMapEdge[];
  outgoingDependencies: ArchitectureMapEdge[];
  impact: ImpactAnalysisResult;
  recentErrors?: Array<{
    id: string;
    name: string;
    title: string;
    message: string;
    status: string;
    occurrenceCount: number;
    latestTraceId: string;
    lastSeenAt: string;
  }>;
  relatedTraces: Array<{
    id: string;
    traceId: string;
    serviceName: string;
    environment: string;
    operationName: string;
    httpMethod: string | null;
    statusCode: number | null;
    duration: number;
    status: 'ok' | 'error';
    errorCount: number;
    startedAt: string;
  }>;
  relatedIssues: Array<{
    id: string;
    title: string;
    category: string;
    severity: string;
    status: string;
    priorityScore: number;
    occurrenceCount: number;
    lastSeenAt: string;
  }>;
}

export interface DependencyDetailResponse {
  edge: ArchitectureMapEdge;
  failureAlert: DependencyFailureAlert | null;
  evidenceExplanation: string;
  relatedTraces: Array<{
    id: string;
    traceId: string;
    serviceName: string;
    operationName: string;
    httpMethod: string | null;
    statusCode: number | null;
    duration: number;
    status: 'ok' | 'error';
    startedAt: string;
  }>;
  relatedErrors: Array<{
    id: string;
    name: string;
    title: string;
    message: string;
    status: string;
    occurrenceCount: number;
    latestTraceId: string;
    lastSeenAt: string;
  }>;
  relatedIssues: Array<{
    id: string;
    title: string;
    category: string;
    severity: string;
    status: string;
    priorityScore: number;
    lastSeenAt: string;
  }>;
}

export interface ServiceComparisonResponse {
  environment: string | null;
  from: string;
  to: string;
  services: Array<{
    id: string;
    name: string;
    health: ArchitectureHealthStatus;
    requestCount: number;
    throughputRpm: number;
    errorCount: number;
    errorRate: number;
    avgLatencyMs: number | null;
    p50LatencyMs: number | null;
    p95LatencyMs: number | null;
    p99LatencyMs: number | null;
    p95DeltaVsFastestMs: number | null;
    openIssueCount: number;
  }>;
  highlights: string[];
}

export interface RequestFlowResponse {
  traceId: string;
  environment: string;
  totalDurationMs: number;
  status: 'ok' | 'error';
  slowThresholdMs: number;
  servicesVisited: string[];
  slowSpanCount: number;
  failingDependencyCount: number;
  spans: Array<{
    spanId: string;
    parentSpanId: string | null;
    serviceName: string;
    eventType: string;
    operationName: string;
    startedAt: string;
    startOffsetMs: number;
    durationMs: number;
    status: 'ok' | 'error';
    statusCode: number | null;
    depth: number;
    isSlow: boolean;
    isFailingDependency: boolean;
    dependencyTarget: string | null;
    dependencyKind: DependencyNodeKind | null;
    errorName: string | null;
    errorMessage: string | null;
  }>;
}

export const architectureApi = {
  map(params: {
    projectId: string;
    environment?: string;
    from?: string;
    to?: string;
    includeInfrastructure?: boolean;
    kind?: DependencyNodeKind | 'all';
    health?: ArchitectureHealthStatus | 'all';
    search?: string;
  }): Promise<ServiceMapResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.includeInfrastructure) query.set('includeInfrastructure', 'true');
    if (params.kind && params.kind !== 'all') query.set('kind', params.kind);
    if (params.health && params.health !== 'all') query.set('health', params.health);
    if (params.search?.trim()) query.set('search', params.search.trim());
    return request<ServiceMapResponse>(`/architecture/map?${query.toString()}`);
  },

  compare(params: {
    projectId: string;
    environment?: string;
    from?: string;
    to?: string;
    services?: string[];
  }): Promise<ServiceComparisonResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.services?.length) query.set('services', params.services.join(','));
    return request<ServiceComparisonResponse>(`/architecture/compare?${query.toString()}`);
  },

  serviceDetail(params: {
    projectId: string;
    nodeId: string;
    environment?: string;
    from?: string;
    to?: string;
  }): Promise<ServiceDetailResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    return request<ServiceDetailResponse>(
      `/architecture/services/${encodeURIComponent(params.nodeId)}?${query.toString()}`,
    );
  },

  dependencyDetail(params: {
    projectId: string;
    dependencyId: string;
    environment?: string;
    from?: string;
    to?: string;
  }): Promise<DependencyDetailResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    return request<DependencyDetailResponse>(
      `/architecture/dependencies/${encodeURIComponent(params.dependencyId)}?${query.toString()}`,
    );
  },

  requestFlow(projectId: string, traceId: string): Promise<RequestFlowResponse> {
    const query = new URLSearchParams({ projectId });
    return request<RequestFlowResponse>(
      `/architecture/traces/${encodeURIComponent(traceId)}/flow?${query.toString()}`,
    );
  },

  rediscover(projectId: string, environment?: string): Promise<{
    scannedSpans: number;
    discoveredEdges: number;
  }> {
    return request('/architecture/discover', {
      method: 'POST',
      body: JSON.stringify({
        projectId,
        ...(environment && environment !== 'all' ? { environment } : {}),
      }),
    });
  },

  createManualDependency(input: {
    projectId: string;
    environment: string;
    sourceName: string;
    sourceKind: DependencyNodeKind;
    targetName: string;
    targetKind: DependencyNodeKind;
    protocol?: string;
    description?: string;
  }): Promise<ArchitectureMapEdge> {
    return request<ArchitectureMapEdge>('/architecture/dependencies', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteDependency(projectId: string, dependencyId: string): Promise<{ deleted: true }> {
    const query = new URLSearchParams({ projectId });
    return request<{ deleted: true }>(
      `/architecture/dependencies/${encodeURIComponent(dependencyId)}?${query.toString()}`,
      { method: 'DELETE' },
    );
  },
};

export type AlertConditionType =
  | 'error_rate'
  | 'error_count'
  | 'p95_latency'
  | 'request_volume'
  | 'issue_severity'
  | 'dependency_failure'
  | 'service_failure'
  | 'new_error_group'
  | 'resolved_error_reappeared';

export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertPriorityLevel = 'low' | 'medium' | 'high' | 'critical';
export type AlertEventStatus = 'active' | 'acknowledged' | 'resolved' | 'silenced';

export interface AlertAuditEntry {
  action: string;
  actorId: string | null;
  note: string;
  at: string;
}

export interface BackendAlertRule {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  description: string | null;
  conditionType: AlertConditionType;
  threshold: number;
  minOccurrences: number;
  evaluationWindowMinutes: number;
  cooldownMinutes: number;
  environment: string | null;
  serviceName: string | null;
  severity: AlertSeverity;
  priority: AlertPriorityLevel;
  escalationEnabled: boolean;
  escalationAfterMinutes: number;
  escalationPolicy: string | null;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BackendAlertEvent {
  id: string;
  ruleId: string | null;
  projectId: string;
  ownerId: string;
  conditionType: AlertConditionType;
  source: 'rule' | 'issue' | 'dependency';
  status: AlertEventStatus;
  title: string;
  message: string;
  observedValue: number;
  threshold: number;
  environment: string | null;
  serviceName: string | null;
  issueId: string | null;
  incidentId: string | null;
  dedupKey: string | null;
  occurrenceCount: number;
  severity: AlertSeverity;
  priority: AlertPriorityLevel;
  triggeredAt: string;
  lastTriggeredAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  silencedUntil: string | null;
  silencedBy: string | null;
  escalationEnabled: boolean;
  escalationAfterMinutes: number;
  escalationPolicy: string | null;
  escalationLevel: number;
  escalatedAt: string | null;
  auditTrail: AlertAuditEntry[];
}

export interface PaginatedAlertEventsResponse {
  items: BackendAlertEvent[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary?: {
    active: number;
    acknowledged: number;
    resolved: number;
    silenced: number;
    criticalActive: number;
  };
}

export interface AlertEvaluationResponse {
  evaluatedCount: number;
  triggeredCount: number;
  skippedCooldownCount: number;
  deduplicatedCount?: number;
  smartIssueAlertsCount?: number;
  escalatedCount?: number;
  events: BackendAlertEvent[];
}

export interface AlertRulePreviewResponse {
  wouldTrigger: boolean;
  observedValue: number;
  sampleCount: number;
  threshold: number;
  minOccurrences: number;
  windowMinutes: number;
  message: string;
}

export const alertsApi = {
  listRules(projectId: string): Promise<BackendAlertRule[]> {
    const query = new URLSearchParams({ projectId });
    return request<BackendAlertRule[]>(`/alerts?${query.toString()}`);
  },

  createRule(input: {
    projectId: string;
    name: string;
    description?: string | null;
    conditionType: AlertConditionType;
    threshold: number;
    minOccurrences?: number;
    evaluationWindowMinutes?: number;
    cooldownMinutes?: number;
    environment?: string | null;
    serviceName?: string | null;
    severity?: AlertSeverity;
    priority?: AlertPriorityLevel;
    escalationEnabled?: boolean;
    escalationAfterMinutes?: number;
    escalationPolicy?: string | null;
    enabled?: boolean;
  }): Promise<BackendAlertRule> {
    return request<BackendAlertRule>('/alerts', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateRule(
    ruleId: string,
    input: {
      projectId: string;
      name?: string;
      description?: string | null;
      conditionType?: AlertConditionType;
      threshold?: number;
      minOccurrences?: number;
      evaluationWindowMinutes?: number;
      cooldownMinutes?: number;
      environment?: string | null;
      serviceName?: string | null;
      severity?: AlertSeverity;
      priority?: AlertPriorityLevel;
      escalationEnabled?: boolean;
      escalationAfterMinutes?: number;
      escalationPolicy?: string | null;
      enabled?: boolean;
    },
  ): Promise<BackendAlertRule> {
    return request<BackendAlertRule>(`/alerts/${encodeURIComponent(ruleId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  previewRule(input: {
    projectId: string;
    conditionType: AlertConditionType;
    threshold: number;
    minOccurrences?: number;
    evaluationWindowMinutes?: number;
    environment?: string | null;
    serviceName?: string | null;
  }): Promise<AlertRulePreviewResponse> {
    return request<AlertRulePreviewResponse>('/alerts/preview', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteRule(projectId: string, ruleId: string): Promise<{ deleted: true }> {
    const query = new URLSearchParams({ projectId });
    return request<{ deleted: true }>(
      `/alerts/${encodeURIComponent(ruleId)}?${query.toString()}`,
      { method: 'DELETE' },
    );
  },

  listEvents(params: {
    projectId: string;
    ruleId?: string;
    status?: AlertEventStatus;
    priority?: AlertPriorityLevel;
    severity?: AlertSeverity;
    serviceName?: string;
    environment?: string;
    from?: string;
    to?: string;
    sort?: 'newest' | 'oldest' | 'priority';
    page?: number;
    limit?: number;
  }): Promise<PaginatedAlertEventsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.ruleId) query.set('ruleId', params.ruleId);
    if (params.status) query.set('status', params.status);
    if (params.priority) query.set('priority', params.priority);
    if (params.severity) query.set('severity', params.severity);
    if (params.serviceName && params.serviceName !== 'all') {
      query.set('serviceName', params.serviceName);
    }
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.sort) query.set('sort', params.sort);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedAlertEventsResponse>(`/alerts/events?${query.toString()}`);
  },

  getAlert(projectId: string, alertId: string): Promise<BackendAlertEvent> {
    const query = new URLSearchParams({ projectId });
    return request<BackendAlertEvent>(
      `/alerts/events/${encodeURIComponent(alertId)}?${query.toString()}`,
    );
  },

  acknowledge(projectId: string, alertId: string, note?: string): Promise<BackendAlertEvent> {
    return request<BackendAlertEvent>(
      `/alerts/events/${encodeURIComponent(alertId)}/acknowledge`,
      { method: 'POST', body: JSON.stringify({ projectId, note }) },
    );
  },

  resolve(projectId: string, alertId: string, note?: string): Promise<BackendAlertEvent> {
    return request<BackendAlertEvent>(
      `/alerts/events/${encodeURIComponent(alertId)}/resolve`,
      { method: 'POST', body: JSON.stringify({ projectId, note }) },
    );
  },

  reopen(projectId: string, alertId: string, note?: string): Promise<BackendAlertEvent> {
    return request<BackendAlertEvent>(
      `/alerts/events/${encodeURIComponent(alertId)}/reopen`,
      { method: 'POST', body: JSON.stringify({ projectId, note }) },
    );
  },

  silence(
    projectId: string,
    alertId: string,
    durationMinutes: number,
    note?: string,
  ): Promise<BackendAlertEvent> {
    return request<BackendAlertEvent>(
      `/alerts/events/${encodeURIComponent(alertId)}/silence`,
      { method: 'POST', body: JSON.stringify({ projectId, durationMinutes, note }) },
    );
  },

  evaluate(projectId: string): Promise<AlertEvaluationResponse> {
    return request<AlertEvaluationResponse>('/alerts/evaluate', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    });
  },
};

export type IntegrationChannel = 'email' | 'slack' | 'discord' | 'webhook';

export interface BackendNotification {
  id: string;
  projectId: string;
  ownerId: string;
  alertEventId: string;
  integrationId?: string | null;
  channel: 'in_app' | IntegrationChannel;
  recipient: string;
  severity: AlertSeverity;
  priority?: AlertPriorityLevel;
  title: string;
  message: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  attempts: number;
  maxAttempts: number;
  responseStatus?: number | null;
  lastError: string | null;
  readAt: string | null;
  sentAt: string | null;
  nextRetryAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedNotificationsResponse {
  items: BackendNotification[];
  unreadCount: number;
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface NotificationPreferenceResponse {
  userId: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  emailAddress: string | null;
  effectiveEmail: string | null;
  minSeverity: AlertSeverity;
  smtpConfigured: boolean;
  updatedAt: string | null;
}

export interface NotificationIntegrationView {
  id: string;
  projectId: string;
  name: string;
  channel: IntegrationChannel;
  enabled: boolean;
  minPriority: AlertPriorityLevel;
  environment: string | null;
  targetSummary: string;
  hasSecret: boolean;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  lastTestedAt: string | null;
  lastTestStatus: 'ok' | 'failed' | 'skipped' | null;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationDeliveryStats {
  sent: number;
  pending: number;
  failed: number;
  skipped: number;
}

export interface IntegrationTestResult {
  status: 'ok' | 'failed' | 'skipped';
  attempts: number;
  responseStatus: number | null;
  error: string | null;
}

export const notificationsApi = {
  list(params?: {
    projectId?: string;
    channel?: 'in_app' | IntegrationChannel;
    status?: 'pending' | 'sent' | 'failed' | 'skipped';
    unreadOnly?: boolean;
    page?: number;
    limit?: number;
  }): Promise<PaginatedNotificationsResponse> {
    const query = new URLSearchParams();
    if (params?.projectId) query.set('projectId', params.projectId);
    if (params?.channel) query.set('channel', params.channel);
    if (params?.status) query.set('status', params.status);
    if (params?.unreadOnly) query.set('unreadOnly', 'true');
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return request<PaginatedNotificationsResponse>(
      `/notifications${qs ? `?${qs}` : ''}`,
    );
  },

  markRead(id: string): Promise<BackendNotification> {
    return request<BackendNotification>(
      `/notifications/${encodeURIComponent(id)}/read`,
      { method: 'PATCH' },
    );
  },

  markAllRead(projectId?: string): Promise<{ modifiedCount: number }> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return request<{ modifiedCount: number }>(`/notifications/read-all${qs}`, {
      method: 'POST',
    });
  },

  getPreferences(): Promise<NotificationPreferenceResponse> {
    return request<NotificationPreferenceResponse>('/notifications/preferences');
  },

  updatePreferences(input: {
    inAppEnabled?: boolean;
    emailEnabled?: boolean;
    emailAddress?: string | null;
    minSeverity?: AlertSeverity;
  }): Promise<NotificationPreferenceResponse> {
    return request<NotificationPreferenceResponse>('/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
};

export const integrationsApi = {
  list(projectId: string): Promise<NotificationIntegrationView[]> {
    const query = new URLSearchParams({ projectId });
    return request<NotificationIntegrationView[]>(
      `/notifications/integrations?${query.toString()}`,
    );
  },

  deliveryStats(projectId: string): Promise<NotificationDeliveryStats> {
    const query = new URLSearchParams({ projectId });
    return request<NotificationDeliveryStats>(
      `/notifications/integrations/delivery-stats?${query.toString()}`,
    );
  },

  create(input: {
    projectId: string;
    name: string;
    channel: IntegrationChannel;
    target: string;
    signingSecret?: string | null;
    enabled?: boolean;
    minPriority?: AlertPriorityLevel;
    environment?: string | null;
  }): Promise<NotificationIntegrationView> {
    return request<NotificationIntegrationView>('/notifications/integrations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  update(
    id: string,
    input: {
      projectId: string;
      name?: string;
      target?: string;
      signingSecret?: string | null;
      enabled?: boolean;
      minPriority?: AlertPriorityLevel;
      environment?: string | null;
    },
  ): Promise<NotificationIntegrationView> {
    return request<NotificationIntegrationView>(
      `/notifications/integrations/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(input) },
    );
  },

  test(projectId: string, id: string): Promise<IntegrationTestResult> {
    return request<IntegrationTestResult>(
      `/notifications/integrations/${encodeURIComponent(id)}/test`,
      { method: 'POST', body: JSON.stringify({ projectId }) },
    );
  },

  remove(projectId: string, id: string): Promise<{ deleted: true }> {
    const query = new URLSearchParams({ projectId });
    return request<{ deleted: true }>(
      `/notifications/integrations/${encodeURIComponent(id)}?${query.toString()}`,
      { method: 'DELETE' },
    );
  },
};

export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low';
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';

export interface IncidentNote {
  id: string;
  authorId: string;
  authorEmail: string | null;
  content: string;
  createdAt: string;
}

export interface IncidentTimelineEntry {
  id: string;
  type: string;
  message: string;
  actorId: string | null;
  actorLabel?: string | null;
  metadata?: Record<string, unknown>;
  at: string;
}

export interface IncidentView {
  id: string;
  projectId: string;
  ownerId: string;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  environment: string;
  affectedServices: string[];
  assigneeEmail: string | null;
  assigneeName: string | null;
  createdBy: string | null;
  alertEventIds: string[];
  issueIds: string[];
  traceIds: string[];
  releaseIds: string[];
  deploymentVersion: string | null;
  investigationNotes: IncidentNote[];
  timeline: IncidentTimelineEntry[];
  startedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedIncidentsResponse {
  items: IncidentView[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface IncidentInvestigationResponse {
  incident: IncidentView;
  alerts: Array<{
    id: string;
    title: string;
    priority: AlertPriorityLevel;
    status: AlertEventStatus;
    serviceName: string | null;
    occurrenceCount: number;
    triggeredAt: string;
  }>;
  issues: Array<{
    id: string;
    title: string;
    severity: string;
    category: string;
    status: string;
    priorityScore: number;
    lastSeenAt: string;
  }>;
  aiInvestigations: Array<{
    id: string;
    issueId: string;
    status: string;
    summary: string;
    rootCause: string | null;
    suggestedFixes: string[];
    confidence: string | number | null;
    generatedAt: string | null;
  }>;
  errors: Array<{
    id: string;
    name: string;
    title: string;
    message: string;
    occurrenceCount: number;
    latestTraceId: string | null;
    lastSeenAt: string;
  }>;
  traces: Array<{
    id: string;
    traceId: string;
    serviceName: string;
    operationName: string;
    statusCode: number;
    duration: number;
    status: string;
    startedAt: string;
  }>;
  logs: Array<{
    id: string;
    level: string;
    message: string;
    serviceName: string;
    traceId: string | null;
    timestamp: string;
  }>;
  dependencies: Array<{
    id: string;
    sourceName: string;
    targetName: string;
    targetKind: string;
    callCount: number;
    errorCount: number;
  }>;
  releases: Array<{
    id: string;
    version: string;
    environment: string;
    deployedAt: string;
    commitSha: string | null;
  }>;
}

export const incidentsApi = {
  list(params: {
    projectId: string;
    status?: IncidentStatus;
    severity?: IncidentSeverity;
    environment?: string;
    serviceName?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedIncidentsResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.status) query.set('status', params.status);
    if (params.severity) query.set('severity', params.severity);
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.serviceName && params.serviceName !== 'all') {
      query.set('serviceName', params.serviceName);
    }
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedIncidentsResponse>(`/incidents?${query.toString()}`);
  },

  getById(projectId: string, incidentId: string): Promise<IncidentView> {
    const query = new URLSearchParams({ projectId });
    return request<IncidentView>(
      `/incidents/${encodeURIComponent(incidentId)}?${query.toString()}`,
    );
  },

  getInvestigation(
    projectId: string,
    incidentId: string,
  ): Promise<IncidentInvestigationResponse> {
    const query = new URLSearchParams({ projectId });
    return request<IncidentInvestigationResponse>(
      `/incidents/${encodeURIComponent(incidentId)}/investigation?${query.toString()}`,
    );
  },

  create(input: {
    projectId: string;
    title: string;
    summary?: string;
    severity?: IncidentSeverity;
    environment?: string;
    affectedServices?: string[];
    assigneeEmail?: string | null;
    assigneeName?: string | null;
    alertEventIds?: string[];
    issueIds?: string[];
    traceIds?: string[];
    releaseIds?: string[];
    deploymentVersion?: string | null;
  }): Promise<IncidentView> {
    return request<IncidentView>('/incidents', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  update(
    incidentId: string,
    input: {
      projectId: string;
      status?: IncidentStatus;
      severity?: IncidentSeverity;
      assigneeEmail?: string | null;
      assigneeName?: string | null;
      deploymentVersion?: string | null;
      note?: string;
    },
  ): Promise<IncidentView> {
    return request<IncidentView>(`/incidents/${encodeURIComponent(incidentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  addNote(
    incidentId: string,
    projectId: string,
    content: string,
  ): Promise<IncidentView> {
    return request<IncidentView>(`/incidents/${encodeURIComponent(incidentId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ projectId, content }),
    });
  },

  linkArtifact(
    incidentId: string,
    projectId: string,
    kind: 'alert' | 'issue' | 'trace' | 'release',
    refId: string,
  ): Promise<IncidentView> {
    return request<IncidentView>(`/incidents/${encodeURIComponent(incidentId)}/links`, {
      method: 'POST',
      body: JSON.stringify({ projectId, kind, refId }),
    });
  },
};

export type ReleaseHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'regressed'
  | 'insufficient_data';

export interface ReleaseWindowStats {
  requestCount: number;
  errorCount: number;
  errorRatePercent: number;
  throughputRpm: number;
  avgLatencyMs: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
}

export interface ReleaseRegressionFinding {
  kind: 'error_rate_spike' | 'latency_regression' | 'new_error_groups';
  severity: 'critical' | 'high' | 'medium';
  evidence: string;
  baselineValue: number;
  currentValue: number;
  deltaPercent: number | null;
}

export interface ReleaseView {
  id: string;
  projectId: string;
  version: string;
  environment: string;
  services: string[];
  deployedAt: string;
  commitSha: string | null;
  author: string | null;
  notes: string | null;
  source: 'api' | 'manual';
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PaginatedReleasesResponse {
  items: ReleaseView[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ReleaseHealthView {
  release: ReleaseView;
  windowMinutes: number;
  status: ReleaseHealthStatus;
  assessmentNote: string;
  before: ReleaseWindowStats;
  after: ReleaseWindowStats;
  newErrors: Array<{
    id: string;
    name: string;
    title: string;
    occurrenceCount: number;
    firstSeenAt: string;
  }>;
  affectedServices: Array<{
    serviceName: string;
    requestCount: number;
    errorCount: number;
    errorRatePercent: number;
    avgLatencyMs: number;
  }>;
  affectedEndpoints: Array<{
    endpoint: string;
    requestCount: number;
    errorCount: number;
    errorRatePercent: number;
  }>;
  regressions: ReleaseRegressionFinding[];
  relatedIssuesCount: number;
  relatedIncidents: Array<{
    id: string;
    title: string;
    severity: string;
    status: string;
    startedAt: string;
  }>;
}

export interface ReleaseComparisonResponse {
  windowMinutes: number;
  base: {
    release: ReleaseView;
    status: ReleaseHealthStatus;
    stats: ReleaseWindowStats;
    issueCount: number;
    incidentCount: number;
    regressions: ReleaseRegressionFinding[];
  };
  target: {
    release: ReleaseView;
    status: ReleaseHealthStatus;
    stats: ReleaseWindowStats;
    issueCount: number;
    incidentCount: number;
    regressions: ReleaseRegressionFinding[];
  };
  deltas: {
    errorRateDeltaPercent: number | null;
    avgLatencyDeltaMs: number | null;
    p95LatencyDeltaMs: number | null;
    p99LatencyDeltaMs: number | null;
    throughputDeltaRpm: number | null;
    issueCountDelta: number;
    incidentCountDelta: number;
  };
}

export const releasesApi = {
  list(params: {
    projectId: string;
    environment?: string;
    serviceName?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedReleasesResponse> {
    const query = new URLSearchParams({ projectId: params.projectId });
    if (params.environment && params.environment !== 'all') {
      query.set('environment', params.environment);
    }
    if (params.serviceName && params.serviceName !== 'all') {
      query.set('serviceName', params.serviceName);
    }
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedReleasesResponse>(`/releases?${query.toString()}`);
  },

  register(input: {
    projectId: string;
    version: string;
    environment: string;
    services?: string[];
    deployedAt?: string;
    commitSha?: string | null;
    author?: string | null;
    notes?: string | null;
    source?: 'api' | 'manual';
  }): Promise<ReleaseView> {
    return request<ReleaseView>('/releases', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getHealth(
    projectId: string,
    releaseId: string,
    windowMinutes = 60,
  ): Promise<ReleaseHealthView> {
    const query = new URLSearchParams({
      projectId,
      windowMinutes: String(windowMinutes),
    });
    return request<ReleaseHealthView>(
      `/releases/${encodeURIComponent(releaseId)}/health?${query.toString()}`,
    );
  },

  compare(
    projectId: string,
    baseId: string,
    targetId: string,
    windowMinutes = 60,
  ): Promise<ReleaseComparisonResponse> {
    const query = new URLSearchParams({
      projectId,
      baseId,
      targetId,
      windowMinutes: String(windowMinutes),
    });
    return request<ReleaseComparisonResponse>(`/releases/compare?${query.toString()}`);
  },

  remove(projectId: string, releaseId: string): Promise<{ deleted: true }> {
    const query = new URLSearchParams({ projectId });
    return request<{ deleted: true }>(
      `/releases/${encodeURIComponent(releaseId)}?${query.toString()}`,
      { method: 'DELETE' },
    );
  },
};

export interface OperationsSummaryResponse {
  projectId: string;
  environment: string | null;
  generatedAt: string;
  counts: {
    activeIncidents: number;
    activeAlerts: number;
    criticalAlerts: number;
    unresolvedIssues: number;
    recentReleases: number;
    failedDeliveries: number;
  };
  deliveryStatus: NotificationDeliveryStats;
  activeIncidents: IncidentView[];
  criticalAlerts: Array<{
    id: string;
    title: string;
    priority: AlertPriorityLevel;
    status: AlertEventStatus;
    serviceName: string | null;
    environment: string | null;
    issueId: string | null;
    escalationLevel: number;
    triggeredAt: string;
  }>;
  unresolvedIssues: Array<{
    id: string;
    title: string;
    severity: string;
    category: string;
    serviceName: string | null;
    environment: string | null;
    priorityScore: number;
    occurrenceCount: number;
    lastSeenAt: string;
  }>;
  recentReleases: Array<{
    id: string;
    version: string;
    environment: string;
    services: string[];
    commitSha: string | null;
    author: string | null;
    deployedAt: string;
  }>;
}

export const operationsApi = {
  getSummary(projectId: string, environment?: string): Promise<OperationsSummaryResponse> {
    const query = new URLSearchParams({ projectId });
    if (environment && environment !== 'all') {
      query.set('environment', environment);
    }
    return request<OperationsSummaryResponse>(`/operations/summary?${query.toString()}`);
  },
};

export interface AccountDeletionReport {
  userId: string;
  projectsDeleted: number;
  deleted: Record<string, number>;
}

export interface ProjectDeletionReport {
  projectId: string;
  deleted: Record<string, number>;
}

export function deleteProjectPermanently(projectId: string): Promise<ProjectDeletionReport> {
  return request<ProjectDeletionReport>(
    `/projects/${encodeURIComponent(projectId)}/permanent`,
    { method: 'DELETE' },
  );
}

export interface AccountDeletionRequestResponse {
  status: 'pending_deletion';
  deletionRequestedAt: string;
  scheduledDeletionAt: string;
  gracePeriodDays: number;
  apiKeysRevokedCount: number;
  emailSent: boolean;
  message: string;
}

export type RecoveryTokenValidationResponse =
  | {
      valid: true;
      emailHint: string;
      authProviders: AuthProviderKind[];
      deletionRequestedAt: string | null;
      scheduledDeletionAt: string | null;
    }
  | {
      valid: false;
      reason: 'invalid' | 'used' | 'expired' | 'not_pending' | 'deadline_passed';
      scheduledDeletionAt?: string | null;
    };

export interface CancelAccountDeletionResponse {
  cancelled: true;
  alreadyActive: boolean;
  requiresLogin: true;
  apiKeysRemainRevoked: true;
  emailSent: boolean;
  message: string;
}

export const accountDeletionApi = {
  requestDeletion(input: {
    confirmation: 'DELETE';
    password?: string;
    reauthToken?: string;
  }): Promise<AccountDeletionRequestResponse> {
    return request<AccountDeletionRequestResponse>('/auth/account/request-deletion', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getReauthOAuthUrl(provider: 'google' | 'github'): Promise<{ url: string }> {
    return authApi.getOAuthReauthUrl(provider);
  },

  validateRecoveryToken(token: string): Promise<RecoveryTokenValidationResponse> {
    return request<RecoveryTokenValidationResponse>(
      `/auth/account/recovery/validate?token=${encodeURIComponent(token)}`,
      {},
      false,
    );
  },

  cancelDeletion(input: {
    email?: string;
    password?: string;
    reauthToken?: string;
    cancelToken?: string;
  }): Promise<CancelAccountDeletionResponse> {
    return request<CancelAccountDeletionResponse>(
      '/auth/account/cancel-deletion',
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
      false,
    );
  },
};

export function deleteAccountPermanently(): Promise<AccountDeletionReport> {
  return request<AccountDeletionReport>('/auth/account', { method: 'DELETE' });
}

export interface PlatformLimitsResponse {
  appVersion: string;
  ingestion: {
    maxBatchSize: number;
    maxBodyBytes: number;
    maxMetadataBytes: number;
    maxStackTraceChars: number;
    requestsPerWindow: number;
    eventsPerWindow: number;
    windowMs: number;
    enforcementScope: string;
  };
  api: {
    requestsPerWindow: number;
    windowMs: number;
    authRequestsPerWindow: number;
    authWindowMs: number;
  };
  retention: {
    defaultTraceRetentionDays: number;
    notificationRetentionDays: number;
    resolvedErrorRetentionDays: number;
    cleanupEnabled: boolean;
    cleanupIntervalMs: number;
  };
  currentUsage: {
    activeProjects: number;
    totalProjects: number;
    maxProjectsLimit: number | null;
  };
}

export const opsApi = {
  limits(): Promise<PlatformLimitsResponse> {
    return request<PlatformLimitsResponse>('/ops/limits');
  },
};

export type FeedbackCategory = 'bug' | 'feature' | 'general';
export type FeedbackStatus = 'open' | 'reviewing' | 'closed';

export interface BackendFeedback {
  id: string;
  category: FeedbackCategory;
  title: string;
  description: string;
  userId: string;
  projectId: string | null;
  appVersion: string;
  status: FeedbackStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedFeedbackResponse {
  items: BackendFeedback[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const feedbackApi = {
  capabilities(): Promise<{ isAdmin: boolean }> {
    return request<{ isAdmin: boolean }>('/feedback/capabilities');
  },

  submit(input: {
    category: FeedbackCategory;
    title: string;
    description: string;
    projectId?: string;
    appVersion?: string;
  }): Promise<BackendFeedback> {
    return request<BackendFeedback>('/feedback', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listMine(params?: {
    page?: number;
    limit?: number;
    status?: FeedbackStatus;
    category?: FeedbackCategory;
  }): Promise<PaginatedFeedbackResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    if (params?.category) query.set('category', params.category);
    const qs = query.toString();
    return request<PaginatedFeedbackResponse>(`/feedback/mine${qs ? `?${qs}` : ''}`);
  },

  listAdmin(params?: {
    page?: number;
    limit?: number;
    status?: FeedbackStatus;
    category?: FeedbackCategory;
  }): Promise<PaginatedFeedbackResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.status) query.set('status', params.status);
    if (params?.category) query.set('category', params.category);
    const qs = query.toString();
    return request<PaginatedFeedbackResponse>(`/feedback/admin${qs ? `?${qs}` : ''}`);
  },

  updateAdminStatus(id: string, status: FeedbackStatus): Promise<BackendFeedback> {
    return request<BackendFeedback>(`/feedback/admin/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },
};

