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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import {
  CreateDetectionRuleDto,
  ListIssuesQueryDto,
  ProjectIdQueryDto,
  RunDetectionDto,
  UpdateDetectionRuleDto,
  UpdateIssueStatusDto,
} from './dto/issues.dto.js';
import { IssuesService } from './issues.service.js';

@Controller('issues')
@UseGuards(JwtAuthGuard)
export class IssuesController {
  constructor(private readonly issuesService: IssuesService) {}

  @Get()
  listIssues(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListIssuesQueryDto,
  ) {
    return this.issuesService.listIssues(user.sub, query);
  }

  // Static routes MUST be registered before :issueId
  @Get('rules')
  listRules(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ProjectIdQueryDto,
  ) {
    return this.issuesService.listRules(user.sub, query.projectId);
  }

  @Post('rules')
  @HttpCode(HttpStatus.CREATED)
  createRule(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDetectionRuleDto,
  ) {
    return this.issuesService.createRule(user.sub, dto);
  }

  @Patch('rules/:ruleId')
  updateRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ruleId') ruleId: string,
    @Body() dto: UpdateDetectionRuleDto,
  ) {
    return this.issuesService.updateRule(user.sub, ruleId, dto);
  }

  @Delete('rules/:ruleId')
  deleteRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ruleId') ruleId: string,
    @Query() query: ProjectIdQueryDto,
  ) {
    return this.issuesService.deleteRule(user.sub, query.projectId, ruleId);
  }

  @Post('detect')
  @HttpCode(HttpStatus.OK)
  runDetection(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RunDetectionDto,
  ) {
    return this.issuesService.runDetection(user.sub, dto);
  }

  @Get(':issueId')
  getIssueDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Query() query: ProjectIdQueryDto,
  ) {
    return this.issuesService.getIssueDetail(user.sub, query.projectId, issueId);
  }

  @Patch(':issueId/status')
  updateIssueStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('issueId') issueId: string,
    @Body() dto: UpdateIssueStatusDto,
  ) {
    return this.issuesService.updateIssueStatus(user.sub, issueId, dto);
  }
}
