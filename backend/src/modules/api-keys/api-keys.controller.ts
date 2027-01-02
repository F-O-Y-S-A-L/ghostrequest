import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../common/decorators/current-user.decorator.js';
import { ParseObjectIdPipe } from '../common/pipes/parse-object-id.pipe.js';
import { ApiKeysService } from './api-keys.service.js';
import { CreateApiKeyDto } from './dto/create-api-key.dto.js';

@ApiTags('API Keys')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Post()
  @ApiOperation({
    summary: 'Generate a new API key for a project (secret returned only once)',
  })
  @ApiNotFoundResponse({ description: 'Project not found.' })
  generate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Body() dto: CreateApiKeyDto,
  ) {
    return this.apiKeysService.generate(user.sub, projectId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List masked API keys for a project' })
  @ApiNotFoundResponse({ description: 'Project not found.' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
  ) {
    return this.apiKeysService.list(user.sub, projectId);
  }

  @Post(':keyId/rotate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate an API key (creates a replacement and revokes the old key)' })
  @ApiNotFoundResponse({ description: 'Project or API key not found.' })
  rotate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('keyId', ParseObjectIdPipe) keyId: string,
  ) {
    return this.apiKeysService.rotate(user.sub, projectId, keyId);
  }

  @Delete(':keyId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke an API key immediately' })
  @ApiNotFoundResponse({ description: 'Project or API key not found.' })
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('projectId', ParseObjectIdPipe) projectId: string,
    @Param('keyId', ParseObjectIdPipe) keyId: string,
  ) {
    return this.apiKeysService.revoke(user.sub, projectId, keyId);
  }
}
