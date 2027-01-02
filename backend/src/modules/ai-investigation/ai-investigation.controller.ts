import {
  Body,
  Controller,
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
import { AiInvestigationService } from './ai-investigation.service.js';
import {
  InvestigationProjectQueryDto,
  TriggerInvestigationDto,
  VerifyFixDto,
} from './dto/ai-investigation.dto.js';

@Controller('issues/:issueId/investigations')
@UseGuards(JwtAuthGuard)
export class AiInvestigationController {
  constructor(private readonly investigationService: AiInvestigationService) {}

  @Get()
  listHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Query() query: InvestigationProjectQueryDto,
  ) {
    return this.investigationService.listHistory(user.sub, query.projectId, issueId);
  }

  // Static routes MUST be declared before :investigationId
  @Get('evidence')
  getEvidencePreview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Query() query: InvestigationProjectQueryDto,
  ) {
    return this.investigationService.getEvidencePreview(
      user.sub,
      query.projectId,
      issueId,
    );
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  analyzeIssue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Body() dto: TriggerInvestigationDto,
  ) {
    return this.investigationService.analyzeIssue(user.sub, dto.projectId, issueId, {
      force: dto.force,
      codeContext: dto.codeContext,
    });
  }

  @Post('verify-fix')
  @HttpCode(HttpStatus.OK)
  verifyFix(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Body() dto: VerifyFixDto,
  ) {
    return this.investigationService.verifyFix(user.sub, dto.projectId, issueId, {
      since: dto.since,
      windowMinutes: dto.windowMinutes,
    });
  }

  @Get(':investigationId')
  getInvestigation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Param('investigationId') investigationId: string,
    @Query() query: InvestigationProjectQueryDto,
  ) {
    return this.investigationService.getInvestigation(
      user.sub,
      query.projectId,
      issueId,
      investigationId,
    );
  }

  @Post(':investigationId/retry')
  @HttpCode(HttpStatus.OK)
  retryInvestigation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Param('investigationId') investigationId: string,
    @Body() body: InvestigationProjectQueryDto,
  ) {
    return this.investigationService.retryInvestigation(
      user.sub,
      body.projectId,
      issueId,
      investigationId,
    );
  }
}
