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
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import {
  CreateFeedbackDto,
  ListFeedbackQueryDto,
  UpdateFeedbackStatusDto,
} from './dto/feedback.dto.js';
import { FeedbackService } from './feedback.service.js';

@ApiTags('Beta Feedback')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Post()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit beta bug report, feature request, or general feedback' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFeedbackDto,
  ) {
    return this.feedbackService.create(user.sub, dto);
  }

  @Get('capabilities')
  @ApiOperation({ summary: 'Get current user beta feedback capabilities' })
  capabilities(@CurrentUser() user: AuthenticatedUser) {
    return {
      isAdmin: this.feedbackService.isAdminEmail(user.email),
    };
  }

  @Get('mine')
  @ApiOperation({ summary: 'List feedback submitted by the current user' })
  listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListFeedbackQueryDto,
  ) {
    return this.feedbackService.listMine(user.sub, query);
  }

  @Get('admin')
  @ApiOperation({ summary: 'List all beta feedback (requires configured BETA_ADMIN_EMAILS)' })
  @ApiForbiddenResponse({ description: 'Administrator access required.' })
  listAdmin(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListFeedbackQueryDto,
  ) {
    return this.feedbackService.listAllForAdmin(user.email, query);
  }

  @Patch('admin/:id/status')
  @ApiOperation({ summary: 'Update beta feedback status (requires configured BETA_ADMIN_EMAILS)' })
  @ApiForbiddenResponse({ description: 'Administrator access required.' })
  updateStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: UpdateFeedbackStatusDto,
  ) {
    return this.feedbackService.updateStatusForAdmin(user.email, id, dto.status);
  }
}
