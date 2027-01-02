import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  type IncidentSeverity,
  type IncidentStatus,
} from '../schemas/incident.schema.js';

export class CreateIncidentDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  summary?: string;

  @ApiPropertyOptional({ enum: INCIDENT_SEVERITIES, default: 'high' })
  @IsOptional()
  @IsIn(INCIDENT_SEVERITIES)
  severity?: IncidentSeverity = 'high';

  @ApiPropertyOptional({ default: 'production' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string = 'production';

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  affectedServices?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsMongoId({ each: true })
  alertEventIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsMongoId({ each: true })
  issueIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  traceIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsMongoId({ each: true })
  releaseIds?: string[];

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deploymentVersion?: string;

  @ApiPropertyOptional({ maxLength: 180 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(180)
  assigneeEmail?: string | null;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(120)
  assigneeName?: string | null;
}

export class UpdateIncidentDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ enum: INCIDENT_STATUSES })
  @IsOptional()
  @IsIn(INCIDENT_STATUSES)
  status?: IncidentStatus;

  @ApiPropertyOptional({ enum: INCIDENT_SEVERITIES })
  @IsOptional()
  @IsIn(INCIDENT_SEVERITIES)
  severity?: IncidentSeverity;

  @ApiPropertyOptional({ nullable: true, maxLength: 180 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(180)
  assigneeEmail?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(120)
  assigneeName?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120 })
  @IsOptional()
  @ValidateIf((_obj, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @MaxLength(120)
  deploymentVersion?: string | null;

  @ApiPropertyOptional({ maxLength: 600 })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  note?: string;
}

export class AddIncidentNoteDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content!: string;
}

export class LinkIncidentArtifactDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiProperty({ enum: ['alert', 'issue', 'trace', 'release'] })
  @IsIn(['alert', 'issue', 'trace', 'release'])
  kind!: 'alert' | 'issue' | 'trace' | 'release';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  refId!: string;
}

export class ListIncidentsQueryDto {
  @ApiProperty()
  @IsMongoId()
  projectId!: string;

  @ApiPropertyOptional({ enum: INCIDENT_STATUSES })
  @IsOptional()
  @IsIn(INCIDENT_STATUSES)
  status?: IncidentStatus;

  @ApiPropertyOptional({ enum: INCIDENT_SEVERITIES })
  @IsOptional()
  @IsIn(INCIDENT_SEVERITIES)
  severity?: IncidentSeverity;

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

  @ApiPropertyOptional({ default: 25, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 25;
}
