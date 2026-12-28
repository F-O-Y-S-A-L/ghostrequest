import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { AppConfig } from '../../config/app.config.js';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const appConfig = configService.getOrThrow<AppConfig>('app');
        return {
          uri: appConfig.mongodbUri,
          ...(appConfig.mongodbDbName ? { dbName: appConfig.mongodbDbName } : {}),
          autoIndex: appConfig.nodeEnv !== 'production',
          maxPoolSize: appConfig.mongodbMaxPoolSize,
          minPoolSize: appConfig.mongodbMinPoolSize,
          serverSelectionTimeoutMS: 5000,
          socketTimeoutMS: 45000,
        };
      },
    }),
  ],
  exports: [MongooseModule],
})
export class DatabaseModule {}
