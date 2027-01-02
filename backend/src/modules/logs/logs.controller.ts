import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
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
import { ListLogsQueryDto } from './dto/logs.dto.js';
import { LogsService } from './logs.service.js';

@ApiTags('Structured Logs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('logs')
export class LogsController {
  constructor(private readonly logsService: LogsService) {}

  @Get()
  @ApiOperation({
    summary: 'List and filter structured logs for a project',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListLogsQueryDto,
  ) {
    return this.logsService.list(user.sub, query);
  }
}

@ApiTags('Telemetry Ingestion')
@ApiSecurity('api-key')
@Controller('ingest')
export class LogsIngestController {
  constructor(private readonly logsService: LogsService) {}

  @Post('logs')
  @UseGuards(ApiKeyAuthGuard, IngestRateLimitGuard)
  @ApiHeader({
    name: 'x-api-key',
    required: true,
    description: 'Project API key generated in Ghost Request (format: gr_<8hex>_<secret>).',
  })
  @ApiOperation({
    summary: 'Ingest single or batch structured logs',
    description:
      'Accepts either a single log entry object or a batch envelope `{ "logs": [...] }`. ' +
      'The authenticated API key always determines project ownership.',
  })
  @ApiResponse({ status: 202, description: 'All logs accepted or deduplicated.' })
  @ApiResponse({ status: 207, description: 'Partial batch success; inspect per-log results.' })
  @ApiResponse({ status: 400, description: 'Invalid envelope or all logs failed validation.' })
  @ApiResponse({ status: 401, description: 'Missing, invalid, revoked, or expired API key.' })
  @ApiResponse({ status: 429, description: 'Per-project/API-key ingestion rate limit exceeded.' })
  async ingestLogs(
    @Req() req: IngestRequest,
    @Body() payload: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { statusCode, body } = await this.logsService.ingest(
      req.ingestContext!,
      payload,
    );
    res.status(statusCode);
    return body;
  }
}
