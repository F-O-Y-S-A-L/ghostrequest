import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { TelemetryEventType } from '../../telemetry/schemas/span.schema.js';
import type { TelemetryStatus } from '../../telemetry/schemas/trace.schema.js';

export const SUPPORTED_SCHEMA_VERSION = '1.0';

export const EVENT_TYPES: TelemetryEventType[] = [
  'http.request',
  'http.client',
  'db.query',
  'cache.op',
  'messaging',
  'middleware',
  'error',
  'custom',
];

export const RESPONSE_OUTCOMES = [
  'success',
  'client_error',
  'server_error',
  'cancelled',
  'unknown',
] as const;

export class IngestRequestDto {
  @ApiProperty({ example: 'POST' })
  @IsString()
  @MinLength(1)
  @MaxLength(16)
  method!: string;

  @ApiProperty({ example: '/v1/invoices/finalize' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  route!: string;

  @ApiProperty({ example: '/v1/invoices/finalize?notify=true' })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  url!: string;
}

export class IngestResponseDto {
  @ApiProperty({ example: 500, minimum: 100, maximum: 599 })
  @IsInt()
  @Min(100)
  @Max(599)
  statusCode!: number;

  @ApiProperty({ example: 1284, minimum: 0, maximum: 86400000 })
  @IsNumber()
  @Min(0)
  @Max(86_400_000)
  duration!: number;

  @ApiProperty({ enum: RESPONSE_OUTCOMES, example: 'server_error' })
  @IsIn(RESPONSE_OUTCOMES)
  outcome!: (typeof RESPONSE_OUTCOMES)[number];
}

export class IngestErrorDto {
  @ApiProperty({ example: 'QueryTimeoutError' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  name!: string;

  @ApiProperty({ example: 'Connection pool exhausted while writing invoice ledger.' })
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  message!: string;

  @ApiPropertyOptional({
    example: 'QueryTimeoutError: Connection pool exhausted\n    at Pool.acquire (repo.ts:142:19)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32768)
  stackTrace?: string;
}

export class SpanEventDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsDateString()
  timestamp!: string;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;
}

export class SpanLinkDto {
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  traceId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(128)
  spanId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  traceState?: string | null;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;
}

export class TelemetryEventDto {
  @ApiProperty({ example: '1.0', enum: [SUPPORTED_SCHEMA_VERSION] })
  @IsIn([SUPPORTED_SCHEMA_VERSION])
  schemaVersion!: '1.0';

  @ApiProperty({ example: 'evt_01JFM8K2X9P4A1B2C3' })
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  eventId!: string;

  @ApiProperty({ example: 'tr_01JFM8K2X9P4' })
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  traceId!: string;

  @ApiProperty({ example: 'sp_01JFM8K2X9P4' })
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  spanId!: string;

  @ApiPropertyOptional({ example: 'sp_01JFM8K2ROOT', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  parentSpanId?: string | null;

  @ApiPropertyOptional({
    description:
      'Optional informational projectId. Never trusted for authorization; the authenticated API key always determines the target project.',
    example: '507f1f77bcf86cd799439011',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  projectId?: string;

  @ApiProperty({ example: '2026-12-22T12:52:00.000Z' })
  @IsDateString()
  timestamp!: string;

  @ApiProperty({ enum: EVENT_TYPES, example: 'http.request' })
  @IsIn(EVENT_TYPES)
  eventType!: TelemetryEventType;

  @ApiProperty({ example: 'billing-api' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  serviceName!: string;

  @ApiPropertyOptional({ example: 'payments', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serviceNamespace?: string | null;

  @ApiPropertyOptional({ example: '1.4.2', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  serviceVersion?: string | null;

  @ApiPropertyOptional({ example: 'orders-api-7f9c8d-xk2pq', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  serviceInstanceId?: string | null;

  @ApiPropertyOptional({
    description: 'OpenTelemetry SpanKind (1=INTERNAL, 2=SERVER, 3=CLIENT, 4=PRODUCER, 5=CONSUMER).',
    example: 2,
    minimum: 0,
    maximum: 5,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  spanKind?: number | null;

  @ApiProperty({ example: 'production' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  environment!: string;

  @ApiProperty({ example: 'POST /v1/invoices/finalize' })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  operationName!: string;

  @ApiPropertyOptional({ type: IngestRequestDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => IngestRequestDto)
  request?: IngestRequestDto;

  @ApiPropertyOptional({ type: IngestResponseDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => IngestResponseDto)
  response?: IngestResponseDto;

  @ApiProperty({ example: 1284, minimum: 0, maximum: 86400000 })
  @IsNumber()
  @Min(0)
  @Max(86_400_000)
  duration!: number;

  @ApiProperty({ enum: ['ok', 'error'], example: 'error' })
  @IsIn(['ok', 'error'])
  status!: TelemetryStatus;

  @ApiPropertyOptional({ type: IngestErrorDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => IngestErrorDto)
  error?: IngestErrorDto;

  @ApiPropertyOptional({ example: 'Rate limit exceeded on upstream call', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  statusMessage?: string | null;

  @ApiPropertyOptional({ type: [SpanEventDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => SpanEventDto)
  spanEvents?: SpanEventDto[];

  @ApiPropertyOptional({ type: [SpanLinkDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => SpanLinkDto)
  spanLinks?: SpanLinkDto[];

  @ApiPropertyOptional({
    example: { region: 'ap-southeast-1', rowsAffected: 1 },
    description: 'Optional structured metadata. Sensitive keys and operator keys are redacted or stripped.',
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
