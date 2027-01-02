import { randomBytes } from 'crypto';

export interface AppConfig {
  nodeEnv: string;
  serviceName: string;
  appVersion: string;
  betaAdminEmails: string[];
  port: number;
  trustProxy: boolean | number;
  mongodbUri: string;
  mongodbDbName?: string;
  mongodbMaxPoolSize: number;
  mongodbMinPoolSize: number;
  corsOrigins: string[];
  jwtAccessSecret: string;
  jwtAccessExpiresIn: string;
  jwtRefreshSecret: string;
  jwtRefreshExpiresIn: string;
  cookieSecure: boolean;
  cookieSameSite: 'strict' | 'lax' | 'none';
  cookieDomain?: string;
  throttleTtlMs: number;
  throttleLimit: number;
  authThrottleTtlMs: number;
  authThrottleLimit: number;
  ingestMaxBatchSize: number;
  ingestMaxBodyBytes: number;
  ingestMaxMetadataBytes: number;
  ingestMaxStackTraceChars: number;
  ingestThrottleTtlMs: number;
  ingestThrottleLimit: number;
  ingestEventsPerWindow: number;
  swaggerEnabled: boolean;
  usingEphemeralJwtSecrets: boolean;
  defaultSlowTraceThresholdMs: number;
  alertEvaluatorEnabled: boolean;
  alertEvaluationIntervalMs: number;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom: string;
  emailMaxRetries: number;
  appUrl: string;
  oauthCallbackUrl?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  githubClientId?: string;
  githubClientSecret?: string;
  emailVerificationTtlMs: number;
  emailVerificationResendCooldownMs: number;
  emailVerificationMaxAttempts: number;
  passwordResetTtlMs: number;
  passwordResetResendCooldownMs: number;
  traceRetentionDays: number;
  notificationRetentionDays: number;
  resolvedErrorRetentionDays: number;
  retentionCleanupEnabled: boolean;
  retentionCleanupIntervalMs: number;
  retentionBatchSize: number;
  accountDeletionGraceDays: number;
  deletionWorkerBatchSize: number;
  deletionWorkerLockTtlMs: number;
  cronSecret?: string;
  aiProvider?: string;
  aiModel?: string;
  geminiApiKey?: string;
  aiRequestTimeoutMs?: number;
  aiMaxRetries?: number;
  aiMaxInputChars?: number;
  aiThinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  webhookEncryptionKey?: string;
  webhookTimeoutMs?: number;
  webhookMaxRetries?: number;
  alertEscalationEnabled?: boolean;
}

const parsePositiveInt = (
  raw: string | undefined,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
): number => {
  const parsed = Number.parseInt(raw || '', 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.min(parsed, max);
};

const parseTrustProxy = (raw: string | undefined): boolean | number => {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 0 ? num : false;
};

const parseOrigins = (raw: string | undefined, isProd: boolean): string[] => {
  if (!raw || !raw.trim()) {
    if (isProd) {
      throw new Error(
        'CORS_ORIGINS must be explicitly configured (comma-separated allowlist) in production.',
      );
    }
    return ['http://localhost:3000', 'http://127.0.0.1:3000'];
  }
  const origins = raw
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0);

  if (isProd && origins.includes('*')) {
    throw new Error('Wildcard "*" is not permitted in CORS_ORIGINS in production.');
  }

  return origins.filter((origin) => origin !== '*');
};

const parseSameSite = (raw: string | undefined): 'strict' | 'lax' | 'none' => {
  const normalized = raw?.toLowerCase();
  if (normalized === 'strict' || normalized === 'none' || normalized === 'lax') {
    return normalized;
  }
  return 'lax';
};

const hasExplicitMongoDbName = (uri: string): boolean => {
  const withoutQuery = uri.split('?')[0] ?? '';
  const schemeIdx = withoutQuery.indexOf('://');
  if (schemeIdx === -1) return false;
  const afterScheme = withoutQuery.slice(schemeIdx + 3);
  const slashIdx = afterScheme.indexOf('/');
  if (slashIdx === -1) return false;
  return afterScheme.slice(slashIdx + 1).trim().length > 0;
};

