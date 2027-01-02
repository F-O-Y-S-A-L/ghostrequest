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
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import {
  CreateSyntheticCheckDto,
  UpdateSyntheticCheckDto,
} from './dto/synthetics.dto.js';
import { SyntheticsService } from './synthetics.service.js';

@ApiTags('Synthetic & Uptime Monitoring')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/synthetics')
export class SyntheticsController {
  constructor(private readonly syntheticsService: SyntheticsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a synthetic HTTP check (SSRF-validated, encrypted headers)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: CreateSyntheticCheckDto,
  ) {
    return this.syntheticsService.create(user.sub, projectId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List synthetic checks for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
  ) {
    return this.syntheticsService.list(user.sub, projectId);
  }

  @Get('uptime')
  @ApiOperation({ summary: 'Get real 24h/7d/30d uptime summary and downtime timeline' })
  uptime(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
  ) {
    return this.syntheticsService.getUptimeSummary(user.sub, projectId);
  }

  @Patch(':checkId')
  @ApiOperation({ summary: 'Update or enable/disable a synthetic check' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('checkId', ParseObjectIdPipe) checkId: string,
    @Body() dto: UpdateSyntheticCheckDto,
  ) {
    return this.syntheticsService.update(user.sub, projectId, checkId, dto);
  }

  @Post(':checkId/run')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute a synthetic check immediately' })
  runNow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('checkId', ParseObjectIdPipe) checkId: string,
  ) {
    return this.syntheticsService.runNow(user.sub, projectId, checkId);
  }

  @Get(':checkId/history')
  @ApiOperation({ summary: 'Get execution history for a synthetic check' })
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('checkId', ParseObjectIdPipe) checkId: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit ? Number.parseInt(limit, 10) : 100;
    return this.syntheticsService.getHistory(
      user.sub,
      projectId,
      checkId,
      Number.isFinite(parsed) ? parsed : 100,
    );
  }

  @Delete(':checkId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a synthetic check and its execution history' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('checkId', ParseObjectIdPipe) checkId: string,
  ) {
    return this.syntheticsService.remove(user.sub, projectId, checkId);
  }
}
