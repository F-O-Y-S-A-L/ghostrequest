import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  SLO_SOURCES,
  SLO_TYPES,
  SLO_WINDOWS,
  type SloSource,
  type SloType,
  type SloWindow,
} from '../schemas/slo-target.schema.js';

export class CreateSloTargetDto {
  @ApiProperty({ example: 'Checkout API Availability' })
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ enum: SLO_TYPES })
  @IsIn(SLO_TYPES)
  type!: SloType;

  @ApiPropertyOptional({ enum: SLO_SOURCES, default: 'traces' })
  @IsOptional()
  @IsIn(SLO_SOURCES)
  source?: SloSource;

  @ApiPropertyOptional({ enum: SLO_WINDOWS, default: '30d' })
  @IsOptional()
  @IsIn(SLO_WINDOWS)
  window?: SloWindow;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  syntheticCheckId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  targetPercent?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 300000 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(300_000)
  targetLatencyMs?: number;

  @ApiPropertyOptional({ enum: [50, 95, 99], default: 95 })
  @IsOptional()
  @IsIn([50, 95, 99])
  percentile?: 50 | 95 | 99;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateSloTargetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(140)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: SLO_WINDOWS })
  @IsOptional()
  @IsIn(SLO_WINDOWS)
  window?: SloWindow;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  targetPercent?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 300000 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(300_000)
  targetLatencyMs?: number;

  @ApiPropertyOptional({ enum: [50, 95, 99] })
  @IsOptional()
  @IsIn([50, 95, 99])
  percentile?: 50 | 95 | 99;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
