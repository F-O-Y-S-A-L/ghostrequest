/**
 * GhostRequest Browser RUM helper (@ghost-request/web).
 *
 * Security design:
 * - Designed to export OTLP/HTTP JSON to your own OpenTelemetry Collector endpoint
 *   (NEVER embed a GhostRequest backend ingestion API key in public browser bundles).
 * - Marks every span with `source.type = "browser"` so browser RUM is cleanly
 *   distinguished from backend server telemetry in the Service Map and Trace Explorer.
 * - Injects W3C `traceparent` ONLY into explicitly allowlisted backend origins.
 * - Redacts URL credentials, fragments, and sensitive query parameters automatically.
 */

export type WebFramework = 'react' | 'vue' | 'angular' | 'vanilla';

export interface GhostWebConfig {
  /** Public Collector OTLP/HTTP JSON endpoint (e.g., https://otel.example.com/v1/traces). */
  collectorEndpoint: string;
  serviceName: string;
  serviceNamespace?: string;
  serviceVersion?: string;
  environment?: string;
  framework?: WebFramework;
  /** Origins allowed to receive outgoing W3C `traceparent` headers (CORS must allow `traceparent`). */
  propagateTraceHeaderOrigins?: Array<string | RegExp>;
  sampleRate?: number;
  batchSize?: number;
  maxQueueSize?: number;
  fetchImpl?: typeof fetch;
}

export interface BrowserSpanPayload {
  traceId: string;
  spanId: string;
  name: string;
  kind: 3; // CLIENT
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Array<{ key: string; value: { stringValue?: string; intValue?: number } }>;
  status?: { code: 2; message: string };
}

const SENSITIVE_QUERY_KEYS = new Set([
  'authorization',
  'cookie',
  'set_cookie',
  'x_api_key',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'client_secret',
  'password',
  'passwd',
  'sig',
  'signature',
  'auth',
  'code',
  'session',
  'sessionid',
]);

const SECRET_VALUE_RE =
  /(?:Bearer\s+[A-Za-z0-9._\-~+/]+=*|\bgr_[0-9a-f]{8}_[A-Za-z0-9_-]{8,}\b|(?<![A-Za-z0-9_-])(?:sk_live_|sk_test_|sk-|ghp_|AIza)[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-]))/gi;

function scrubSecretValues(value: string): string {
  return value.replace(SECRET_VALUE_RE, '[REDACTED]');
}

function randomHex(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < byteLen; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeBrowserUrl(rawUrl: string): string {
  if (!rawUrl || !rawUrl.trim()) return '/';
  try {
    const base = typeof globalThis.location?.origin === 'string' ? globalThis.location.origin : 'https://browser.local';
    const parsed = new URL(rawUrl, base);
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    const safeParams: string[] = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      const norm = k.toLowerCase().replace(/-/g, '_');
      if (SENSITIVE_QUERY_KEYS.has(norm)) {
        safeParams.push(`${encodeURIComponent(k)}=[REDACTED]`);
      } else {
        const scrubbedVal = scrubSecretValues(v.slice(0, 128));
        safeParams.push(`${encodeURIComponent(k)}=${scrubbedVal === '[REDACTED]' ? '[REDACTED]' : encodeURIComponent(scrubbedVal)}`);
      }
    }
    const isAbsolute = /^https?:\/\//i.test(rawUrl);
    const originPart = isAbsolute ? parsed.origin : '';
    const safePath = scrubSecretValues(parsed.pathname || '/');
    return `${originPart}${safePath}${safeParams.length > 0 ? `?${safeParams.join('&')}` : ''}`;
  } catch {
    return scrubSecretValues(rawUrl.split('#')[0].slice(0, 512));
  }
}

export class GhostRequestWeb {
  private readonly config: Required<
    Omit<GhostWebConfig, 'serviceNamespace' | 'serviceVersion' | 'propagateTraceHeaderOrigins'>
  > & {
    serviceNamespace?: string;
    serviceVersion?: string;
    propagateTraceHeaderOrigins: Array<string | RegExp>;
  };
  private readonly queue: BrowserSpanPayload[] = [];
  private readonly maxQueueSize: number;

