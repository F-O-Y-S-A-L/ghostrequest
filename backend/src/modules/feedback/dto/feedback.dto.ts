import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { FeedbackCategory, FeedbackStatus } from '../schemas/feedback.schema.js';

export class CreateFeedbackDto {
  @ApiProperty({ enum: ['bug', 'feature', 'general'] })
  @IsIn(['bug', 'feature', 'general'])
  category!: FeedbackCategory;

  @ApiProperty({ minLength: 3, maxLength: 140 })
  @IsString()
  @MinLength(3)
  @MaxLength(140)
  title!: string;

  @ApiProperty({ minLength: 10, maxLength: 4000 })
  @IsString()
  @MinLength(10)
  @MaxLength(4000)
  description!: string;

  @ApiPropertyOptional({ description: 'Optional project owned by the submitting user.' })
  @IsOptional()
  @IsMongoId()
  projectId?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appVersion?: string;
}

export class ListFeedbackQueryDto {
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

  @ApiPropertyOptional({ enum: ['open', 'reviewing', 'closed'] })
  @IsOptional()
  @IsIn(['open', 'reviewing', 'closed'])
  status?: FeedbackStatus;

  @ApiPropertyOptional({ enum: ['bug', 'feature', 'general'] })
  @IsOptional()
  @IsIn(['bug', 'feature', 'general'])
  category?: FeedbackCategory;
}

export class UpdateFeedbackStatusDto {
  @ApiProperty({ enum: ['open', 'reviewing', 'closed'] })
  @IsIn(['open', 'reviewing', 'closed'])
  status!: FeedbackStatus;
}