const parseOptionalHttpUrl = (
  raw: string | undefined,
  name: string,
  isProd = false,
): string | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${name} must be a valid absolute URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must use http:// or https:// protocol.`);
  }
  if (isProd) {
    if (parsed.username || parsed.password) {
      throw new Error(`${name} must not contain embedded credentials in production.`);
    }
    if (isDisallowedProdHostname(parsed.hostname)) {
      throw new Error(
        `${name} must be a public non-localhost URL in production (received "${parsed.hostname}").`,
      );
    }
  }
  return trimmed
    .replace(/\/+$/, '')
    .replace(/(\/auth\/callback)+$/i, '/auth/callback');
};

const isDisallowedProdHostname = (hostname: string): boolean => {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
};

const parseRequiredHttpUrl = (
  raw: string | undefined,
  name: string,
  devFallback: string,
  isProd: boolean,
): string => {
  const trimmed = raw?.trim();
  if (!trimmed) {
    if (isProd) {
      throw new Error(`${name} must be explicitly configured as an absolute http(s) URL in production.`);
    }
    return devFallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${name} must be a valid absolute URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must use http:// or https:// protocol.`);
  }
  if (isProd) {
    if (parsed.username || parsed.password) {
      throw new Error(`${name} must not contain embedded credentials in production.`);
    }
    if (isDisallowedProdHostname(parsed.hostname)) {
      throw new Error(
        `${name} must be a public non-localhost URL in production (received "${parsed.hostname}").`,
      );
    }
  }
  return trimmed.replace(/\/+$/, '');
};

