import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { ParseObjectIdPipe } from '../src/modules/common/pipes/parse-object-id.pipe.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Project } from '../src/modules/projects/schemas/project.schema.js';

describe('ProjectsService', () => {
  let service: ProjectsService;

  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectAId = new Types.ObjectId();

  const storedProject = {
    _id: projectAId,
    name: 'Billing API',
    slug: 'billing-api-abcd',
    description: 'Invoices service',
    ownerId: new Types.ObjectId(ownerA),
    status: 'active',
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    save: jest.fn(async function (this: unknown) {
      return this;
    }),
  };

  const mockProjectModel = Object.assign(
    jest.fn((payload: Record<string, unknown>) => ({
      _id: new Types.ObjectId(),
      ...payload,
      createdAt: new Date(),
      updatedAt: new Date(),
      save: jest.fn(async function (this: unknown) {
        return this;
      }),
    })),
    {
      findOne: jest.fn<
        (filter: { ownerId: Types.ObjectId; _id: Types.ObjectId }) => {
          exec: () => Promise<typeof storedProject | null>;
        }
      >(),
      find: jest.fn(),
      countDocuments: jest.fn(),
    },
  );

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: getModelToken(Project.name), useValue: mockProjectModel },
      ],
    }).compile();

    service = moduleRef.get(ProjectsService);
  });

  it('creates a project owned by the authenticated user', async () => {
    const created = await service.create(ownerA, {
      name: 'Orders Service',
      description: 'Order processing',
    });

    expect(created.ownerId).toBe(ownerA);
    expect(created.status).toBe('active');
    expect(created.name).toBe('Orders Service');
  });

  it('blocks user B from viewing, updating, or archiving user A project', async () => {
    mockProjectModel.findOne.mockImplementation((filter) => ({
      exec: async () =>
        filter.ownerId.toString() === ownerA &&
        filter._id.toString() === projectAId.toString()
          ? storedProject
          : null,
    }));

    const owned = await service.findOne(ownerA, projectAId.toString());
    expect(owned.id).toBe(projectAId.toString());

    await expect(service.findOne(ownerB, projectAId.toString())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.update(ownerB, projectAId.toString(), { name: 'Hijacked' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.archive(ownerB, projectAId.toString())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('archives instead of permanently deleting', async () => {
    mockProjectModel.findOne.mockReturnValue({
      exec: async () => ({ ...storedProject, status: 'active', archivedAt: null, save: jest.fn() }),
    });

    const archived = await service.archive(ownerA, projectAId.toString());
    expect(archived.status).toBe('archived');
    expect(archived.archivedAt).toBeTruthy();
  });

  it('ParseObjectIdPipe rejects invalid IDs', () => {
    const pipe = new ParseObjectIdPipe();
    expect(() => pipe.transform('not-an-object-id')).toThrow(BadRequestException);
    expect(pipe.transform(projectAId.toString())).toBe(projectAId.toString());
  });
});
