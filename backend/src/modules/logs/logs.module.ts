import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { IngestionModule } from '../ingestion/ingestion.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { LogsController, LogsIngestController } from './logs.controller.js';
import { LogsService } from './logs.service.js';
import { LogEntry, LogEntrySchema } from './schemas/log-entry.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: LogEntry.name, schema: LogEntrySchema }]),
    ProjectsModule,
    ApiKeysModule,
    IngestionModule,
  ],
  controllers: [LogsController, LogsIngestController],
  providers: [LogsService],
  exports: [LogsService, MongooseModule],
})
export class LogsModule {}
