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
  AlertActionDto,
  AlertProjectQueryDto,
  CreateAlertRuleDto,
  EvaluateAlertsDto,
  ListAlertEventsQueryDto,
  PreviewAlertRuleDto,
  SilenceAlertDto,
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
  @ApiOperation({ summary: 'List triggered alert events with lifecycle filters and pagination' })
  listEvents(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAlertEventsQueryDto,
  ) {
    return this.alertsService.listEvents(user.sub, query);
  }

  @Get('events/:id')
  @ApiOperation({ summary: 'Get alert event detail with audit trail' })
  getAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: AlertProjectQueryDto,
  ) {
    return this.alertsService.getAlert(user.sub, query.projectId, id);
  }

  @Post('events/:id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge an alert event' })
  acknowledgeAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AlertActionDto,
  ) {
    return this.alertsService.acknowledgeAlert(user.sub, id, dto);
  }

  @Post('events/:id/resolve')
  @ApiOperation({ summary: 'Resolve an alert event' })
  resolveAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AlertActionDto,
  ) {
    return this.alertsService.resolveAlert(user.sub, id, dto);
  }

  @Post('events/:id/reopen')
  @ApiOperation({ summary: 'Reopen an alert event' })
  reopenAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AlertActionDto,
  ) {
    return this.alertsService.reopenAlert(user.sub, id, dto);
  }

  @Post('events/:id/silence')
  @ApiOperation({ summary: 'Silence an alert event for a configured duration' })
  silenceAlert(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SilenceAlertDto,
  ) {
    return this.alertsService.silenceAlert(user.sub, id, dto);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new alert rule' })
  createRule(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAlertRuleDto,
  ) {
    return this.alertsService.createRule(user.sub, dto);
  }

  @Post('preview')
  @ApiOperation({ summary: 'Preview whether an alert rule condition would currently trigger' })
  previewRule(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PreviewAlertRuleDto,
  ) {
    return this.alertsService.previewRule(user.sub, dto);
  }

  @Post('evaluate')
  @ApiOperation({ summary: 'Evaluate alert rules, smart issue alerts, and escalations for a project' })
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