export function loadAppConfig(): { app: AppConfig } {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  const envAccessSecret = process.env.JWT_ACCESS_SECRET?.trim();
  const envRefreshSecret = process.env.JWT_REFRESH_SECRET?.trim();

  if (isProd && (!envAccessSecret || envAccessSecret.length < 32)) {
    throw new Error(
      'JWT_ACCESS_SECRET must be set to a strong value (>= 32 chars) in production.',
    );
  }
  if (isProd && (!envRefreshSecret || envRefreshSecret.length < 32)) {
    throw new Error(
      'JWT_REFRESH_SECRET must be set to a strong value (>= 32 chars) in production.',
    );
  }
  if (isProd && envAccessSecret === envRefreshSecret) {
    throw new Error(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values in production.',
    );
  }

  const mongodbUri =
    process.env.MONGODB_URI?.trim() ||
    (isProd ? '' : 'mongodb://127.0.0.1:27017/ghost-request');

  if (isProd && !mongodbUri) {
    throw new Error('MONGODB_URI must be configured in production.');
  }

  const usingEphemeralJwtSecrets = !envAccessSecret || !envRefreshSecret;

  const cookieSecure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : isProd;
  const cookieSameSite = parseSameSite(process.env.COOKIE_SAME_SITE);

  if (cookieSameSite === 'none' && !cookieSecure) {
    throw new Error(
      'COOKIE_SECURE must be true when COOKIE_SAME_SITE is set to "none".',
    );
  }

  return {
    app: {
      nodeEnv,
      serviceName: process.env.SERVICE_NAME?.trim() || 'ghost-request-api',
      appVersion: process.env.APP_VERSION?.trim() || '0.1.0-beta.1',
      betaAdminEmails: (process.env.BETA_ADMIN_EMAILS || '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.length > 0),
      port: parsePositiveInt(process.env.PORT, 4000, 1, 65535),
      trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
      mongodbUri,
      mongodbDbName:
        process.env.MONGODB_DB_NAME?.trim() ||
        (hasExplicitMongoDbName(mongodbUri) ? undefined : 'ghost-request'),
      mongodbMaxPoolSize: parsePositiveInt(process.env.MONGODB_MAX_POOL_SIZE, 20, 1, 200),
      mongodbMinPoolSize: parsePositiveInt(process.env.MONGODB_MIN_POOL_SIZE, 2, 0, 50),
      corsOrigins: parseOrigins(process.env.CORS_ORIGINS, isProd),
      jwtAccessSecret: envAccessSecret || randomBytes(48).toString('base64url'),
      jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m',
      jwtRefreshSecret: envRefreshSecret || randomBytes(48).toString('base64url'),
      jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '7d',
      cookieSecure,
      cookieSameSite,
      cookieDomain: process.env.COOKIE_DOMAIN?.trim() || undefined,
      throttleTtlMs: parsePositiveInt(process.env.THROTTLE_TTL_MS, 60000, 1000),
      throttleLimit: parsePositiveInt(process.env.THROTTLE_LIMIT, 120, 1),
      authThrottleTtlMs: parsePositiveInt(process.env.AUTH_THROTTLE_TTL_MS, 60000, 1000),
      authThrottleLimit: parsePositiveInt(process.env.AUTH_THROTTLE_LIMIT, 10, 1),
      ingestMaxBatchSize: parsePositiveInt(process.env.INGEST_MAX_BATCH_SIZE, 100, 1, 1000),
      ingestMaxBodyBytes: parsePositiveInt(
        process.env.INGEST_MAX_BODY_BYTES,
        524288,
        1024,
        10 * 1024 * 1024,
      ),
      ingestMaxMetadataBytes: parsePositiveInt(
        process.env.INGEST_MAX_METADATA_BYTES,
        16384,
        256,
        256 * 1024,
      ),
      ingestMaxStackTraceChars: parsePositiveInt(
        process.env.INGEST_MAX_STACK_TRACE_CHARS,
        4096,
        256,
        65536,
      ),
      ingestThrottleTtlMs: parsePositiveInt(process.env.INGEST_THROTTLE_TTL_MS, 60000, 1000),
      ingestThrottleLimit: parsePositiveInt(process.env.INGEST_THROTTLE_LIMIT, 300, 1),
      ingestEventsPerWindow: parsePositiveInt(
        process.env.INGEST_EVENTS_PER_WINDOW,
        5000,
        1,
      ),
      swaggerEnabled:
        process.env.SWAGGER_ENABLED !== undefined
          ? process.env.SWAGGER_ENABLED === 'true'
          : !isProd,
      usingEphemeralJwtSecrets,
      defaultSlowTraceThresholdMs: parsePositiveInt(
        process.env.DEFAULT_SLOW_TRACE_THRESHOLD_MS,
        500,
        1,
        86_400_000,
      ),
      alertEvaluatorEnabled:
        process.env.ALERT_EVALUATOR_ENABLED !== undefined
          ? process.env.ALERT_EVALUATOR_ENABLED === 'true'
          : nodeEnv !== 'test',
      alertEvaluationIntervalMs: parsePositiveInt(
        process.env.ALERT_EVALUATION_INTERVAL_MS,
        60000,
        10_000,
      ),
      smtpHost: process.env.SMTP_HOST?.trim() || undefined,
      smtpPort: parsePositiveInt(process.env.SMTP_PORT, 587, 1, 65535),
      smtpSecure: process.env.SMTP_SECURE === 'true',
      smtpUser: process.env.SMTP_USER?.trim() || undefined,
      smtpPass: process.env.SMTP_PASS || undefined,
      smtpFrom:
        process.env.SMTP_FROM?.trim() || 'alerts@ghostrequest.local',
      emailMaxRetries: parsePositiveInt(process.env.EMAIL_MAX_RETRIES, 3, 1, 5),
      appUrl: parseRequiredHttpUrl(
        process.env.APP_URL,
        'APP_URL',
        'http://localhost:3000',
        isProd,
      ),
      oauthCallbackUrl: parseOptionalHttpUrl(
        process.env.OAUTH_CALLBACK_URL,
        'OAUTH_CALLBACK_URL',
        isProd,
      ),
      googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
      googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
      githubClientId: process.env.GITHUB_CLIENT_ID?.trim() || undefined,
      githubClientSecret: process.env.GITHUB_CLIENT_SECRET?.trim() || undefined,
      emailVerificationTtlMs:
        parsePositiveInt(process.env.EMAIL_VERIFICATION_TTL_MINUTES, 10, 1, 120) * 60_000,
      emailVerificationResendCooldownMs:
        parsePositiveInt(process.env.EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS, 60, 10, 600) *
        1000,
      emailVerificationMaxAttempts: parsePositiveInt(
        process.env.EMAIL_VERIFICATION_MAX_ATTEMPTS,
        5,
        1,
        10,
      ),
      passwordResetTtlMs:
        parsePositiveInt(process.env.PASSWORD_RESET_TTL_MINUTES, 30, 5, 180) * 60_000,
      passwordResetResendCooldownMs:
        parsePositiveInt(process.env.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS, 60, 10, 600) * 1000,
      traceRetentionDays: parsePositiveInt(process.env.TRACE_RETENTION_DAYS, 30, 1, 3650),
      notificationRetentionDays: parsePositiveInt(
        process.env.NOTIFICATION_RETENTION_DAYS,
        90,
        1,
        3650,
      ),
      resolvedErrorRetentionDays: parsePositiveInt(
        process.env.RESOLVED_ERROR_RETENTION_DAYS,
        90,
        1,
        3650,
      ),
      retentionCleanupEnabled:
        process.env.RETENTION_CLEANUP_ENABLED !== undefined
          ? process.env.RETENTION_CLEANUP_ENABLED === 'true'
          : nodeEnv !== 'test',
      retentionCleanupIntervalMs: parsePositiveInt(
        process.env.RETENTION_CLEANUP_INTERVAL_MS,
        3_600_000,
        60_000,
      ),
      retentionBatchSize: parsePositiveInt(
        process.env.RETENTION_BATCH_SIZE,
        500,
        10,
        5000,
      ),
      accountDeletionGraceDays: parsePositiveInt(
        process.env.ACCOUNT_DELETION_GRACE_DAYS,
        30,
        1,
        365,
      ),
      deletionWorkerBatchSize: parsePositiveInt(
        process.env.DELETION_WORKER_BATCH_SIZE,
        25,
        1,
        200,
      ),
      deletionWorkerLockTtlMs:
        parsePositiveInt(process.env.DELETION_WORKER_LOCK_TTL_MINUTES, 10, 1, 120) * 60_000,
      cronSecret: process.env.CRON_SECRET?.trim() || undefined,
      aiProvider: (process.env.AI_PROVIDER?.trim() || 'gemini').toLowerCase(),
      aiModel: process.env.AI_MODEL?.trim() || 'gemini-helium',
      geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
      aiRequestTimeoutMs: parsePositiveInt(
        process.env.AI_REQUEST_TIMEOUT_MS,
        30_000,
        2_000,
        120_000,
      ),
      aiMaxRetries: parsePositiveInt(process.env.AI_MAX_RETRIES, 2, 0, 5),
      aiMaxInputChars: parsePositiveInt(
        process.env.AI_MAX_INPUT_CHARS,
        24_000,
        2_000,
        100_000,
      ),
      aiThinkingLevel: ((): 'minimal' | 'low' | 'medium' | 'high' => {
        const raw = process.env.AI_THINKING_LEVEL?.trim().toLowerCase();
        if (raw === 'minimal' || raw === 'low' || raw === 'medium' || raw === 'high') {
          return raw;
        }
        return 'medium';
      })(),
      webhookEncryptionKey: process.env.WEBHOOK_ENCRYPTION_KEY?.trim() || undefined,
      webhookTimeoutMs: parsePositiveInt(process.env.WEBHOOK_TIMEOUT_MS, 8000, 1000, 30_000),
      webhookMaxRetries: parsePositiveInt(process.env.WEBHOOK_MAX_RETRIES, 3, 1, 5),
      alertEscalationEnabled:
        process.env.ALERT_ESCALATION_ENABLED !== undefined
          ? process.env.ALERT_ESCALATION_ENABLED === 'true'
          : true,
    },
  };
}
