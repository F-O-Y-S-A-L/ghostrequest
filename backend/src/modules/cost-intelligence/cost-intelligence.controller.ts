import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import { CostIntelligenceService } from './cost-intelligence.service.js';
import {
  RecordAiUsageDto,
  UpsertAiPricingConfigDto,
} from './dto/cost-intelligence.dto.js';

@ApiTags('Cost Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/costs')
export class CostIntelligenceController {
  constructor(private readonly costService: CostIntelligenceService) {}

  @Get()
  @ApiOperation({
    summary: 'Get real AI token usage, actual vs explicitly-configured estimated costs, and spike warnings',
  })
  summary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Query('days') days?: string,
  ) {
    const parsed = days ? Number.parseInt(days, 10) : 30;
    return this.costService.getSummary(
      user.sub,
      projectId,
      Number.isFinite(parsed) ? parsed : 30,
    );
  }

  @Post('usage')
  @ApiOperation({ summary: 'Record an AI provider usage entry (optional actual billed cost)' })
  recordUsage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: RecordAiUsageDto,
  ) {
    return this.costService.recordUsage(user.sub, projectId, dto);
  }

  @Put('pricing')
  @ApiOperation({ summary: 'Create or update an explicit pricing rate card for a provider/model' })
  upsertPricing(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: UpsertAiPricingConfigDto,
  ) {
    return this.costService.upsertPricing(user.sub, projectId, dto);
  }

  @Delete('pricing/:configId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete an explicit pricing rate card' })
  deletePricing(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('configId', ParseObjectIdPipe) configId: string,
  ) {
    return this.costService.deletePricing(user.sub, projectId, configId);
  }
}
