import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  API_KEY_ENVIRONMENTS,
  type ApiKeyEnvironment,
} from '../schemas/api-key.schema.js';

export class CreateApiKeyDto {
  @ApiPropertyOptional({
    example: 'Production API Server',
    minLength: 2,
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    enum: API_KEY_ENVIRONMENTS,
    example: 'production',
    description:
      'Optional deployment environment bound to this key. When set, ingested telemetry is attributed to this environment.',
  })
  @IsOptional()
  @IsIn(API_KEY_ENVIRONMENTS)
  environment?: ApiKeyEnvironment;
}
