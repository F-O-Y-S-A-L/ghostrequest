import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationsService } from './organizations.service.js';
import {
  OrganizationAuditLog,
  OrganizationAuditLogSchema,
} from './schemas/organization-audit-log.schema.js';
import {
  OrganizationInvite,
  OrganizationInviteSchema,
} from './schemas/organization-invite.schema.js';
import {
  OrganizationMember,
  OrganizationMemberSchema,
} from './schemas/organization-member.schema.js';
import { Organization, OrganizationSchema } from './schemas/organization.schema.js';

@Module({
  imports: [
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Organization.name, schema: OrganizationSchema },
      { name: OrganizationMember.name, schema: OrganizationMemberSchema },
      { name: OrganizationInvite.name, schema: OrganizationInviteSchema },
      { name: OrganizationAuditLog.name, schema: OrganizationAuditLogSchema },
    ]),
  ],
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
