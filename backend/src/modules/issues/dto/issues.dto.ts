import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  DETECTION_RULE_TYPES,
  type DetectionRuleType,
} from '../schemas/detection-rule.schema.js';
import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  ISSUE_TYPES,
  type IssueCategory,
  type IssueSeverity,
  type IssueStatus,
  type IssueType,
} from '../schemas/issue.schema.js';

export class ListIssuesQueryDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsIn(ISSUE_STATUSES)
  status?: IssueStatus;

  @IsOptional()
  @IsIn(ISSUE_SEVERITIES)
  severity?: IssueSeverity;

  @IsOptional()
  @IsIn(ISSUE_CATEGORIES)
  category?: IssueCategory;

  @IsOptional()
  @IsIn(ISSUE_TYPES)
  issueType?: IssueType;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsIn(['priorityScore', 'lastSeenAt', 'firstSeenAt', 'occurrenceCount'])
  sortBy: 'priorityScore' | 'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount' =
    'priorityScore';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  limit = 20;
}

export class UpdateIssueStatusDto {
  @IsMongoId()
  projectId!: string;

  @IsIn(ISSUE_STATUSES)
  status!: IssueStatus;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  reason?: string;
}

export class RunDetectionDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;
}

export class DetectionThresholdsDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(100)
  errorRatePercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1.1)
  @Max(50)
  errorRateMultiplier?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(10)
  @Max(120000)
  latencyThresholdMs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1.1)
  @Max(50)
  latencyMultiplier?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(10)
  @Max(10000)
  volumeChangePercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1.2)
  @Max(100)
  spikeMultiplier?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  minSampleCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  minErrorCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  externalApiFailureCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  slowRequestCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(0.99)
  warningThresholdRatio?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(0.99)
  dbPoolUtilizationRatio?: number;
}

export class CreateDetectionRuleDto {
  @IsMongoId()
  projectId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(140)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @IsIn(DETECTION_RULE_TYPES)
  ruleType!: DetectionRuleType;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(120)
  serviceName?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationWindowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(10080)
  baselineWindowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationIntervalMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1440)
  cooldownMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DetectionThresholdsDto)
  thresholds?: DetectionThresholdsDto;
}

export class UpdateDetectionRuleDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  description?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @IsString()
  @MaxLength(120)
  serviceName?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationWindowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(10080)
  baselineWindowMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  evaluationIntervalMinutes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1440)
  cooldownMinutes?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DetectionThresholdsDto)
  thresholds?: DetectionThresholdsDto;
}

export class ProjectIdQueryDto {
  @IsMongoId()
  projectId!: string;
}
