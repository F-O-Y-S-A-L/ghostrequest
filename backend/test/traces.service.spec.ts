import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Span } from '../src/modules/telemetry/schemas/span.schema.js';
import { Trace } from '../src/modules/telemetry/schemas/trace.schema.js';
import { TracesService } from '../src/modules/traces/traces.service.js';

describe('TracesService', () => {
  const ownerA = new Types.ObjectId().toString();
  const ownerB = new Types.ObjectId().toString();
  const projectAId = new Types.ObjectId();

  const traceDoc = {
    _id: new Types.ObjectId(),
    traceId: 'tr_billing_001',
    projectId: projectAId,
    serviceName: 'billing-api',
    environment: 'production',
    operationName: 'POST /v1/invoices/finalize',
    startedAt: new Date('2026-12-22T12:00:00.000Z'),
    completedAt: new Date('2026-12-22T12:00:00.245Z'),
    duration: 245,
    status: 'error',
    eventCount: 2,
    errorCount: 1,
    createdAt: new Date('2026-12-22T12:00:01.000Z'),
  };

  const spanDocs = [
    {
      _id: new Types.ObjectId(),
      schemaVersion: '1.0',
      eventId: 'evt_1',
      traceId: 'tr_billing_001',
      spanId: 'sp_root',
      parentSpanId: null,
      projectId: projectAId,
      serviceName: 'billing-api',
      environment: 'production',
      eventType: 'http.request',
      operationName: 'POST /v1/invoices/finalize',
      startedAt: new Date('2026-12-22T12:00:00.000Z'),
      completedAt: new Date('2026-12-22T12:00:00.245Z'),
      duration: 245,
      status: 'error',
      request: { method: 'POST', route: '/v1/invoices/finalize', url: '/v1/invoices/finalize' },
      response: { statusCode: 500, duration: 245, outcome: 'server_error' },
      error: { name: 'QueryTimeoutError', message: 'Pool timeout' },
      metadata: null,
    },
    {
      _id: new Types.ObjectId(),
      schemaVersion: '1.0',
      eventId: 'evt_2',
      traceId: 'tr_billing_001',
      spanId: 'sp_db',
      parentSpanId: 'sp_root',
      projectId: projectAId,
      serviceName: 'billing-api',
      environment: 'production',
      eventType: 'db.query',
      operationName: 'postgres.update invoice_ledger',
      startedAt: new Date('2026-12-22T12:00:00.050Z'),
      completedAt: new Date('2026-12-22T12:00:00.240Z'),
      duration: 190,
      status: 'error',
      request: null,
      response: null,
      error: { name: 'QueryTimeoutError', message: 'Pool timeout' },
      metadata: { table: 'invoice_ledger' },
    },
  ];

  const traceModel = {
    find: jest.fn<
      (filter: Record<string, unknown>) => {
        sort: () => {
          skip: () => {
            limit: () => {
              exec: () => Promise<Array<typeof traceDoc>>;
            };
          };
        };
      }
    >(),
    findOne: jest.fn<() => { exec: () => Promise<typeof traceDoc | null> }>(),
    countDocuments: jest.fn<() => { exec: () => Promise<number> }>(),
  };
  const spanModel = {
    find: jest.fn(),
  };
  const projectsService = {
    assertOwnedProject: jest.fn<
      (
        owner: string,
        projId: string,
      ) => Promise<{ _id: Types.ObjectId; ownerId: Types.ObjectId; status: string }>
    >(),
  };

  let service: TracesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    projectsService.assertOwnedProject.mockImplementation(async (owner, projId) => {
      if (owner === ownerA && projId === projectAId.toString()) {
        return { _id: projectAId, ownerId: new Types.ObjectId(ownerA), status: 'active' };
      }
      throw new NotFoundException('Project not found.');
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        TracesService,
        { provide: getModelToken(Trace.name), useValue: traceModel },
        { provide: getModelToken(Span.name), useValue: spanModel },
        { provide: ProjectsService, useValue: projectsService },
      ],
    }).compile();

    service = moduleRef.get(TracesService);
  });

  it('enforces strict project ownership isolation for trace queries', async () => {
    await expect(
      service.list(ownerB, {
        projectId: projectAId.toString(),
        page: 1,
        limit: 20,
        sortBy: 'startedAt',
        sortOrder: 'desc',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.getTraceDetail(ownerB, projectAId.toString(), 'tr_billing_001'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('paginates and filters traces safely by status, environment, duration, and search', async () => {
    traceModel.find.mockReturnValue({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            exec: async () => [traceDoc],
          }),
        }),
      }),
    });
    traceModel.countDocuments.mockReturnValue({ exec: async () => 1 });

    const res = await service.list(ownerA, {
      projectId: projectAId.toString(),
      page: 1,
      limit: 10,
      status: 'error',
      environment: 'PRODUCTION',
      serviceName: 'billing-api',
      minDuration: 100,
      maxDuration: 500,
      search: 'invoices',
      sortBy: 'duration',
      sortOrder: 'desc',
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].traceId).toBe('tr_billing_001');
    expect(res.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });

    const appliedFilter = traceModel.find.mock.calls[0][0];
    expect(String(appliedFilter.projectId)).toBe(projectAId.toString());
    expect(appliedFilter.environment).toBe('production');
    expect(appliedFilter.duration).toEqual({ $gte: 100, $lte: 500 });
  });

  it('retrieves trace detail with chronological spans', async () => {
    traceModel.findOne.mockReturnValue({ exec: async () => traceDoc });
    const sortMock = jest.fn().mockReturnValue({ exec: async () => spanDocs });
    spanModel.find.mockReturnValue({ sort: sortMock });

    const detail = await service.getTraceDetail(
      ownerA,
      projectAId.toString(),
      'tr_billing_001',
    );

    expect(detail.trace.traceId).toBe('tr_billing_001');
    expect(detail.spans).toHaveLength(2);
    expect(detail.spans[0].spanId).toBe('sp_root');
    expect(detail.spans[1].spanId).toBe('sp_db');
    expect(sortMock).toHaveBeenCalledWith({ startedAt: 1, _id: 1 });
  });

  it('returns 404 when trace does not exist in project', async () => {
    traceModel.findOne.mockReturnValue({ exec: async () => null });
    await expect(
      service.getTraceSpans(ownerA, projectAId.toString(), 'tr_missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
