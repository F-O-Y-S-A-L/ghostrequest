import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { ErrorsModule } from '../errors/errors.module.js';
import { TelemetryModule } from '../telemetry/telemetry.module.js';
import { ApiKeyAuthGuard } from './guards/api-key-auth.guard.js';
import { IngestRateLimitGuard } from './guards/ingest-rate-limit.guard.js';
import { IngestionController } from './ingestion.controller.js';
import { IngestionService } from './ingestion.service.js';

@Module({
  imports: [ApiKeysModule, TelemetryModule, ErrorsModule],
  controllers: [IngestionController],
  providers: [IngestionService, ApiKeyAuthGuard, IngestRateLimitGuard],
  exports: [IngestionService],
})
export class IngestionModule {}
