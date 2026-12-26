import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ErrorGroup,
  ErrorGroupSchema,
} from '../errors/schemas/error-group.schema.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { Trace, TraceSchema } from '../telemetry/schemas/trace.schema.js';
import { AlertsEvaluatorService } from './alerts-evaluator.service.js';
import { AlertsController } from './alerts.controller.js';
import { AlertsService } from './alerts.service.js';
import { AlertEvent, AlertEventSchema } from './schemas/alert-event.schema.js';
import { AlertRule, AlertRuleSchema } from './schemas/alert-rule.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AlertRule.name, schema: AlertRuleSchema },
      { name: AlertEvent.name, schema: AlertEventSchema },
      { name: Trace.name, schema: TraceSchema },
      { name: ErrorGroup.name, schema: ErrorGroupSchema },
    ]),
    ProjectsModule,
    NotificationsModule,
  ],
  controllers: [AlertsController],
  providers: [AlertsService, AlertsEvaluatorService],
  exports: [AlertsService],
})
export class AlertsModule {}
