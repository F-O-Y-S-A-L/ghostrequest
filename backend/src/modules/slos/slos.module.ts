import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import { SloTarget, SloTargetSchema } from './schemas/slo-target.schema.js';
import { SlosController } from './slos.controller.js';
import { SlosService } from './slos.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: SloTarget.name, schema: SloTargetSchema }]),
    ProjectsModule,
  ],
  controllers: [SlosController],
  providers: [SlosService],
  exports: [SlosService],
})
export class SlosModule {}
