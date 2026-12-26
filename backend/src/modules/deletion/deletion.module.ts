import { Global, Module } from '@nestjs/common';
import { DataDeletionService } from './data-deletion.service.js';

@Global()
@Module({
  providers: [DataDeletionService],
  exports: [DataDeletionService],
})
export class DeletionModule {}
