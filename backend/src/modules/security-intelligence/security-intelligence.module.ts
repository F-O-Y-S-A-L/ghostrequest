import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import {
  SecurityFinding,
  SecurityFindingSchema,
} from './schemas/security-finding.schema.js';
import { SecurityIntelligenceController } from './security-intelligence.controller.js';
import { SecurityIntelligenceService } from './security-intelligence.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SecurityFinding.name, schema: SecurityFindingSchema },
    ]),
    ProjectsModule,
  ],
  controllers: [SecurityIntelligenceController],
  providers: [SecurityIntelligenceService],
  exports: [SecurityIntelligenceService],
})
export class SecurityIntelligenceModule {}
