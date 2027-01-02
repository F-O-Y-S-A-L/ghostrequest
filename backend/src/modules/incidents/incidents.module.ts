import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  IssueInvestigation,
  IssueInvestigationSchema,
} from '../ai-investigation/schemas/investigation.schema.js';
import { AlertEvent, AlertEventSchema } from '../alerts/schemas/alert-event.schema.js';
import {
  ServiceDependency,
  ServiceDependencySchema,
} from '../architecture/schemas/service-dependency.schema.js';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import { Issue, IssueSchema } from '../issues/schemas/issue.schema.js';
import { LogEntry, LogEntrySchema } from '../logs/schemas/log-entry.schema.js';
import {
  Notification,
  NotificationSchema,
} from '../notifications/schemas/notification.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Release, ReleaseSchema } from '../releases/schemas/release.schema.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { IncidentsController } from './incidents.controller.js';
import { IncidentsService } from './incidents.service.js';
import { OperationsController } from './operations.controller.js';
import { Incident, IncidentSchema } from './schemas/incident.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Incident.name, schema: IncidentSchema },
      { name: AlertEvent.name, schema: AlertEventSchema },
      { name: Issue.name, schema: IssueSchema },
      { name: IssueInvestigation.name, schema: IssueInvestigationSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: LogEntry.name, schema: LogEntrySchema },
      { name: ServiceDependency.name, schema: ServiceDependencySchema },
      { name: Release.name, schema: ReleaseSchema },
      { name: Notification.name, schema: NotificationSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [IncidentsController, OperationsController],
  providers: [IncidentsService],
  exports: [IncidentsService],
})
export class IncidentsModule {}
