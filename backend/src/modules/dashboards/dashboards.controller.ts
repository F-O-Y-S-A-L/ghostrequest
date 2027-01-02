import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import { DashboardsService } from './dashboards.service.js';
import { CreateDashboardDto, UpdateDashboardDto } from './dto/dashboards.dto.js';

@ApiTags('Custom Dashboards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/dashboards')
export class DashboardsController {
  constructor(private readonly dashboardsService: DashboardsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a custom dashboard for a project' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: CreateDashboardDto,
  ) {
    return this.dashboardsService.create(user.sub, projectId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List custom dashboards for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
  ) {
    return this.dashboardsService.list(user.sub, projectId);
  }

  @Get(':dashboardId/data')
  @ApiOperation({ summary: 'Fetch real telemetry data for every widget on a custom dashboard' })
  data(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('dashboardId', ParseObjectIdPipe) dashboardId: string,
  ) {
    return this.dashboardsService.getData(user.sub, projectId, dashboardId);
  }

  @Patch(':dashboardId')
  @ApiOperation({ summary: 'Update dashboard metadata, time range, or widget layout' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('dashboardId', ParseObjectIdPipe) dashboardId: string,
    @Body() dto: UpdateDashboardDto,
  ) {
    return this.dashboardsService.update(user.sub, projectId, dashboardId, dto);
  }

  @Delete(':dashboardId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a custom dashboard' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('dashboardId', ParseObjectIdPipe) dashboardId: string,
  ) {
    return this.dashboardsService.remove(user.sub, projectId, dashboardId);
  }
}
