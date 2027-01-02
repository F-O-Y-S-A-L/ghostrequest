import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class RecordAiUsageDto {
  @ApiProperty({ example: 'gemini' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  provider!: string;

  @ApiProperty({ example: 'gemini-2.5-flash' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  model!: string;

  @ApiPropertyOptional({ example: 'checkout-api' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;

  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  inputTokens!: number;

  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  outputTokens!: number;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Exact provider-billed cost in USD when known. Leave empty if unbilled/unknown.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  actualCostUsd?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  externalRequestId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  recordedAt?: string;
}

export class UpsertAiPricingConfigDto {
  @ApiProperty({ example: 'gemini' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  provider!: string;

  @ApiProperty({ example: 'gemini-2.5-flash' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  model!: string;

  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  inputUsdPerMillion!: number;

  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  outputUsdPerMillion!: number;

  @ApiPropertyOptional({ example: 'Internal rate card 2026' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  sourceLabel?: string;
}
