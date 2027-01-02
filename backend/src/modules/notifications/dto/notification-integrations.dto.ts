import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  INTEGRATION_CHANNELS,
  INTEGRATION_PRIORITIES,
  type IntegrationChannel,
  type IntegrationPriority,
} from '../schemas/notification-integration.schema.js';

export class CreateIntegrationDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: INTEGRATION_CHANNELS })
  @IsIn(INTEGRATION_CHANNELS)
  channel!: IntegrationChannel;

  @ApiProperty({
    description: 'Webhook URL (slack/discord/webhook) or email address (email). Encrypted at rest and never returned.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  target!: string;

  @ApiPropertyOptional({ description: 'Optional HMAC signing secret for generic webhooks.' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  signingSecret?: string;

  @ApiPropertyOptional({ enum: INTEGRATION_PRIORITIES, default: 'low' })
  @IsOptional()
  @IsIn(INTEGRATION_PRIORITIES)
  minPriority?: IntegrationPriority = 'low';

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = true;
}

export class UpdateIntegrationDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ description: 'Optional new target URL/email; omit to keep existing encrypted target.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  target?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(256)
  signingSecret?: string | null;

  @ApiPropertyOptional({ enum: INTEGRATION_PRIORITIES })
  @IsOptional()
  @IsIn(INTEGRATION_PRIORITIES)
  minPriority?: IntegrationPriority;

  @ApiPropertyOptional({ nullable: true, maxLength: 64 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(64)
  environment?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class IntegrationProjectQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;
}
