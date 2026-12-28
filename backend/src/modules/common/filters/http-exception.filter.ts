import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Optional,
} from '@nestjs/common';
import type { Response } from 'express';
import { MetricsService } from '../../observability/metrics.service.js';
import type { CorrelatedRequest } from '../../observability/request-logging.middleware.js';
import { StructuredLoggerService } from '../../observability/structured-logger.service.js';

interface MongoErrorLike {
  code?: number;
  name?: string;
  keyPattern?: Record<string, unknown>;
}

function stripQuery(url: string): string {
  const idx = url.indexOf('?');
  return idx >= 0 ? url.slice(0, idx) : url;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(
    @Optional() private readonly structuredLogger?: StructuredLoggerService,
    @Optional() private readonly metricsService?: MetricsService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<CorrelatedRequest>();
    const safePath = stripQuery(request.originalUrl || request.url || '/');

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let message: string | string[] = 'An unexpected error occurred.';
    let meta: {
      code?: string;
      email?: string;
      retryAfterSeconds?: number;
      attemptsRemaining?: number;
      scheduledDeletionAt?: string;
      deletionRequestedAt?: string;
    } = {};

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
        error = HttpStatus[statusCode] || 'Error';
      } else if (typeof res === 'object' && res !== null) {
        const body = res as {
          message?: string | string[];
          error?: string;
          code?: unknown;
          email?: unknown;
          retryAfterSeconds?: unknown;
          attemptsRemaining?: unknown;
          scheduledDeletionAt?: unknown;
          deletionRequestedAt?: unknown;
        };
        message = body.message || exception.message;
        error = body.error || HttpStatus[statusCode] || 'Error';
        if (typeof body.code === 'string' && body.code.trim()) {
          meta.code = body.code;
        }
        if (typeof body.email === 'string' && body.email.trim()) {
          meta.email = body.email;
        }
        if (
          typeof body.retryAfterSeconds === 'number' &&
          Number.isFinite(body.retryAfterSeconds)
        ) {
          meta.retryAfterSeconds = body.retryAfterSeconds;
        }
        if (
          typeof body.attemptsRemaining === 'number' &&
          Number.isFinite(body.attemptsRemaining)
        ) {
          meta.attemptsRemaining = body.attemptsRemaining;
        }
        if (
          typeof body.scheduledDeletionAt === 'string' &&
          body.scheduledDeletionAt.trim()
        ) {
          meta.scheduledDeletionAt = body.scheduledDeletionAt;
        }
        if (
          typeof body.deletionRequestedAt === 'string' &&
          body.deletionRequestedAt.trim()
        ) {
          meta.deletionRequestedAt = body.deletionRequestedAt;
        }
      }
    } else if (this.isBodyParserError(exception, 'entity.too.large')) {
      statusCode = HttpStatus.PAYLOAD_TOO_LARGE;
      error = 'Payload Too Large';
      message = 'Request payload exceeds the maximum allowed size.';
    } else if (this.isBodyParserError(exception, 'entity.parse.failed')) {
      statusCode = HttpStatus.BAD_REQUEST;
      error = 'Bad Request';
      message = 'Malformed JSON payload.';
    } else if (this.isDuplicateKeyError(exception)) {
      statusCode = HttpStatus.CONFLICT;
      error = 'Conflict';
      const field = Object.keys((exception as MongoErrorLike).keyPattern || {})[0];
      message = field
        ? `A record with this ${field} already exists.`
        : 'A duplicate record already exists.';
    } else {
      const errName = exception instanceof Error ? exception.name : 'UnknownError';
      if (errName.includes('Mongo') || errName.includes('Mongoose')) {
        this.metricsService?.recordDbFailure();
      }
      this.structuredLogger?.log({
        level: 'error',
        message: 'unhandled_exception',
        requestId: request.requestId,
        method: request.method,
        path: safePath,
        statusCode,
        errorCategory: errName,
      });
    }

    response.status(statusCode).json({
      success: false,
      statusCode,
      error,
      message,
      ...meta,
      path: safePath,
      requestId: request.requestId,
      timestamp: new Date().toISOString(),
    });
  }

  private isBodyParserError(exception: unknown, expectedType: string): boolean {
    return (
      typeof exception === 'object' &&
      exception !== null &&
      (exception as { type?: unknown }).type === expectedType
    );
  }

  private isDuplicateKeyError(exception: unknown): boolean {
    return (
      typeof exception === 'object' &&
      exception !== null &&
      (exception as MongoErrorLike).code === 11000
    );
  }
}
