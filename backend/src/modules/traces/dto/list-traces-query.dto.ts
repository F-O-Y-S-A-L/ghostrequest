import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class TraceProjectQueryDto {
  @ApiProperty({ description: 'Project ID owned by the authenticated user.' })
  @IsMongoId()
  projectId!: string;
}

export class TraceStatsQueryDto extends TraceProjectQueryDto {
  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional({ example: 'billing-api' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional({ description: 'Start of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'End of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ListTracesQueryDto extends TraceProjectQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ description: 'Start of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'End of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['ok', 'error'] })
  @IsOptional()
  @IsIn(['ok', 'error'])
  status?: 'ok' | 'error';

  @ApiPropertyOptional({ example: 'POST' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  httpMethod?: string;

  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional({ example: 'billing-api' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional({ description: 'Minimum trace duration in milliseconds.' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minDuration?: number;

  @ApiPropertyOptional({ description: 'Maximum trace duration in milliseconds.' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxDuration?: number;

  @ApiPropertyOptional({ description: 'Search by traceId or operationName.' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  search?: string;

  @ApiPropertyOptional({
    enum: ['startedAt', 'duration', 'eventCount', 'errorCount'],
    default: 'startedAt',
  })
  @IsOptional()
  @IsIn(['startedAt', 'duration', 'eventCount', 'errorCount'])
  sortBy: 'startedAt' | 'duration' | 'eventCount' | 'errorCount' = 'startedAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}

export class TraceActivityQueryDto extends TraceProjectQueryDto {
  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional({ description: 'Start of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'End of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 30;
}

export class TraceSearchQueryDto extends TraceProjectQueryDto {
  @ApiProperty({ description: 'Search query across traces, errors, spans, services, and alerts.' })
  @IsString()
  @MaxLength(128)
  q!: string;

  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional({ description: 'Start of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'End of UTC date range (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ default: 8, minimum: 1, maximum: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  limit = 8;
}

export class TraceStreamQueryDto extends TraceProjectQueryDto {
  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;
}

