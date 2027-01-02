import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AlertEvent, AlertEventSchema } from '../alerts/schemas/alert-event.schema.js';
import { ErrorGroup, ErrorGroupSchema } from '../errors/schemas/error-group.schema.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { TelemetryModule } from '../telemetry/telemetry.module.js';
import { TracesController } from './traces.controller.js';
import { TracesService } from './traces.service.js';

@Module({
  imports: [
    ProjectsModule,
    TelemetryModule,
    MongooseModule.forFeature([
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
      { name: AlertEvent.name, schema: AlertEventSchema },
    ]),
  ],
  controllers: [TracesController],
  providers: [TracesService],
  exports: [TracesService],
})
export class TracesModule {}
