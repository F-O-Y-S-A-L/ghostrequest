import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Connection } from 'mongoose';

@ApiTags('Health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
  ) {}

  private async checkMongo(): Promise<'up' | 'down'> {
    if (this.connection.readyState !== 1) {
      return 'down';
    }
    try {
      const db = this.connection.db;
      if (!db) return 'down';
      await db.admin().ping();
      return 'up';
    } catch {
      return 'down';
    }
  }

  @Get('live')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Liveness probe (does not depend on optional external services)' })
  live() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Readiness probe checking required MongoDB dependency' })
  async ready() {
    const mongodb = await this.checkMongo();
    if (mongodb !== 'up') {
      throw new ServiceUnavailableException({
        status: 'not_ready',
        checks: { mongodb },
      });
    }
    return {
      status: 'ready',
      checks: { mongodb },
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Combined service health summary without sensitive metadata' })
  async health() {
    const mongodb = await this.checkMongo();
    return {
      status: mongodb === 'up' ? 'ok' : 'degraded',
      uptimeSeconds: Math.floor(process.uptime()),
      checks: { mongodb },
      timestamp: new Date().toISOString(),
    };
  }
}
