import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceSchema,
} from '../errors/schemas/error-occurrence.schema.js';
import {
  Notification,
  NotificationSchema,
} from '../notifications/schemas/notification.schema.js';
import { Project, ProjectSchema } from '../projects/schemas/project.schema.js';
import { Span, SpanSchema } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { RetentionSchedulerService } from './retention-scheduler.service.js';
import { RetentionService } from './retention.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: Span.name, schema: SpanSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: ErrorOccurrence.name, schema: ErrorOccurrenceSchema },
      { name: Notification.name, schema: NotificationSchema },
    ]),
  ],
  providers: [RetentionService, RetentionSchedulerService],
  exports: [RetentionService],
})
export class RetentionModule {}
