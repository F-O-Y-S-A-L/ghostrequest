import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import {
  SyntheticCheckResult,
  SyntheticCheckResultSchema,
} from './schemas/synthetic-check-result.schema.js';
import {
  SyntheticCheck,
  SyntheticCheckSchema,
} from './schemas/synthetic-check.schema.js';
import { SyntheticsCronController } from './synthetics-cron.controller.js';
import { SyntheticsController } from './synthetics.controller.js';
import { SyntheticsService } from './synthetics.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SyntheticCheck.name, schema: SyntheticCheckSchema },
      { name: SyntheticCheckResult.name, schema: SyntheticCheckResultSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [SyntheticsController, SyntheticsCronController],
  providers: [SyntheticsService],
  exports: [SyntheticsService],
})
export class SyntheticsModule {}
