import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ArchitectureService } from './architecture.service.js';
import {
  ArchitectureQueryDto,
  CompareServicesQueryDto,
  CreateManualDependencyDto,
  DiscoverDependenciesDto,
} from './dto/architecture.dto.js';

@Controller('architecture')
@UseGuards(JwtAuthGuard)
export class ArchitectureController {
  constructor(private readonly architectureService: ArchitectureService) {}

  @Get('map')
  getServiceMap(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.getServiceMap(user.sub, query.projectId, query);
  }

  @Get('compare')
  compareServices(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CompareServicesQueryDto,
  ) {
    return this.architectureService.compareServices(user.sub, query.projectId, query);
  }

  @Get('impact/:nodeId')
  getImpactAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('nodeId') nodeId: string,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.getImpactAnalysis(
      user.sub,
      query.projectId,
      nodeId,
      query,
    );
  }

  @Get('services/:nodeId')
  getServiceDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('nodeId') nodeId: string,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.getServiceDetail(
      user.sub,
      query.projectId,
      nodeId,
      query,
    );
  }

  @Get('dependencies/:dependencyId')
  getDependencyDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('dependencyId') dependencyId: string,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.getDependencyDetail(
      user.sub,
      query.projectId,
      dependencyId,
      query,
    );
  }

  @Get('traces/:traceId/flow')
  getRequestFlow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('traceId') traceId: string,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.getRequestFlow(
      user.sub,
      query.projectId,
      decodeURIComponent(traceId),
    );
  }

  @Post('discover')
  @HttpCode(HttpStatus.OK)
  runRediscovery(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DiscoverDependenciesDto,
  ) {
    return this.architectureService.runRediscovery(
      user.sub,
      dto.projectId,
      dto.environment,
    );
  }

  @Post('dependencies')
  @HttpCode(HttpStatus.CREATED)
  createManualDependency(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateManualDependencyDto,
  ) {
    return this.architectureService.createManualDependency(user.sub, dto);
  }

  @Delete('dependencies/:dependencyId')
  deleteDependency(
    @CurrentUser() user: AuthenticatedUser,
    @Param('dependencyId') dependencyId: string,
    @Query() query: ArchitectureQueryDto,
  ) {
    return this.architectureService.deleteDependency(
      user.sub,
      query.projectId,
      dependencyId,
    );
  }
}
