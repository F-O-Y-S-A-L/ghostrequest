import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  DASHBOARD_TIME_RANGES,
  WIDGET_TYPES,
  type DashboardTimeRange,
  type WidgetType,
} from '../schemas/custom-dashboard.schema.js';

export class DashboardWidgetDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  id!: string;

  @ApiProperty({ enum: WIDGET_TYPES })
  @IsIn(WIDGET_TYPES)
  type!: WidgetType;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  order!: number;

  @ApiProperty({ enum: ['half', 'full'] })
  @IsIn(['half', 'full'])
  width!: 'half' | 'full';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceName?: string;
}

export class CreateDashboardDto {
  @ApiProperty({ example: 'Checkout Reliability' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: DASHBOARD_TIME_RANGES, default: '24h' })
  @IsOptional()
  @IsIn(DASHBOARD_TIME_RANGES)
  timeRange?: DashboardTimeRange;

  @ApiPropertyOptional({ type: [DashboardWidgetDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => DashboardWidgetDto)
  widgets?: DashboardWidgetDto[];
}

export class UpdateDashboardDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: DASHBOARD_TIME_RANGES })
  @IsOptional()
  @IsIn(DASHBOARD_TIME_RANGES)
  timeRange?: DashboardTimeRange;

  @ApiPropertyOptional({ type: [DashboardWidgetDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => DashboardWidgetDto)
  widgets?: DashboardWidgetDto[];
}
