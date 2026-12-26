import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Span, SpanSchema } from './schemas/span.schema.js';
import { Trace, TraceSchema } from './schemas/trace.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Trace.name, schema: TraceSchema },
      { name: Span.name, schema: SpanSchema },
    ]),
  ],
  exports: [MongooseModule],
})
export class TelemetryModule {}
