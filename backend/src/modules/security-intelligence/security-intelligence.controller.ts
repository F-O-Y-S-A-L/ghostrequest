import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import {
  SECURITY_STATUSES,
  type SecurityStatus,
} from './schemas/security-finding.schema.js';
import { SecurityIntelligenceService } from './security-intelligence.service.js';

class UpdateFindingStatusDto {
  @IsIn(SECURITY_STATUSES)
  status!: SecurityStatus;
}

@ApiTags('Security Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/security')
export class SecurityIntelligenceController {
  constructor(private readonly securityService: SecurityIntelligenceService) {}

  @Get('findings')
  @ApiOperation({ summary: 'List evidence-based security findings for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Query('status') status?: SecurityStatus,
  ) {
    return this.securityService.list(user.sub, projectId, status);
  }

  @Post('analyze')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Scan recent telemetry (traces and logs) for security anomaly signals',
  })
  analyze(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Query('windowHours') windowHours?: string,
  ) {
    const parsed = windowHours ? Number.parseInt(windowHours, 10) : 24;
    return this.securityService.analyzeProject(
      user.sub,
      projectId,
      Number.isFinite(parsed) ? parsed : 24,
    );
  }

  @Patch('findings/:findingId/status')
  @ApiOperation({ summary: 'Update finding workflow status (open/investigating/resolved/ignored)' })
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('findingId', ParseObjectIdPipe) findingId: string,
    @Body() dto: UpdateFindingStatusDto,
  ) {
    return this.securityService.updateStatus(
      user.sub,
      projectId,
      findingId,
      dto.status,
    );
  }
}
