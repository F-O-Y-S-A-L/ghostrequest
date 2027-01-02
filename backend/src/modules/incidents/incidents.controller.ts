import {
  Body,
  Controller,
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
  AddIncidentNoteDto,
  CreateIncidentDto,
  LinkIncidentArtifactDto,
  ListIncidentsQueryDto,
  UpdateIncidentDto,
} from './dto/incidents.dto.js';
import { IncidentsService } from './incidents.service.js';

@ApiTags('Incidents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('incidents')
export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get()
  @ApiOperation({ summary: 'List incidents for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListIncidentsQueryDto,
  ) {
    return this.incidentsService.list(user.sub, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get incident detail with timeline' })
  getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('projectId') projectId: string,
  ) {
    return this.incidentsService.getById(user.sub, projectId, id);
  }

  @Get(':id/investigation')
  @ApiOperation({ summary: 'Get linked errors, traces, logs, dependencies, deployments, and AI analysis for an incident' })
  getInvestigation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('projectId') projectId: string,
  ) {
    return this.incidentsService.getInvestigationContext(user.sub, projectId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a manual or alert-linked incident' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateIncidentDto,
  ) {
    return this.incidentsService.create(user.sub, user.email ?? null, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update incident status, severity, assignee, or deployment link' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateIncidentDto,
  ) {
    return this.incidentsService.update(user.sub, user.email ?? null, id, dto);
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Add an investigation note to an incident timeline' })
  addNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddIncidentNoteDto,
  ) {
    return this.incidentsService.addNote(user.sub, user.email ?? null, id, dto);
  }

  @Post(':id/links')
  @ApiOperation({ summary: 'Link an alert, issue, trace, or release to an incident' })
  linkArtifact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: LinkIncidentArtifactDto,
  ) {
    return this.incidentsService.linkArtifact(user.sub, user.email ?? null, id, dto);
  }
}
