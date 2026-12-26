import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import type {
  AlertSeverity,
  NotificationChannel,
  NotificationStatus,
} from '../schemas/notification.schema.js';

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({ description: 'Filter by project ID' })
  @IsOptional()
  @IsMongoId()
  projectId?: string;

  @ApiPropertyOptional({ enum: ['in_app', 'email'] })
  @IsOptional()
  @IsIn(['in_app', 'email'])
  channel?: NotificationChannel;

  @ApiPropertyOptional({ enum: ['pending', 'sent', 'failed', 'skipped'] })
  @IsOptional()
  @IsIn(['pending', 'sent', 'failed', 'skipped'])
  status?: NotificationStatus;

  @ApiPropertyOptional({ description: 'Return unread in-app notifications only' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Override email address for alert notifications (null resets to account email)',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== undefined && value !== '')
  @IsEmail()
  emailAddress?: string | null;

  @ApiPropertyOptional({ enum: ['info', 'warning', 'critical'], default: 'info' })
  @IsOptional()
  @IsIn(['info', 'warning', 'critical'])
  minSeverity?: AlertSeverity;
}
