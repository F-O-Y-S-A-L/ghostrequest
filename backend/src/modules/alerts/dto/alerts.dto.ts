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
import type { AlertConditionType } from '../schemas/alert-rule.schema.js';

const CONDITION_TYPES: AlertConditionType[] = [
  'error_rate',
  'error_count',
  'p95_latency',
  'new_error_group',
  'resolved_error_reappeared',
];

const SEVERITIES: AlertSeverity[] = ['info', 'warning', 'critical'];

export class CreateAlertRuleDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 140 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  name!: string;

  @ApiProperty({ enum: CONDITION_TYPES })
  @IsIn(CONDITION_TYPES)
  conditionType!: AlertConditionType;

  @ApiProperty({
    description:
      'Threshold value (percent 0-100 for error_rate, ms for p95_latency, count for error_count/new_error_group/resolved_error_reappeared)',
    minimum: 0,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  threshold!: number;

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

  @ApiPropertyOptional({ enum: SEVERITIES, default: 'warning' })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: AlertSeverity = 'warning';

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

  @ApiPropertyOptional({ enum: SEVERITIES })
  @IsOptional()
  @IsIn(SEVERITIES)
  severity?: AlertSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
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
