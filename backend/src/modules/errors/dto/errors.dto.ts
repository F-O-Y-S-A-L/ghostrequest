import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ERROR_STATUSES = ['open', 'resolved', 'ignored'] as const;
export const ERROR_CATEGORIES = ['expected_http', 'unexpected_app', 'unknown'] as const;

export class ListErrorsQueryDto {
  @ApiProperty({ description: 'Project ID owned by the authenticated user.' })
  @IsMongoId()
  projectId!: string;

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

  @ApiPropertyOptional({ enum: ERROR_STATUSES })
  @IsOptional()
  @IsIn(ERROR_STATUSES)
  status?: (typeof ERROR_STATUSES)[number];

  @ApiPropertyOptional({ enum: ERROR_CATEGORIES })
  @IsOptional()
  @IsIn(ERROR_CATEGORIES)
  category?: (typeof ERROR_CATEGORIES)[number];

  @ApiPropertyOptional({ example: 'billing-api' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional({ example: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'Search by error name, message, or operation.' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  search?: string;

  @ApiPropertyOptional({
    enum: ['lastSeenAt', 'firstSeenAt', 'occurrenceCount', 'affectedTraceCount'],
    default: 'lastSeenAt',
  })
  @IsOptional()
  @IsIn(['lastSeenAt', 'firstSeenAt', 'occurrenceCount', 'affectedTraceCount'])
  sortBy: 'lastSeenAt' | 'firstSeenAt' | 'occurrenceCount' | 'affectedTraceCount' =
    'lastSeenAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}

export class ErrorProjectQueryDto {
  @ApiProperty({ description: 'Project ID owned by the authenticated user.' })
  @IsMongoId()
  projectId!: string;
}

export class ErrorTracesQueryDto extends ErrorProjectQueryDto {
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
}

export class UpdateErrorStatusDto {
  @ApiProperty({ description: 'Project ID owned by the authenticated user.' })
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ enum: ERROR_STATUSES })
  @IsIn(ERROR_STATUSES)
  status!: (typeof ERROR_STATUSES)[number];
}
