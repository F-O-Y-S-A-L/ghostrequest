import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsModule } from '../projects/projects.module.js';
import { UsersModule } from '../users/users.module.js';
import { EmailProviderService } from './email-provider.service.js';
import { NotificationIntegrationsController } from './notification-integrations.controller.js';
import { NotificationIntegrationsService } from './notification-integrations.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import {
  NotificationIntegration,
  NotificationIntegrationSchema,
} from './schemas/notification-integration.schema.js';
import {
  NotificationPreference,
  NotificationPreferenceSchema,
} from './schemas/notification-preference.schema.js';
import {
  Notification,
  NotificationSchema,
} from './schemas/notification.schema.js';
import { WebhookDeliveryService } from './webhook-delivery.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: NotificationPreference.name, schema: NotificationPreferenceSchema },
      { name: NotificationIntegration.name, schema: NotificationIntegrationSchema },
    ]),
    UsersModule,
    ProjectsModule,
  ],
  controllers: [NotificationsController, NotificationIntegrationsController],
  providers: [
    EmailProviderService,
    WebhookDeliveryService,
    NotificationIntegrationsService,
    NotificationsService,
  ],
  exports: [
    NotificationsService,
    EmailProviderService,
    WebhookDeliveryService,
    NotificationIntegrationsService,
  ],
})
export class NotificationsModule {}
