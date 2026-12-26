import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ErrorOccurrenceDocument = HydratedDocument<ErrorOccurrence>;

@Schema({
  timestamps: false,
  collection: 'error_occurrences',
})
export class ErrorOccurrence {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'ErrorGroup', required: true })
  errorGroupId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 128 })
  eventId!: string;

  @Prop({ required: true, trim: true, maxlength: 128 })
  traceId!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  serviceName!: string;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: Date, required: true })
  occurredAt!: Date;
}

export const ErrorOccurrenceSchema = SchemaFactory.createForClass(ErrorOccurrence);
// Duplicate event ingestion never double-counts an error occurrence
ErrorOccurrenceSchema.index({ projectId: 1, eventId: 1 }, { unique: true });
// Fast lookup for distinct affectedTraceCount & affected trace pagination
ErrorOccurrenceSchema.index({ errorGroupId: 1, traceId: 1, occurredAt: -1 });
ErrorOccurrenceSchema.index({ errorGroupId: 1, occurredAt: -1 });
ErrorOccurrenceSchema.index({ projectId: 1, occurredAt: -1 });
