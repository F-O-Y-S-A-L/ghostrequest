import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { AppConfig } from '../../config/app.config.js';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceSchema,
} from '../errors/schemas/error-occurrence.schema.js';
import { Issue, IssueSchema } from '../issues/schemas/issue.schema.js';
import { LogEntry, LogEntrySchema } from '../logs/schemas/log-entry.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Span, SpanSchema } from '../telemetry/schemas/span.schema.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { AiInvestigationController } from './ai-investigation.controller.js';
import { AiInvestigationService } from './ai-investigation.service.js';
import { AI_PROVIDER_TOKEN } from './providers/ai-provider.interface.js';
import { GeminiAiProvider } from './providers/gemini-ai.provider.js';
import {
  IssueInvestigation,
  IssueInvestigationSchema,
} from './schemas/investigation.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: IssueInvestigation.name, schema: IssueInvestigationSchema },
      { name: Issue.name, schema: IssueSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: ErrorOccurrence.name, schema: ErrorOccurrenceSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: Span.name, schema: SpanSchema },
      { name: LogEntry.name, schema: LogEntrySchema },
    ]),
    ProjectsModule,
  ],
  controllers: [AiInvestigationController],
  providers: [
    AiInvestigationService,
    {
      provide: AI_PROVIDER_TOKEN,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const appConfig = configService.getOrThrow<AppConfig>('app');
        if (appConfig.aiProvider === 'gemini') {
          return new GeminiAiProvider(configService);
        }
        // Fail cleanly for unsupported providers instead of faking responses.
        throw new Error(`Unsupported AI_PROVIDER configured: "${appConfig.aiProvider}".`);
      },
    },
  ],
  exports: [AiInvestigationService],
})
export class AiInvestigationModule {}
