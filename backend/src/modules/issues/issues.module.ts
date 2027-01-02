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
import { LogEntry, LogEntrySchema } from '../logs/schemas/log-entry.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Span, SpanSchema } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { IssueDetectionService } from './issue-detection.service.js';
import { IssueEvaluatorService } from './issue-evaluator.service.js';
import { IssuesController } from './issues.controller.js';
import { IssuesService } from './issues.service.js';
import {
  DetectionRule,
  DetectionRuleSchema,
} from './schemas/detection-rule.schema.js';
import { Issue, IssueSchema } from './schemas/issue.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Issue.name, schema: IssueSchema },
      { name: DetectionRule.name, schema: DetectionRuleSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: Span.name, schema: SpanSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: ErrorOccurrence.name, schema: ErrorOccurrenceSchema },
      { name: LogEntry.name, schema: LogEntrySchema },
    ]),
    ProjectsModule,
  ],
  controllers: [IssuesController],
  providers: [IssuesService, IssueDetectionService, IssueEvaluatorService],
  exports: [IssuesService, IssueDetectionService],
})
export class IssuesModule {}
