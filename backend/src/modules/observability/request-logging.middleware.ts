import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service.js';
import { StructuredLoggerService } from './structured-logger.service.js';

export interface CorrelatedRequest extends Request {
  requestId?: string;
}

const SAFE_HEADER_ID = /^[A-Za-z0-9._-]{1,64}$/;

function stripQueryString(url: string): string {
  const idx = url.indexOf('?');
  return idx >= 0 ? url.slice(0, idx) : url;
}

@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  constructor(
    private readonly logger: StructuredLoggerService,
    private readonly metrics: MetricsService,
  ) {}

  use(req: CorrelatedRequest, res: Response, next: NextFunction): void {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && SAFE_HEADER_ID.test(incomingId.trim())
        ? incomingId.trim()
        : randomUUID();

    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const rawTraceId = req.headers['x-ghost-trace-id'];
    const traceId =
      typeof rawTraceId === 'string' && SAFE_HEADER_ID.test(rawTraceId.trim())
        ? rawTraceId.trim()
        : undefined;

    const start = process.hrtime.bigint();
    const safePath = stripQueryString(req.originalUrl || req.url || '/');

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
      const statusCode = res.statusCode;

      this.metrics.recordHttpRequest(statusCode, durationMs);

      // Avoid spamming stdout for liveness/readiness polls unless failing.
      if (
        (safePath === '/health' || safePath === '/health/live' || safePath === '/health/ready') &&
        statusCode < 400
      ) {
        return;
      }

      const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
      const errorCategory =
        statusCode >= 500
          ? 'server_error'
          : statusCode === 401 || statusCode === 403
            ? 'auth_error'
            : statusCode === 429
              ? 'rate_limited'
              : statusCode >= 400
                ? 'client_error'
                : undefined;

      this.logger.log({
        level,
        message: 'http_request',
        requestId,
        traceId,
        method: req.method,
        path: safePath,
        statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        errorCategory,
      });
    });

    next();
  }
}
