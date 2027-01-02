import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type OrganizationAuditLogDocument = HydratedDocument<OrganizationAuditLog>;

@Schema({
  timestamps: true,
  collection: 'organization_audit_logs',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.organizationId = String(ret.organizationId);
      ret.actorUserId = String(ret.actorUserId);
      if (ret.targetUserId) ret.targetUserId = String(ret.targetUserId);
      delete ret._id;
      return ret;
    },
  },
})
export class OrganizationAuditLog {
  @Prop({ type: Types.ObjectId, ref: 'Organization', required: true })
  organizationId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  actorUserId!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 100 })
  action!: string;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  targetUserId!: Types.ObjectId | null;

  @Prop({ type: String, trim: true, maxlength: 254, default: null })
  targetEmail!: string | null;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  metadata!: Record<string, unknown> | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const OrganizationAuditLogSchema = SchemaFactory.createForClass(OrganizationAuditLog);
OrganizationAuditLogSchema.index({ organizationId: 1, createdAt: -1 });
