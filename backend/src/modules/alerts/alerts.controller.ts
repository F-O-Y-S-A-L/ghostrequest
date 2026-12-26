import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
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
import { AlertsService } from './alerts.service.js';
import {
  AlertProjectQueryDto,
  CreateAlertRuleDto,
  EvaluateAlertsDto,
  ListAlertEventsQueryDto,
  UpdateAlertRuleDto,
} from './dto/alerts.dto.js';

@ApiTags('Alerts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  @Get()
  @ApiOperation({ summary: 'List alert rules for a project' })
  listRules(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AlertProjectQueryDto,
  ) {
    return this.alertsService.listRules(user.sub, query.projectId);
  }

  @Get('events')
  @ApiOperation({ summary: 'List triggered alert events for a project' })
  listEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAlertEventsQueryDto,
  ) {
    return this.alertsService.listEvents(user.sub, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new alert rule' })
  createRule(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAlertRuleDto,
  ) {
    return this.alertsService.createRule(user.sub, dto);
  }

  @Post('evaluate')
  @ApiOperation({ summary: 'Manually evaluate enabled alert rules for a project' })
  evaluateProject(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: EvaluateAlertsDto,
  ) {
    return this.alertsService.evaluateProjectRules(user.sub, dto.projectId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an alert rule' })
  @ApiNotFoundResponse({ description: 'Alert rule or project not found.' })
  updateRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateAlertRuleDto,
  ) {
    return this.alertsService.updateRule(user.sub, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an alert rule' })
  @ApiNotFoundResponse({ description: 'Alert rule or project not found.' })
  deleteRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: AlertProjectQueryDto,
  ) {
    return this.alertsService.deleteRule(user.sub, query.projectId, id);
  }
}
