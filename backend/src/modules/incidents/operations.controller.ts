import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { IncidentsService } from './incidents.service.js';

@ApiTags('Operations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('operations')
export class OperationsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Get unified operations dashboard summary for a project' })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId: string,
    @Query('environment') environment?: string,
  ) {
    return this.incidentsService.getOperationsSummary(user.sub, projectId, environment);
  }
}
