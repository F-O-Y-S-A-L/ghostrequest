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

export interface BackendApiKey {
  id: string;
  projectId: string;
  name: string;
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

async function request<T>(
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

  create(input: { name: string; description?: string }): Promise<BackendProject> {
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
    input: { name?: string },
  ): Promise<CreatedApiKeyResponse> {
    return request<CreatedApiKeyResponse>(
      `/projects/${encodeURIComponent(projectId)}/api-keys`,
      {
        method: 'POST',
        body: JSON.stringify(input),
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

export interface ProjectTraceStatsResponse {
  total: number;
  successful: number;
  failed: number;
  errorRate: number;
  avgDuration: number;
  hasTelemetry: boolean;
  services: string[];
  environments: string[];
  buckets: TraceActivityBucket[];
  recentTraces: BackendTrace[];
  recentErrors: BackendTrace[];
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

export const errorsApi = {
  list(params: {
    projectId: string;
    page?: number;
    limit?: number;
    status?: ErrorGroupStatus;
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
};

export type AlertConditionType =
  | 'error_rate'
  | 'error_count'
  | 'p95_latency'
  | 'new_error_group'
  | 'resolved_error_reappeared';

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface BackendAlertRule {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  conditionType: AlertConditionType;
  threshold: number;
  evaluationWindowMinutes: number;
  cooldownMinutes: number;
  environment: string | null;
  severity: AlertSeverity;
  enabled: boolean;
  lastEvaluatedAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BackendAlertEvent {
  id: string;
  ruleId: string;
  projectId: string;
  ownerId: string;
  conditionType: AlertConditionType;
  title: string;
  message: string;
  observedValue: number;
  threshold: number;
  environment: string | null;
  severity: AlertSeverity;
  triggeredAt: string;
}

export interface PaginatedAlertEventsResponse {
  items: BackendAlertEvent[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AlertEvaluationResponse {
  evaluatedCount: number;
  triggeredCount: number;
  skippedCooldownCount: number;
  events: BackendAlertEvent[];
}

export const alertsApi = {
  listRules(projectId: string): Promise<BackendAlertRule[]> {
    const query = new URLSearchParams({ projectId });
    return request<BackendAlertRule[]>(`/alerts?${query.toString()}`);
  },

  createRule(input: {
    projectId: string;
    name: string;
    conditionType: AlertConditionType;
    threshold: number;
    evaluationWindowMinutes?: number;
    cooldownMinutes?: number;
    environment?: string | null;
    severity?: AlertSeverity;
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
      conditionType?: AlertConditionType;
      threshold?: number;
      evaluationWindowMinutes?: number;
      cooldownMinutes?: number;
      environment?: string | null;
      severity?: AlertSeverity;
      enabled?: boolean;
    },
  ): Promise<BackendAlertRule> {
    return request<BackendAlertRule>(`/alerts/${encodeURIComponent(ruleId)}`, {
      method: 'PATCH',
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
    page?: number;
    limit?: number;
  }): Promise<PaginatedAlertEventsResponse> {
    const query = new URLSearchParams();
    query.set('projectId', params.projectId);
    if (params.ruleId) query.set('ruleId', params.ruleId);
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<PaginatedAlertEventsResponse>(`/alerts/events?${query.toString()}`);
  },

  evaluate(projectId: string): Promise<AlertEvaluationResponse> {
    return request<AlertEvaluationResponse>('/alerts/evaluate', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    });
  },
};

export interface BackendNotification {
  id: string;
  projectId: string;
  ownerId: string;
  alertEventId: string;
  channel: 'in_app' | 'email';
  recipient: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  attempts: number;
  maxAttempts: number;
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

export const notificationsApi = {
  list(params?: {
    projectId?: string;
    channel?: 'in_app' | 'email';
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

