import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import { Issue, IssueSchema } from '../issues/schemas/issue.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Span, SpanSchema } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { ArchitectureController } from './architecture.controller.js';
import { ArchitectureDiscoveryService } from './architecture-discovery.service.js';
import { ArchitectureService } from './architecture.service.js';
import {
  ServiceDependency,
  ServiceDependencySchema,
} from './schemas/service-dependency.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ServiceDependency.name, schema: ServiceDependencySchema },
      { name: Trace.name, schema: TraceSchema },
      { name: Span.name, schema: SpanSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: Issue.name, schema: IssueSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [ArchitectureController],
  providers: [ArchitectureDiscoveryService, ArchitectureService],
  exports: [ArchitectureDiscoveryService, ArchitectureService],
})
export class ArchitectureModule {}
