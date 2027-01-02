import { createHash } from 'node:crypto';
import type { LogLevel } from '../logs/schemas/log-entry.schema.js';
import type { OtelMetricType } from './schemas/otel-metric-point.schema.js';

export interface OtlpKeyValue {
  key?: string;
  value?: {
    stringValue?: string;
    intValue?: string | number;
    doubleValue?: number;
    boolValue?: boolean;
    arrayValue?: { values?: Array<OtlpKeyValue['value']> };
    kvlistValue?: { values?: OtlpKeyValue[] };
  };
}

export interface ParsedW3CTraceParent {
  version: string;
  traceId: string;
  parentSpanId: string;
  traceFlags: string;
  sampled: boolean;
}

const TRACEPARENT_REGEX = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

export function parseTraceParent(header?: string | null): ParsedW3CTraceParent | null {
  if (!header || typeof header !== 'string') return null;
  const match = header.trim().match(TRACEPARENT_REGEX);
  if (!match) return null;
  const [, version, traceId, parentSpanId, traceFlags] = match;
  if (traceId === '00000000000000000000000000000000') return null;
  if (parentSpanId === '0000000000000000') return null;
  const flagsByte = Number.parseInt(traceFlags, 16);
  return {
    version: version.toLowerCase(),
    traceId: traceId.toLowerCase(),
    parentSpanId: parentSpanId.toLowerCase(),
    traceFlags: traceFlags.toLowerCase(),
    sampled: (flagsByte & 0x01) === 0x01,
  };
}

export function extractOtlpAnyValue(val?: OtlpKeyValue['value']): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (val.intValue !== undefined) {
    const n = Number(val.intValue);
    return Number.isFinite(n) ? n : String(val.intValue);
  }
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (typeof val.boolValue === 'boolean') return val.boolValue;
  if (val.arrayValue?.values && Array.isArray(val.arrayValue.values)) {
    return val.arrayValue.values.map((v) => extractOtlpAnyValue(v));
  }
  if (val.kvlistValue?.values && Array.isArray(val.kvlistValue.values)) {
    return attributesToRecord(val.kvlistValue.values);
  }
  return undefined;
}

export function attributesToRecord(attrs?: OtlpKeyValue[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!Array.isArray(attrs)) return out;
  for (const kv of attrs) {
    if (!kv || typeof kv.key !== 'string' || !kv.key.trim()) continue;
    const v = extractOtlpAnyValue(kv.value);
    if (v !== undefined) {
      out[kv.key] = v;
    }
  }
  return out;
}

export function nanosToDate(nanos?: string | number | null): Date {
  if (nanos === undefined || nanos === null || nanos === '') {
    return new Date();
  }
  try {
    const ms = Number(BigInt(String(nanos)) / 1_000_000n);
    if (!Number.isFinite(ms) || ms <= 0) return new Date();
    return new Date(ms);
  } catch {
    const numeric = Number(nanos);
    if (Number.isFinite(numeric) && numeric > 0) {
      return new Date(numeric > 1e15 ? numeric / 1e6 : numeric);
    }
    return new Date();
  }
}

export function mapOtlpSeverityToLogLevel(
  severityNumber?: number,
  severityText?: string,
): LogLevel {
  const txt = (severityText ?? '').trim().toLowerCase();
  if (txt.includes('err') || txt.includes('fatal') || txt.includes('crit')) {
    return 'error';
  }
  if (txt.includes('warn')) return 'warn';
  if (txt.includes('debug') || txt.includes('trace')) return 'debug';
  if (typeof severityNumber === 'number') {
    if (severityNumber >= 17) return 'error';
    if (severityNumber >= 13) return 'warn';
    if (severityNumber >= 9) return 'info';
    if (severityNumber > 0) return 'debug';
  }
  return 'info';
}

export function buildMetricDedupKey(
  name: string,
  serviceName: string,
  timestampIso: string,
  attrs: Record<string, unknown>,
): string {
  const hash = createHash('sha256')
    .update(JSON.stringify({ name, serviceName, timestampIso, attrs }))
    .digest('hex')
    .slice(0, 24);
  return `otlp_${hash}`;
}

export interface NormalizedMetricPoint {
  dedupKey: string;
  name: string;
  metricType: OtelMetricType;
  unit: string;
  serviceName: string;
  environment: string;
  value: number | null;
  count: number | null;
  sum: number | null;
  min: number | null;
  max: number | null;
  attributes: Record<string, unknown> | null;
  resourceAttributes: Record<string, unknown> | null;
  timestamp: Date;
}
