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
import { CreateSloTargetDto, UpdateSloTargetDto } from './dto/slos.dto.js';
import { SlosService } from './slos.service.js';

@ApiTags('SLO / SLA Monitoring')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/slos')
export class SlosController {
  constructor(private readonly slosService: SlosService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new availability or latency SLO target' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: CreateSloTargetDto,
  ) {
    return this.slosService.create(user.sub, projectId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List and evaluate all SLO targets against real telemetry' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
  ) {
    return this.slosService.list(user.sub, projectId);
  }

  @Patch(':sloId')
  @ApiOperation({ summary: 'Update an SLO target' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('sloId', ParseObjectIdPipe) sloId: string,
    @Body() dto: UpdateSloTargetDto,
  ) {
    return this.slosService.update(user.sub, projectId, sloId, dto);
  }

  @Delete(':sloId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete an SLO target' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('sloId', ParseObjectIdPipe) sloId: string,
  ) {
    return this.slosService.remove(user.sub, projectId, sloId);
  }
}
