import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { AnalyticsService } from './analytics.service.js';
import { AnalyticsQueryDto, SlowTracesQueryDto } from './dto/analytics.dto.js';

@ApiTags('Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('overview')
  @ApiOperation({
    summary: 'Get latency percentiles (t-digest), error trends, slowest operations/services, and environment comparison',
  })
  getOverview(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AnalyticsQueryDto,
  ) {
    return this.analyticsService.getOverview(user.sub, query);
  }

  @Get('slow')
  @ApiOperation({
    summary: 'List slow traces and slow spans exceeding the active threshold',
  })
  getSlow(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SlowTracesQueryDto,
  ) {
    return this.analyticsService.getSlowItems(user.sub, query);
  }

  @Get('database')
  @ApiOperation({
    summary: 'Monitor db.query spans, slow/failed DB operations, and MongoDB connection pool health',
  })
  getDatabase(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SlowTracesQueryDto,
  ) {
    return this.analyticsService.getDatabaseMonitoring(user.sub, query);
  }

  @Get('external')
  @ApiOperation({
    summary: 'Monitor outgoing http.client spans, destinations, timeouts, and connection failures',
  })
  getExternal(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SlowTracesQueryDto,
  ) {
    return this.analyticsService.getExternalMonitoring(user.sub, query);
  }
}
