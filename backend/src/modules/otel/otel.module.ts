import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { IngestionModule } from '../ingestion/ingestion.module.js';
import { LogsModule } from '../logs/logs.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { OtelController } from './otel.controller.js';
import { OtelService } from './otel.service.js';
import {
  OtelMetricPoint,
  OtelMetricPointSchema,
} from './schemas/otel-metric-point.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: OtelMetricPoint.name, schema: OtelMetricPointSchema },
    ]),
    ApiKeysModule,
    IngestionModule,
    LogsModule,
    ProjectsModule,
  ],
  controllers: [OtelController],
  providers: [OtelService],
  exports: [OtelService],
})
export class OtelModule {}