  constructor(config: GhostWebConfig) {
    if (!config.collectorEndpoint?.trim()) {
      throw new Error('GhostRequestWeb requires collectorEndpoint (use an OTel Collector, never embed API keys in browser apps).');
    }
    const rate = config.sampleRate ?? 1;
    if (rate < 0 || rate > 1) {
      throw new Error('sampleRate must be between 0 and 1.');
    }
    this.maxQueueSize = config.maxQueueSize ?? 200;
    this.config = {
      collectorEndpoint: config.collectorEndpoint.trim().replace(/\/+$/, ''),
      serviceName: config.serviceName.trim() || 'browser-app',
      serviceNamespace: config.serviceNamespace?.trim(),
      serviceVersion: config.serviceVersion?.trim(),
      environment: (config.environment ?? 'production').trim().toLowerCase(),
      framework: config.framework ?? 'vanilla',
      propagateTraceHeaderOrigins: config.propagateTraceHeaderOrigins ?? [],
      sampleRate: rate,
      batchSize: config.batchSize ?? 20,
      maxQueueSize: this.maxQueueSize,
      fetchImpl: config.fetchImpl ?? globalThis.fetch.bind(globalThis),
    };
  }

  shouldPropagateTraceHeader(targetUrl: string): boolean {
    let origin = '';
    try {
      const base = typeof globalThis.location?.origin === 'string' ? globalThis.location.origin : 'https://browser.local';
      origin = new URL(targetUrl, base).origin;
    } catch {
      return false;
    }
    return this.config.propagateTraceHeaderOrigins.some((rule) =>
      typeof rule === 'string' ? origin === rule.replace(/\/+$/, '') : rule.test(origin),
    );
  }

  /**
   * Traced browser `fetch` wrapper (works identically inside React, Vue, and Angular).
   * Never captures request/response bodies, cookies, or authorization headers.
   */
  async tracedFetch(input: string | URL, init?: RequestInit): Promise<Response> {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const traceId = randomHex(16);
    const spanId = randomHex(8);
    const traceparent = `00-${traceId}-${spanId}-01`;

    const headers = new Headers(init?.headers);
    if (this.shouldPropagateTraceHeader(rawUrl)) {
      headers.set('traceparent', traceparent);
    }

    const startNanos = String(Date.now() * 1_000_000);
    const safeUrl = sanitizeBrowserUrl(rawUrl);
    let statusCode = 0;
    let errorMsg: string | undefined;

    try {
      const response = await this.config.fetchImpl(input, { ...init, headers });
      statusCode = response.status;
      return response;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Network error';
      throw err;
    } finally {
      const endNanos = String(Math.max(Number(startNanos), Date.now() * 1_000_000));
      const attrs: BrowserSpanPayload['attributes'] = [
        { key: 'http.request.method', value: { stringValue: method } },
        { key: 'url.full', value: { stringValue: safeUrl } },
        { key: 'source.type', value: { stringValue: 'browser' } },
        { key: 'framework', value: { stringValue: this.config.framework } },
      ];
      if (statusCode > 0) {
        attrs.push({ key: 'http.response.status_code', value: { intValue: statusCode } });
      }
      this.enqueue({
        traceId,
        spanId,
        name: `${method} ${safeUrl.split('?')[0]}`,
        kind: 3,
        startTimeUnixNano: startNanos,
        endTimeUnixNano: endNanos,
        attributes: attrs,
        ...(errorMsg || statusCode >= 500
          ? { status: { code: 2, message: errorMsg ?? `HTTP ${statusCode}` } }
          : {}),
      });
    }
  }

  private enqueue(span: BrowserSpanPayload): void {
    if (this.config.sampleRate <= 0) return;
    if (this.config.sampleRate < 1 && Math.random() >= this.config.sampleRate) return;
    if (this.queue.length >= this.maxQueueSize) {
      this.queue.shift();
    }
    this.queue.push(span);
    if (this.queue.length >= this.config.batchSize) {
      void this.flush();
    }
  }

  async flush(): Promise<boolean> {
    if (this.queue.length === 0) return true;
    const batch = this.queue.splice(0, this.queue.length);
    const resAttrs: Array<{ key: string; value: { stringValue: string } }> = [
      { key: 'service.name', value: { stringValue: this.config.serviceName } },
      { key: 'deployment.environment.name', value: { stringValue: this.config.environment } },
      { key: 'telemetry.sdk.language', value: { stringValue: 'webjs' } },
      { key: 'source.type', value: { stringValue: 'browser' } },
      { key: 'framework', value: { stringValue: this.config.framework } },
    ];
    if (this.config.serviceNamespace) {
      resAttrs.push({ key: 'service.namespace', value: { stringValue: this.config.serviceNamespace } });
    }
    if (this.config.serviceVersion) {
      resAttrs.push({ key: 'service.version', value: { stringValue: this.config.serviceVersion } });
    }

    try {
      const res = await this.config.fetchImpl(this.config.collectorEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceSpans: [
            {
              resource: { attributes: resAttrs },
              scopeSpans: [{ scope: { name: '@ghost-request/web' }, spans: batch }],
            },
          ],
        }),
        keepalive: true,
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
