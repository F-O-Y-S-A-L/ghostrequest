import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportModule } from '@nestjs/passport';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { OAuthReauthGuard } from './guards/oauth-reauth.guard.js';
import { OAuthCallbackController } from './oauth-callback.controller.js';
import { OAuthService } from './oauth.service.js';
import { AuthToken, AuthTokenSchema } from './schemas/auth-token.schema.js';
import { OAuthState, OAuthStateSchema } from './schemas/oauth-state.schema.js';
import { JwtStrategy } from './strategies/jwt.strategy.js';

@Module({
  imports: [
    UsersModule,
    NotificationsModule,
    PassportModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: AuthToken.name, schema: AuthTokenSchema },
      { name: OAuthState.name, schema: OAuthStateSchema },
    ]),
  ],
  controllers: [AuthController, OAuthCallbackController],
  providers: [AuthService, OAuthService, JwtStrategy, JwtAuthGuard, OAuthReauthGuard],
  exports: [AuthService, OAuthService, JwtAuthGuard, OAuthReauthGuard],
})
export class AuthModule {}
