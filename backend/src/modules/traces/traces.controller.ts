import { Controller, Get, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { LiveEventsService } from '../observability/live-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import {
  ListTracesQueryDto,
  TraceActivityQueryDto,
  TraceProjectQueryDto,
  TraceSearchQueryDto,
  TraceStatsQueryDto,
  TraceStreamQueryDto,
} from './dto/list-traces-query.dto.js';
import { TracesService } from './traces.service.js';

@ApiTags('Traces')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('traces')
export class TracesController {
  constructor(
    private readonly tracesService: TracesService,
    private readonly projectsService: ProjectsService,
    private readonly liveEventsService: LiveEventsService,
  ) {}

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
    summary:
      'Get aggregated trace statistics, service health, activity buckets, and recent traces/errors for a project',
  })
  getStats(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TraceStatsQueryDto,
  ) {
    return this.tracesService.getProjectStats(user.sub, query);
  }

  @Get('activity')
  @ApiOperation({
    summary: 'Get recent unified activity feed across traces, errors, logs, and alerts',
  })
  getActivity(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TraceActivityQueryDto,
  ) {
    return this.tracesService.getActivityFeed(user.sub, query);
  }

  @Get('search')
  @ApiOperation({
    summary: 'Search across traces, errors, spans/logs, services, and alerts in a project',
  })
  search(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TraceSearchQueryDto,
  ) {
    return this.tracesService.globalSearch(user.sub, query);
  }

  @Get('stream')
  @ApiOperation({
    summary: 'Stream real-time project activity events over Server-Sent Events (SSE)',
  })
  async stream(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TraceStreamQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const project = await this.projectsService.assertOwnedProject(
      user.sub,
      query.projectId,
    );

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const safeWrite = (chunk: string): void => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
    };

    safeWrite(
      `event: ready\ndata: ${JSON.stringify({ connected: true, projectId: project._id.toString(), timestamp: new Date().toISOString() })}\n\n`,
    );

    const subscription = this.liveEventsService
      .subscribe(project._id.toString(), query.environment)
      .subscribe({
        next: (event) => {
          safeWrite(`event: activity\nid: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
        },
      });

    const heartbeat = setInterval(() => {
      safeWrite(`: heartbeat ${new Date().toISOString()}\n\n`);
    }, 20_000);

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearInterval(heartbeat);
      subscription.unsubscribe();
      if (!res.writableEnded) {
        res.end();
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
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
