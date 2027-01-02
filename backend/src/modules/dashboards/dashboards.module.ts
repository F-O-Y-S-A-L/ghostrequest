import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CostIntelligenceModule } from '../cost-intelligence/cost-intelligence.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SyntheticsModule } from '../synthetics/synthetics.module.js';
import { DashboardsController } from './dashboards.controller.js';
import { DashboardsService } from './dashboards.service.js';
import {
  CustomDashboard,
  CustomDashboardSchema,
} from './schemas/custom-dashboard.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: CustomDashboard.name, schema: CustomDashboardSchema },
    ]),
    ProjectsModule,
    SyntheticsModule,
    CostIntelligenceModule,
  ],
  controllers: [DashboardsController],
  providers: [DashboardsService],
  exports: [DashboardsService],
})
export class DashboardsModule {}
