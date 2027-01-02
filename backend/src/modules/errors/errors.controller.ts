import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import {
  ErrorProjectQueryDto,
  ErrorTracesQueryDto,
  ListErrorsQueryDto,
  UpdateErrorStatusDto,
} from './dto/errors.dto.js';
import { ErrorsService } from './errors.service.js';

@ApiTags('Errors')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('errors')
export class ErrorsController {
  constructor(private readonly errorsService: ErrorsService) {}

  @Get()
  @ApiOperation({ summary: 'List grouped errors for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListErrorsQueryDto,
  ) {
    return this.errorsService.list(user.sub, query);
  }

  @Get(':errorId/occurrences')
  @ApiOperation({ summary: 'List paginated error occurrences with safe request context' })
  @ApiNotFoundResponse({ description: 'Project or error group not found.' })
  getOccurrences(
    @CurrentUser() user: AuthenticatedUser,
    @Param('errorId') errorId: string,
    @Query() query: ErrorTracesQueryDto,
  ) {
    return this.errorsService.getOccurrences(user.sub, errorId, query);
  }

  @Get(':errorId/traces')
  @ApiOperation({ summary: 'List traces affected by an error group' })
  @ApiNotFoundResponse({ description: 'Project or error group not found.' })
  getAffectedTraces(
    @CurrentUser() user: AuthenticatedUser,
    @Param('errorId') errorId: string,
    @Query() query: ErrorTracesQueryDto,
  ) {
    return this.errorsService.getAffectedTraces(user.sub, errorId, query);
  }

  @Get(':errorId')
  @ApiOperation({ summary: 'Get error group details and occurrence history' })
  @ApiNotFoundResponse({ description: 'Project or error group not found.' })
  getDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('errorId') errorId: string,
    @Query() query: ErrorProjectQueryDto,
  ) {
    return this.errorsService.getDetail(user.sub, query.projectId, errorId);
  }

  @Patch(':errorId/status')
  @ApiOperation({ summary: 'Update error group status (open, resolved, ignored)' })
  @ApiNotFoundResponse({ description: 'Project or error group not found.' })
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('errorId') errorId: string,
    @Body() dto: UpdateErrorStatusDto,
  ) {
    return this.errorsService.updateStatus(user.sub, errorId, dto);
  }
}
