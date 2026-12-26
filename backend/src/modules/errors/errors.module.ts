import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import { TelemetryModule } from '../telemetry/telemetry.module.js';
import { ErrorsController } from './errors.controller.js';
import { ErrorsService } from './errors.service.js';
import { ErrorGroup, ErrorGroupSchema } from './schemas/error-group.schema.js';
import {
  ErrorOccurrence,
  ErrorOccurrenceSchema,
} from './schemas/error-occurrence.schema.js';

@Module({
  imports: [
    ProjectsModule,
    TelemetryModule,
    MongooseModule.forFeature([
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: ErrorOccurrence.name, schema: ErrorOccurrenceSchema },
    ]),
  ],
  controllers: [ErrorsController],
  providers: [ErrorsService],
  exports: [ErrorsService, MongooseModule],
})
export class ErrorsModule {}
