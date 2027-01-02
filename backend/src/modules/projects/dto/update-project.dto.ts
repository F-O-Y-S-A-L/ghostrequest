import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class UpdateProjectDto {
  @ApiPropertyOptional({ example: 'Billing Core API', minLength: 2, maxLength: 100 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated service description.', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    example: 750,
    nullable: true,
    description: 'Project-level slow trace threshold in ms. Pass null to revert to global default.',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(86_400_000)
  slowTraceThresholdMs?: number | null;

  @ApiPropertyOptional({
    example: 30,
    nullable: true,
    description: 'Project-level trace & span retention override in days (1–365). Pass null to revert to global default.',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(365)
  traceRetentionDays?: number | null;

  @ApiPropertyOptional({
    example: ['production', 'staging', 'development'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  environments?: string[];

  @ApiPropertyOptional({
    nullable: true,
    description: 'Attach or detach this project from an organization.',
  })
  @IsOptional()
  @IsMongoId()
  organizationId?: string | null;
}
