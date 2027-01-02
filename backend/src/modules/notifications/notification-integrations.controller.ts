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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import {
  CreateIntegrationDto,
  IntegrationProjectQueryDto,
  UpdateIntegrationDto,
} from './dto/notification-integrations.dto.js';
import { NotificationIntegrationsService } from './notification-integrations.service.js';

@ApiTags('Notification Integrations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications/integrations')
export class NotificationIntegrationsController {
  constructor(private readonly integrationsService: NotificationIntegrationsService) {}

  @Get()
  @ApiOperation({ summary: 'List notification integrations (secrets masked)' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: IntegrationProjectQueryDto,
  ) {
    return this.integrationsService.list(user.sub, query.projectId);
  }

  @Get('delivery-stats')
  @ApiOperation({ summary: 'Get notification delivery status breakdown for a project' })
  stats(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: IntegrationProjectQueryDto,
  ) {
    return this.integrationsService.getDeliveryStats(user.sub, query.projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a notification integration (email, slack, discord, webhook)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateIntegrationDto,
  ) {
    return this.integrationsService.create(user.sub, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a notification integration' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateIntegrationDto,
  ) {
    return this.integrationsService.update(user.sub, id, dto);
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Send a test notification through an integration' })
  test(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: IntegrationProjectQueryDto,
  ) {
    return this.integrationsService.testIntegration(user.sub, body.projectId, id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a notification integration' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: IntegrationProjectQueryDto,
  ) {
    return this.integrationsService.remove(user.sub, query.projectId, id);
  }
}
