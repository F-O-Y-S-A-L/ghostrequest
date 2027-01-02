import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import type { AlertSeverity } from '../../notifications/schemas/notification.schema.js';
import type { AlertEventStatus } from '../schemas/alert-event.schema.js';
import type { AlertConditionType, AlertPriorityLevel } from '../schemas/alert-rule.schema.js';

const CONDITION_TYPES: AlertConditionType[] = [
  'error_rate',
  'error_count',
  'p95_latency',
  'request_volume',
  'issue_severity',
  'dependency_failure',
  'service_failure',
  'new_error_group',
  'resolved_error_reappeared',
];

const SEVERITIES: AlertSeverity[] = ['info', 'warning', 'critical'];
const PRIORITIES: AlertPriorityLevel[] = ['low', 'medium', 'high', 'critical'];
const ALERT_STATUSES: AlertEventStatus[] = ['active', 'acknowledged', 'resolved', 'silenced'];

export class CreateAlertRuleDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 140 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  name!: string;

  @ApiPropertyOptional({ maxLength: 400 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(400)
  description?: string | null;

  @ApiProperty({ enum: CONDITION_TYPES })
  @IsIn(CONDITION_TYPES)
  conditionType!: AlertConditionType;

  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  threshold!: number;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  minOccurrences?: number = 1;

  @ApiPropertyOptional({ default: 15, minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationWindowMinutes?: number = 15;

  @ApiPropertyOptional({ default: 30, minimum: 0, maximum: 10080 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10080)
  cooldownMinutes?: number = 30;

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(120)
  serviceName?: string | null;

  @ApiPropertyOptional({ enum: SEVERITIES, default: 'warning' })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: AlertSeverity = 'warning';

  @ApiPropertyOptional({ enum: PRIORITIES })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: AlertPriorityLevel;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  escalationEnabled?: boolean = false;

  @ApiPropertyOptional({ default: 15, minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  escalationAfterMinutes?: number = 15;

  @ApiPropertyOptional({ nullable: true, maxLength: 240 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(240)
  escalationPolicy?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = true;
}

export class UpdateAlertRuleDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ maxLength: 140 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  name?: string;

  @ApiPropertyOptional({ maxLength: 400 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(400)
  description?: string | null;

  @ApiPropertyOptional({ enum: CONDITION_TYPES })
  @IsOptional()
  @IsIn(CONDITION_TYPES)
  conditionType?: AlertConditionType;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  threshold?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  minOccurrences?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationWindowMinutes?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 10080 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10080)
  cooldownMinutes?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(120)
  serviceName?: string | null;

  @ApiPropertyOptional({ enum: SEVERITIES })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: AlertSeverity;

  @ApiPropertyOptional({ enum: PRIORITIES })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: AlertPriorityLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  escalationEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  escalationAfterMinutes?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 240 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsString()
  @MaxLength(240)
  escalationPolicy?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class PreviewAlertRuleDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ enum: CONDITION_TYPES })
  @IsIn(CONDITION_TYPES)
  conditionType!: AlertConditionType;

  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  threshold!: number;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minOccurrences?: number = 1;

  @ApiPropertyOptional({ default: 15, minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationWindowMinutes?: number = 15;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string | null;
}

export class AlertProjectQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;
}

export class ListAlertEventsQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  ruleId?: string;

  @ApiPropertyOptional({ enum: ALERT_STATUSES })
  @IsOptional()
  @IsIn(ALERT_STATUSES)
  status?: AlertEventStatus;

  @ApiPropertyOptional({ enum: PRIORITIES })
  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: AlertPriorityLevel;

  @ApiPropertyOptional({ enum: SEVERITIES })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: AlertSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  to?: string;

  @ApiPropertyOptional({ enum: ['newest', 'oldest', 'priority'] })
  @IsOptional()
  @IsIn(['newest', 'oldest', 'priority'])
  sort?: 'newest' | 'oldest' | 'priority';

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}

export class EvaluateAlertsDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;
}

export class AlertActionDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ maxLength: 400 })
  @IsOptional()
  @IsString()
  @MaxLength(400)
  note?: string;
}

export class SilenceAlertDto extends AlertActionDto {
  @ApiPropertyOptional({ default: 60, minimum: 5, maximum: 10080 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10080)
  durationMinutes?: number = 60;
}
