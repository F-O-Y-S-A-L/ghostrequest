import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import { Incident, IncidentSchema } from '../incidents/schemas/incident.schema.js';
import { Issue, IssueSchema } from '../issues/schemas/issue.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { ReleasesController } from './releases.controller.js';
import { ReleasesService } from './releases.service.js';
import { Release, ReleaseSchema } from './schemas/release.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Release.name, schema: ReleaseSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: Issue.name, schema: IssueSchema },
      { name: Incident.name, schema: IncidentSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [ReleasesController],
  providers: [ReleasesService],
  exports: [ReleasesService],
})
export class ReleasesModule {}
