import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import { CostIntelligenceController } from './cost-intelligence.controller.js';
import { CostIntelligenceService } from './cost-intelligence.service.js';
import {
  AiPricingConfig,
  AiPricingConfigSchema,
} from './schemas/ai-pricing-config.schema.js';
import {
  AiUsageRecord,
  AiUsageRecordSchema,
} from './schemas/ai-usage-record.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiUsageRecord.name, schema: AiUsageRecordSchema },
      { name: AiPricingConfig.name, schema: AiPricingConfigSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [CostIntelligenceController],
  providers: [CostIntelligenceService],
  exports: [CostIntelligenceService],
})
export class CostIntelligenceModule {}
