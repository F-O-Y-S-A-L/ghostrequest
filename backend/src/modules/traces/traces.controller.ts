import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import {
  ListTracesQueryDto,
  TraceProjectQueryDto,
  TraceStatsQueryDto,
} from './dto/list-traces-query.dto.js';
import { TracesService } from './traces.service.js';

@ApiTags('Traces')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('traces')
export class TracesController {
  constructor(private readonly tracesService: TracesService) {}

  @Get()
  @ApiOperation({
    summary: 'List traces for a project with pagination, filtering, and search',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTracesQueryDto,
  ) {
    return this.tracesService.list(user.sub, query, false);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Get aggregated trace statistics, activity buckets, and recent traces/errors for a project',
  })
  getStats(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TraceStatsQueryDto,
  ) {
    return this.tracesService.getProjectStats(user.sub, query);
  }

  @Get('errors')
  @ApiOperation({
    summary: 'List error traces for a project with pagination and filtering',
  })
  listErrors(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListTracesQueryDto,
  ) {
    return this.tracesService.list(user.sub, query, true);
  }

  @Get(':traceId/spans')
  @ApiOperation({
    summary: 'Get chronological spans for a trace within a project',
  })
  @ApiNotFoundResponse({ description: 'Project or trace not found.' })
  getSpans(
    @CurrentUser() user: AuthenticatedUser,
    @Param('traceId') traceId: string,
    @Query() query: TraceProjectQueryDto,
  ) {
    return this.tracesService.getTraceSpans(user.sub, query.projectId, traceId);
  }

  @Get(':traceId')
  @ApiOperation({
    summary: 'Get trace details and chronological spans within a project',
  })
  @ApiNotFoundResponse({ description: 'Project or trace not found.' })
  getDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('traceId') traceId: string,
    @Query() query: TraceProjectQueryDto,
  ) {
    return this.tracesService.getTraceDetail(user.sub, query.projectId, traceId);
  }
}
