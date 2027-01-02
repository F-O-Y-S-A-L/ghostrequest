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
  AcceptInviteDto,
  CreateOrganizationDto,
  InviteMemberDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
} from './dto/organizations.dto.js';
import { OrganizationsService } from './organizations.service.js';

@ApiTags('Organizations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new organization (creator becomes OWNER)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateOrganizationDto,
  ) {
    return this.organizationsService.create(user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List organizations the current user belongs to' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listForUser(user.sub);
  }

  @Post('invites/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept an organization invitation token' })
  acceptInvite(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AcceptInviteDto,
  ) {
    return this.organizationsService.acceptInvite(user.sub, user.email, dto.token);
  }

  @Get(':orgId')
  @ApiOperation({ summary: 'Get organization details, members, and pending invites' })
  getDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
  ) {
    return this.organizationsService.getDetails(user.sub, orgId);
  }

  @Patch(':orgId')
  @ApiOperation({ summary: 'Update organization metadata (ADMIN+)' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.organizationsService.update(user.sub, orgId, dto);
  }

  @Post(':orgId/invites')
  @ApiOperation({ summary: 'Invite a member to the organization (ADMIN+)' })
  invite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.organizationsService.createInvite(user.sub, orgId, dto);
  }

  @Delete(':orgId/invites/:inviteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a pending organization invitation (ADMIN+)' })
  revokeInvite(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Param('inviteId', ParseObjectIdPipe) inviteId: string,
  ) {
    return this.organizationsService.revokeInvite(user.sub, orgId, inviteId);
  }

  @Patch(':orgId/members/:memberId')
  @ApiOperation({ summary: 'Update an organization member role (ADMIN+)' })
  updateRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Param('memberId', ParseObjectIdPipe) memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.organizationsService.updateMemberRole(user.sub, orgId, memberId, dto);
  }

  @Delete(':orgId/members/:memberId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a member from the organization (ADMIN+)' })
  removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Param('memberId', ParseObjectIdPipe) memberId: string,
  ) {
    return this.organizationsService.removeMember(user.sub, orgId, memberId);
  }

  @Get(':orgId/audit-logs')
  @ApiOperation({ summary: 'List organization audit logs (ADMIN+)' })
  auditLogs(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orgId', ParseObjectIdPipe) orgId: string,
    @Query('limit') limit?: string,
  ) {
    const parsed = limit ? Number.parseInt(limit, 10) : 50;
    return this.organizationsService.listAuditLogs(
      user.sub,
      orgId,
      Number.isFinite(parsed) ? parsed : 50,
    );
  }
}
