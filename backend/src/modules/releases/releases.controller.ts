import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
  CompareReleasesQueryDto,
  ListReleasesQueryDto,
  RegisterReleaseDto,
  ReleaseHealthQueryDto,
} from './dto/releases.dto.js';
import { ReleasesService } from './releases.service.js';

@ApiTags('Releases')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('releases')
export class ReleasesController {
  constructor(private readonly releasesService: ReleasesService) {}

  @Get()
  @ApiOperation({ summary: 'List registered releases and deployments for a project' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListReleasesQueryDto,
  ) {
    return this.releasesService.listReleases(user.sub, query);
  }

  @Get('compare')
  @ApiOperation({ summary: 'Compare two release versions across telemetry metrics, issues, and incidents' })
  compare(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CompareReleasesQueryDto,
  ) {
    return this.releasesService.compareReleases(user.sub, query);
  }

  @Get(':id/health')
  @ApiOperation({ summary: 'Evaluate release health and deployment-correlated regressions' })
  health(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: ReleaseHealthQueryDto,
  ) {
    return this.releasesService.getReleaseHealth(
      user.sub,
      query.projectId,
      id,
      query.windowMinutes ?? 60,
    );
  }

  @Post()
  @ApiOperation({ summary: 'Register a new application release / deployment' })
  register(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterReleaseDto,
  ) {
    return this.releasesService.registerRelease(user.sub, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a release record' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('projectId') projectId: string,
  ) {
    return this.releasesService.deleteRelease(user.sub, projectId, id);
  }
}
