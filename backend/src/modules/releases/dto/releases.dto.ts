import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RegisterReleaseDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 120, example: 'v2.4.1' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  version!: string;

  @ApiProperty({ maxLength: 64, example: 'production' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  environment!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  services?: string[];

  @ApiPropertyOptional({ description: 'ISO deployment timestamp (defaults to now)' })
  @IsOptional()
  @IsISO8601()
  deployedAt?: string;

  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  commitSha?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  author?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ enum: ['api', 'manual'], default: 'api' })
  @IsOptional()
  @IsIn(['api', 'manual'])
  source?: 'api' | 'manual';

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class ListReleasesQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class ReleaseHealthQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ default: 60, minimum: 5, maximum: 10080 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10080)
  windowMinutes?: number = 60;
}

export class CompareReleasesQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty()
  @IsMongoId()
  baseId!: string;

  @ApiProperty()
  @IsMongoId()
  targetId!: string;

  @ApiPropertyOptional({ default: 60, minimum: 5, maximum: 10080 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10080)
  windowMinutes?: number = 60;
}
