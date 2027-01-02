import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import {
  ApiKeyAuthGuard,
  type IngestRequest,
} from '../ingestion/guards/api-key-auth.guard.js';
import { IngestRateLimitGuard } from '../ingestion/guards/ingest-rate-limit.guard.js';
import { OtelService } from './otel.service.js';

function assertSupportedOtlpContentType(contentType?: string): void {
  if (!contentType) return;
  const lower = contentType.toLowerCase();
  if (lower.includes('application/x-protobuf') || lower.includes('application/grpc')) {
    throw new UnsupportedMediaTypeException(
      'Only OTLP/HTTP JSON (application/json) is supported directly by this server. Configure your OpenTelemetry SDK with OTEL_EXPORTER_OTLP_PROTOCOL=http/json, or route Protobuf/gRPC through the OpenTelemetry Collector.',
    );
  }
}

@ApiTags('OpenTelemetry (OTLP/HTTP JSON)')
@Controller('otel')
export class OtelController {
  constructor(private readonly otelService: OtelService) {}

  @Get('capabilities')
  @ApiOperation({
    summary: 'Inspect supported OTLP transport formats, semantic conventions, and SDK status',
  })
  getCapabilities() {
    return this.otelService.getCapabilities();
  }

  @Post('v1/traces')
  @UseGuards(ApiKeyAuthGuard, IngestRateLimitGuard)
  @ApiOperation({
    summary: 'Ingest OpenTelemetry traces via OTLP/HTTP JSON (protobuf/gRPC return 415)',
  })
  async ingestTraces(
    @Req() req: IngestRequest,
    @Body() payload: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Headers('traceparent') traceParent: string | undefined,
    @Res() res: Response,
  ) {
    assertSupportedOtlpContentType(contentType);
    if (!req.ingestContext) {
      throw new UnauthorizedException('API key context missing.');
    }
    const result = await this.otelService.ingestTraces(
      req.ingestContext,
      payload,
      traceParent,
    );
    return res.status(result.statusCode).json(result.body);
  }

  @Post('v1/metrics')
  @UseGuards(ApiKeyAuthGuard, IngestRateLimitGuard)
  @ApiOperation({
    summary: 'Ingest OpenTelemetry metrics via OTLP/HTTP JSON (gauge, sum, histogram)',
  })
  async ingestMetrics(
    @Req() req: IngestRequest,
    @Body() payload: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Res() res: Response,
  ) {
    assertSupportedOtlpContentType(contentType);
    if (!req.ingestContext) {
      throw new UnauthorizedException('API key context missing.');
    }
    const result = await this.otelService.ingestMetrics(req.ingestContext, payload);
    return res.status(result.statusCode).json(result.body);
  }

  @Post('v1/logs')
  @UseGuards(ApiKeyAuthGuard, IngestRateLimitGuard)
  @ApiOperation({
    summary: 'Ingest OpenTelemetry logs via OTLP/HTTP JSON',
  })
  async ingestLogs(
    @Req() req: IngestRequest,
    @Body() payload: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Res() res: Response,
  ) {
    assertSupportedOtlpContentType(contentType);
    if (!req.ingestContext) {
      throw new UnauthorizedException('API key context missing.');
    }
    const result = await this.otelService.ingestLogs(req.ingestContext, payload);
    return res.status(result.statusCode).json(result.body);
  }

  @Get('metrics')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Query ingested OpenTelemetry metrics for a project' })
  listMetrics(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId: string,
    @Query('name') name?: string,
    @Query('serviceName') serviceName?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 100;
    return this.otelService.listMetrics(user.sub, projectId, {
      name,
      serviceName,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : 100,
    });
  }
}
