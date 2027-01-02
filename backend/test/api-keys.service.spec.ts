import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { ApiKeysService } from '../src/modules/api-keys/api-keys.service.js';
import { ApiKey } from '../src/modules/api-keys/schemas/api-key.schema.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';

describe('ApiKeysService', () => {
  let service: ApiKeysService;
  let projectsService: jest.Mocked<ProjectsService>;

  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectId = new Types.ObjectId();
  const keyId = new Types.ObjectId();

  let lastSavedDoc: Record<string, unknown> | null = null;

  const mockApiKeyModel = Object.assign(
    jest.fn((payload: Record<string, unknown>) => {
      const doc = {
        _id: keyId,
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
        save: jest.fn(async function (this: Record<string, unknown>) {
          lastSavedDoc = this;
          return this;
        }),
      };
      return doc;
    }),
    {
      find: jest.fn<() => unknown>(),
      findOne: jest.fn<() => unknown>(),
      updateOne: jest.fn<() => unknown>(),
    },
  );

  beforeEach(async () => {
    jest.clearAllMocks();
    lastSavedDoc = null;

    const moduleRef = await Test.createTestingModule({
      providers: [
        ApiKeysService,
        { provide: getModelToken(ApiKey.name), useValue: mockApiKeyModel },
        {
          provide: ProjectsService,
          useValue: {
            assertOwnedProject: jest.fn(),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(ApiKeysService);
    projectsService = moduleRef.get(ProjectsService);
  });

  it('generates a secure API key, returns secret once, and stores only Argon2id hash', async () => {
    projectsService.assertOwnedProject.mockResolvedValue({
      _id: projectId,
      ownerId: new Types.ObjectId(ownerA),
      status: 'active',
    } as never);

    const created = await service.generate(ownerA, projectId.toString(), {
      name: 'Production Server',
    });

    expect(created.secretKey).toMatch(/^gr_[0-9a-f]{8}_/);
    expect(created.apiKey.maskedKey).not.toBe(created.secretKey);
    expect(lastSavedDoc).not.toBeNull();
    expect(String(lastSavedDoc?.keyHash)).toMatch(/^\$argon2id\$/);
    expect(lastSavedDoc?.keyHash).not.toBe(created.secretKey);
    expect((created.apiKey as unknown as Record<string, unknown>).keyHash).toBeUndefined();
  });

  it('blocks generating keys on an archived project', async () => {
    projectsService.assertOwnedProject.mockResolvedValue({
      _id: projectId,
      ownerId: new Types.ObjectId(ownerA),
      status: 'archived',
    } as never);

    await expect(
      service.generate(ownerA, projectId.toString(), { name: 'Should fail' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists only masked keys and enforces owner checks', async () => {
    projectsService.assertOwnedProject.mockImplementation(async (owner) => {
      if (owner !== ownerA) throw new NotFoundException('Project not found.');
      return { _id: projectId, status: 'active' } as never;
    });

    mockApiKeyModel.find.mockReturnValue({
      sort: () => ({
        exec: async () => [
          {
            _id: keyId,
            projectId,
            ownerId: new Types.ObjectId(ownerA),
            name: 'Server Key',
            prefix: 'gr_abcd1234',
            lastFour: '9z1x',
            status: 'active',
            lastUsedAt: null,
            revokedAt: null,
            createdAt: new Date(),
          },
        ],
      }),
    });

    const list = await service.list(ownerA, projectId.toString());
    expect(list).toHaveLength(1);
    expect(list[0].maskedKey).toBe('gr_abcd1234••••9z1x');
    expect((list[0] as unknown as Record<string, unknown>).keyHash).toBeUndefined();

    await expect(service.list(ownerB, projectId.toString())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('revokes an API key immediately', async () => {
    projectsService.assertOwnedProject.mockResolvedValue({
      _id: projectId,
      status: 'active',
    } as never);

    const activeDoc = {
      _id: keyId,
      projectId,
      ownerId: new Types.ObjectId(ownerA),
      name: 'Server Key',
      prefix: 'gr_abcd1234',
      lastFour: '9z1x',
      status: 'active',
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(),
      save: jest.fn(async function (this: unknown) {
        return this;
      }),
    };

    mockApiKeyModel.findOne.mockReturnValue({
      exec: async () => activeDoc,
    });

    const revoked = await service.revoke(ownerA, projectId.toString(), keyId.toString());
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).toBeTruthy();
    expect(activeDoc.save).toHaveBeenCalled();
  });

  it('persists explicit environment and preserves it on rotation; leaves unspecified legacy keys null', async () => {
    projectsService.assertOwnedProject.mockResolvedValue({
      _id: projectId,
      ownerId: new Types.ObjectId(ownerA),
      status: 'active',
    } as never);

    const stagingCreated = await service.generate(ownerA, projectId.toString(), {
      name: 'Staging Key',
      environment: 'staging',
    });
    expect(stagingCreated.apiKey.environment).toBe('staging');
    expect(lastSavedDoc?.environment).toBe('staging');

    const legacyCreated = await service.generate(ownerA, projectId.toString(), {
      name: 'Legacy Unscoped Key',
    });
    expect(legacyCreated.apiKey.environment).toBeNull();
    expect(lastSavedDoc?.environment).toBeNull();

    const existingStaging = {
      _id: keyId,
      projectId,
      ownerId: new Types.ObjectId(ownerA),
      name: 'Staging Key',
      environment: 'staging',
      prefix: 'gr_abcd1234',
      lastFour: '9z1x',
      status: 'active',
      lastUsedAt: null,
      revokedAt: null,
      createdAt: new Date(),
      save: jest.fn(async function (this: unknown) {
        return this;
      }),
    };
    mockApiKeyModel.findOne.mockReturnValue({ exec: async () => existingStaging });
    const rotated = await service.rotate(ownerA, projectId.toString(), keyId.toString());
    expect(rotated.revokedKey.environment).toBe('staging');
    expect(rotated.newKey.apiKey.environment).toBe('staging');
  });
});
