import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config.js';

export interface StructuredLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  service: string;
  environment: string;
  message: string;
  requestId?: string;
  traceId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  errorCategory?: string;
}

@Injectable()
export class StructuredLoggerService {
  private readonly serviceName: string;
  private readonly environment: string;
  private readonly silent: boolean;

  constructor(configService: ConfigService) {
    const appConfig = configService.getOrThrow<AppConfig>('app');
    this.serviceName = appConfig.serviceName;
    this.environment = appConfig.nodeEnv;
    this.silent = appConfig.nodeEnv === 'test';
  }

  log(entry: Omit<StructuredLogEntry, 'timestamp' | 'service' | 'environment'>): void {
    if (this.silent && entry.level !== 'error') {
      return;
    }

    const record: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      service: this.serviceName,
      environment: this.environment,
      level: entry.level,
      message: entry.message,
      ...(entry.requestId ? { requestId: entry.requestId } : {}),
      ...(entry.traceId ? { traceId: entry.traceId } : {}),
      ...(entry.method ? { method: entry.method } : {}),
      ...(entry.path ? { path: entry.path } : {}),
      ...(entry.statusCode !== undefined ? { statusCode: entry.statusCode } : {}),
      ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
      ...(entry.errorCategory ? { errorCategory: entry.errorCategory } : {}),
    };

    const line = JSON.stringify(record);
    if (entry.level === 'error') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }
}
