import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type LogEntryDocument = HydratedDocument<LogEntry>;
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

@Schema({
  timestamps: true,
  collection: 'logs',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      if (ret.errorGroupId) {
        ret.errorGroupId = String(ret.errorGroupId);
      }
      delete ret._id;
      return ret;
    },
  },
})
export class LogEntry {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  eventId!: string | null;

  @Prop({
    type: String,
    enum: LOG_LEVELS,
    required: true,
  })
  level!: LogLevel;

  @Prop({ required: true, trim: true, maxlength: 4096 })
  message!: string;

  @Prop({ required: true, trim: true, maxlength: 120 })
  serviceName!: string;

  @Prop({ required: true, trim: true, maxlength: 64 })
  environment!: string;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  traceId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  spanId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  requestId!: string | null;

  @Prop({ type: Types.ObjectId, ref: 'ErrorGroup', default: null })
  errorGroupId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  metadata!: Record<string, unknown> | null;

  @Prop({ type: Date, required: true })
  timestamp!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const LogEntrySchema = SchemaFactory.createForClass(LogEntry);

// Deduplicate log ingestion when eventId is supplied.
LogEntrySchema.index(
  { projectId: 1, eventId: 1 },
  {
    unique: true,
    partialFilterExpression: { eventId: { $type: 'string' } },
  },
);
// Primary log explorer queries.
LogEntrySchema.index({ projectId: 1, timestamp: -1 });
LogEntrySchema.index({ projectId: 1, environment: 1, level: 1, timestamp: -1 });
LogEntrySchema.index({ projectId: 1, serviceName: 1, timestamp: -1 });
// Correlation lookups from Trace Details and Request IDs.
LogEntrySchema.index({ projectId: 1, traceId: 1, timestamp: 1 });
LogEntrySchema.index({ projectId: 1, requestId: 1, timestamp: 1 });
