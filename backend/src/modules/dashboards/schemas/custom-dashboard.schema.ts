import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type CustomDashboardDocument = HydratedDocument<CustomDashboard>;

export const WIDGET_TYPES = [
  'errors',
  'traces',
  'api_performance',
  'throughput',
  'service_health',
  'uptime',
  'incidents',
  'ai_cost',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export const DASHBOARD_TIME_RANGES = ['24h', '7d', '30d'] as const;
export type DashboardTimeRange = (typeof DASHBOARD_TIME_RANGES)[number];

export interface DashboardWidgetConfig {
  id: string;
  type: WidgetType;
  title: string;
  order: number;
  width: 'half' | 'full';
  serviceName?: string;
}

@Schema({
  timestamps: true,
  collection: 'custom_dashboards',
  toJSON: {
    virtuals: false,
    versionKey: false,
    transform: (_doc, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      ret.projectId = String(ret.projectId);
      ret.createdBy = String(ret.createdBy);
      delete ret._id;
      return ret;
    },
  },
})
export class CustomDashboard {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  projectId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 500, default: '' })
  description!: string;

  @Prop({ type: String, enum: DASHBOARD_TIME_RANGES, default: '24h' })
  timeRange!: DashboardTimeRange;

  @Prop({ type: Array, default: [] })
  widgets!: DashboardWidgetConfig[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const CustomDashboardSchema = SchemaFactory.createForClass(CustomDashboard);
CustomDashboardSchema.index({ projectId: 1, createdAt: -1 });
