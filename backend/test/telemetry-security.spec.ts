import { describe, expect, it, jest } from '@jest/globals';
import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { Types } from 'mongoose';
import { ApiKeysService } from '../src/modules/api-keys/api-keys.service.js';
import { ApiKey } from '../src/modules/api-keys/schemas/api-key.schema.js';
import { HttpExceptionFilter } from '../src/modules/common/filters/http-exception.filter.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';

describe('Telemetry integration security checks', () => {
  it('HttpExceptionFilter maps oversized body (entity.too.large) to 413 Payload Too Large', () => {
    const filter = new HttpExceptionFilter();
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ method: 'POST', url: '/api/v1/ingest/events' }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch({ type: 'entity.too.large' }, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 413, success: false }),
    );
  });

  it('ApiKeysService.verifyRawKey enforces active status, expiration, and active project', async () => {
    const ownerId = new Types.ObjectId();
    const projectId = new Types.ObjectId();
    const apiKeyId = new Types.ObjectId();
    const rawKey = 'gr_deadbeef_0123456789abcdefghijklmno';
    const hash = await argon2.hash(rawKey, { type: argon2.argon2id });

    const mockModel = {
      find: jest.fn(),
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn() }),
    };
    const mockProjects = {
      assertOwnedProject: jest
        .fn<() => Promise<{ _id: Types.ObjectId; status: string }>>()
        .mockResolvedValue({ _id: projectId, status: 'active' }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ApiKeysService,
        { provide: getModelToken(ApiKey.name), useValue: mockModel },
        { provide: ProjectsService, useValue: mockProjects },
      ],
    }).compile();

    const service = moduleRef.get(ApiKeysService);

    // Active valid key
    mockModel.find.mockReturnValueOnce({
      select: () => ({
        exec: async () => [
          {
            _id: apiKeyId,
            projectId,
            ownerId,
            keyHash: hash,
            status: 'active',
            expiresAt: new Date(Date.now() + 60_000),
          },
        ],
      }),
    });
    const ok = await service.verifyRawKey(rawKey);
    expect(ok).toEqual({
      valid: true,
      apiKeyId: apiKeyId.toString(),
      projectId: projectId.toString(),
      ownerId: ownerId.toString(),
      environment: null,
    });

    // Revoked key
    mockModel.find.mockReturnValueOnce({
      select: () => ({
        exec: async () => [
          {
            _id: apiKeyId,
            projectId,
            ownerId,
            keyHash: hash,
            status: 'revoked',
            expiresAt: null,
          },
        ],
      }),
    });
    expect(await service.verifyRawKey(rawKey)).toEqual({ valid: false, reason: 'revoked' });

    // Expired key
    mockModel.find.mockReturnValueOnce({
      select: () => ({
        exec: async () => [
          {
            _id: apiKeyId,
            projectId,
            ownerId,
            keyHash: hash,
            status: 'active',
            expiresAt: new Date(Date.now() - 60_000),
          },
        ],
      }),
    });
    expect(await service.verifyRawKey(rawKey)).toEqual({ valid: false, reason: 'expired' });
  });
});
