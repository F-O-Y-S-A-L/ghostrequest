import { Body, Controller, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiKeyAuthGuard,
  type IngestRequest,
} from './guards/api-key-auth.guard.js';
import { IngestRateLimitGuard } from './guards/ingest-rate-limit.guard.js';
import { IngestionService } from './ingestion.service.js';

@ApiTags('Telemetry Ingestion')
@ApiSecurity('api-key')
@Controller('ingest')
export class IngestionController {
  constructor(private readonly ingestionService: IngestionService) {}

  @Post('events')
  @UseGuards(ApiKeyAuthGuard, IngestRateLimitGuard)
  @ApiHeader({
    name: 'x-api-key',
    required: true,
    description: 'Project API key generated in Ghost Request (format: gr_<8hex>_<secret>).',
  })
  @ApiOperation({
    summary: 'Ingest single or batch telemetry events (schemaVersion 1.0)',
    description:
      'Accepts either a single telemetry event object or a batch envelope `{ "events": [...] }`. ' +
      'The authenticated API key always determines project ownership; payload projectId is never trusted for authorization. ' +
      'Duplicate events matching (projectId, eventId) are handled idempotently.',
  })
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: 'object',
          example: {
            schemaVersion: '1.0',
            eventId: 'evt_01JFM8K2X9P4A1B2C3',
            traceId: 'tr_01JFM8K2X9P4',
            spanId: 'sp_01JFM8K2ROOT',
            timestamp: '2026-12-22T12:52:00.000Z',
            eventType: 'http.request',
            serviceName: 'billing-api',
            environment: 'production',
            operationName: 'POST /v1/invoices/finalize',
            request: {
              method: 'POST',
              route: '/v1/invoices/finalize',
              url: '/v1/invoices/finalize?notify=true',
            },
            response: {
              statusCode: 200,
              duration: 112,
              outcome: 'success',
            },
            duration: 112,
            status: 'ok',
            metadata: { region: 'ap-southeast-1' },
          },
        },
        {
          type: 'object',
          properties: {
            events: { type: 'array', items: { type: 'object' } },
          },
          example: {
            events: [
              {
                schemaVersion: '1.0',
                eventId: 'evt_01JFM8K2X9P4A1B2C4',
                traceId: 'tr_01JFM8K2X9P4',
                spanId: 'sp_01JFM8K2DB',
                parentSpanId: 'sp_01JFM8K2ROOT',
                timestamp: '2026-12-22T12:52:00.020Z',
                eventType: 'db.query',
                serviceName: 'billing-api',
                environment: 'production',
                operationName: 'postgres.update invoice_ledger',
                duration: 64,
                status: 'ok',
              },
            ],
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: 202,
    description: 'All events accepted or deduplicated.',
    schema: {
      example: {
        success: true,
        data: {
          accepted: 1,
          duplicates: 0,
          rejected: 0,
          total: 1,
          results: [
            {
              index: 0,
              eventId: 'evt_01JFM8K2X9P4A1B2C3',
              traceId: 'tr_01JFM8K2X9P4',
              status: 'accepted',
            },
          ],
        },
        timestamp: '2026-12-22T12:52:01.000Z',
      },
    },
  })
  @ApiResponse({
    status: 207,
    description: 'Partial batch success; inspect per-event results.',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid batch envelope or all events failed validation.',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing, invalid, revoked, or expired API key.',
  })
  @ApiResponse({
    status: 403,
    description: 'Associated project is archived or unavailable.',
  })
  @ApiResponse({
    status: 413,
    description: 'Request body or batch size exceeds configured limits.',
  })
  @ApiResponse({
    status: 429,
    description: 'Per-project/API-key ingestion rate limit exceeded.',
  })
  async ingestEvents(
    @Req() req: IngestRequest,
    @Body() payload: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { statusCode, body } = await this.ingestionService.ingest(
      req.ingestContext!,
      payload,
    );
    res.status(statusCode);
    return body;
  }
}
