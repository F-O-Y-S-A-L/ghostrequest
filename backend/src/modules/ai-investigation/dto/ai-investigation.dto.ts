import {
  IsBoolean,
  IsISO8601,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class InvestigationProjectQueryDto {
  @IsMongoId()
  projectId!: string;
}

export class TriggerInvestigationDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(16_000)
  codeContext?: string;
}

export class VerifyFixDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsISO8601()
  since?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10_080)
  windowMinutes?: number;
}
