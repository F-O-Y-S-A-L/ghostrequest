import { describe, expect, it, jest } from '@jest/globals';
import {
  BadGatewayException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { AiInvestigationService } from '../src/modules/ai-investigation/ai-investigation.service.js';
import {
  buildChronologicalTimeline,
  computeRelatedIssues,
  enforceTokenBudget,
  evaluateFixVerification,
  normalizeInvestigationResult,
  parseStackFrames,
  redactForAi,
  redactObjectForAi,
} from '../src/modules/ai-investigation/investigation-evidence.util.js';
import {
  type AiProvider,
  AiProviderError,
} from '../src/modules/ai-investigation/providers/ai-provider.interface.js';
import {
  GeminiAiProvider,
  type GeminiInteractionClient,
} from '../src/modules/ai-investigation/providers/gemini-ai.provider.js';

function makeConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  const app = {
    aiProvider: 'gemini',
    aiModel: 'gemini-helium',
    geminiApiKey: 'test-key-123',
    aiRequestTimeoutMs: 5_000,
    aiMaxRetries: 2,
    aiMaxInputChars: 24_000,
    aiThinkingLevel: 'medium' as const,
    defaultSlowTraceThresholdMs: 500,
    ...overrides,
  };
  return {
    getOrThrow: () => app,
    get: () => app,
  } as unknown as ConfigService;
}

describe('Phase 4 — Evidence sanitization, correlation, budget & verification utilities', () => {
  it('redacts credentials, tokens, API keys, DB URIs, auth headers, cookies, AWS keys, and emails', () => {
    const sample = [
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk',
      'Cookie: session=abc123def456',
      'password=superSecretPassword!',
      'api_key=sk_live_1234567890abcdef',
      'mongodb+srv://admin:dbPass99@cluster0.example.mongodb.net/prod',
      'AWS key AKIAIOSFODNN7EXAMPLE',
      'user email alice.smith@example.com failed checkout',
    ].join('\n');

    const { text, redactedCount } = redactForAi(sample, 4096);
    expect(redactedCount).toBeGreaterThanOrEqual(5);
    expect(text).not.toContain('superSecretPassword!');
    expect(text).not.toContain('dbPass99');
    expect(text).not.toContain('sk_live_1234567890abcdef');
    expect(text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(text).not.toContain('alice.smith@example.com');
    expect(text).not.toContain('abc123def456');
    expect(text).toContain('[REDACTED_EMAIL]');
    expect(text).toContain('[REDACTED_AWS_KEY]');
    expect(text).toContain('[REDACTED]');
  });

  it('redacts sensitive object keys and emails in nested metadata', () => {
    const { value, redactedCount } = redactObjectForAi({
      route: '/api/login',
      userEmail: 'dev@company.com',
      headers: { authorization: 'Bearer secret123' },
      nested: { clientIp: '10.0.0.1', count: 3 },
    });
    expect(redactedCount).toBeGreaterThanOrEqual(3);
    expect(value?.userEmail).toBe('[REDACTED]');
    expect(value?.headers).toBe('[REDACTED]');
    expect((value?.nested as Record<string, unknown>)?.clientIp).toBe('[REDACTED]');
    expect((value?.nested as Record<string, unknown>)?.count).toBe(3);
  });

  it('parses real stack frames only and marks node_modules frames internal', () => {
    const stack = [
      'Error: Connection timeout',
      '    at CheckoutService.charge (src/services/checkout.service.ts:84:15)',
      '    at async Object.handle (/app/node_modules/express/lib/router.js:12:4)',
    ].join('\n');

    const frames = parseStackFrames(stack);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatchObject({
      fn: 'CheckoutService.charge',
      file: 'src/services/checkout.service.ts',
      line: 84,
      column: 15,
      isInternal: false,
    });
    expect(frames[1].isInternal).toBe(true);
  });

  it('strips fabricated code-context files when user source code is unavailable', () => {
    const realFrames = parseStackFrames(
      'Error: boom\n    at pay (src/payments.ts:10:2)',
    );
    const normalized = normalizeInvestigationResult(
      {
        executiveSummary: 'Payment failed.',
        whatHappened: 'Timeout occurred.',
        errorExplanation: 'Remote host did not answer.',
        stackTraceExplanation: 'Failed inside pay.',
        confirmedFacts: ['Timeout after 5000ms'],
        rootCauseHypotheses: [
          {
            title: 'Downstream gateway stall',
            explanation: 'Gateway slowed down.',
            whyItHappened: 'Unknown load spike.',
            whereItHappened: 'src/payments.ts:10',
            confidence: 'medium',
            supportingEvidence: ['HTTP 504 span'],
            uncertainties: ['No upstream metrics'],
          },
        ],
        affectedServices: ['payments'],
        affectedEndpoints: ['/v1/pay'],
        affectedDependencies: ['stripe-api'],
        codeContextAnalysis: {
          available: true,
          summary: 'Checked files.',
          frames: [
            { file: 'src/payments.ts', line: 10, column: 2, fn: 'pay', observation: 'Real frame' },
            { file: 'src/fake-invented-file.ts', line: 99, column: 1, fn: 'ghost', observation: 'Hallucinated' },
          ],
          suspiciousPatterns: ['Missing timeout'],
        },
        suggestedFixes: [
          {
            title: 'Add timeout',
            description: 'Set explicit timeout.',
            rationale: 'Prevents hung sockets.',
            codeExample: null,
            language: null,
            riskLevel: 'low',
          },
        ],
        impact: { technical: '5xx responses', business: 'Failed checkouts' },
        verificationSteps: ['Check error rate'],
        missingEvidence: ['Upstream gateway latency'],
      },
      realFrames,
      false,
    );

    expect(normalized.codeContextAnalysis.frames).toHaveLength(1);
    expect(normalized.codeContextAnalysis.frames[0].file).toBe('src/payments.ts');
  });

  it('builds a chronological timeline highlighting contributing events', () => {
    const res = buildChronologicalTimeline({
      issue: {
        firstSeenAt: '2026-12-01T10:00:00.000Z',
        lastSeenAt: '2026-12-01T10:05:00.000Z',
        deploymentCorrelation: {
          deploymentId: 'dep-42',
          version: '2.1.0',
          deployedAt: '2026-12-01T09:58:00.000Z',
          evidence: 'Deployed 2 minutes before error spike',
        },
      },
      traces: [
        {
          traceId: 'tr-1',
          serviceName: 'api',
          operationName: '/checkout',
          httpMethod: 'POST',
          statusCode: 500,
          duration: 1200,
          status: 'error',
          errorCount: 1,
          startedAt: '2026-12-01T10:00:05.000Z',
        },
      ],
      spans: [
        {
          traceId: 'tr-1',
          serviceName: 'api',
          eventType: 'db.query',
          operationName: 'SELECT orders',
          duration: 950,
          status: 'error',
          startedAt: '2026-12-01T10:00:06.000Z',
          error: { name: 'DbTimeout', message: 'Query timed out' },
        },
      ],
      errorGroups: [
        {
          id: 'eg-1',
          name: 'DbTimeout',
          message: 'Query timed out',
          operationName: '/checkout',
          statusCode: 500,
          firstSeenAt: '2026-12-01T10:00:07.000Z',
          lastSeenAt: '2026-12-01T10:05:00.000Z',
          occurrenceCount: 4,
        },
      ],
      logs: [
        {
          timestamp: '2026-12-01T10:00:08.000Z',
          level: 'error',
          serviceName: 'api',
          message: 'DB pool exhausted for alice@example.com',
          traceId: 'tr-1',
        },
      ],
    });

    expect(res.events.map((e) => e.kind)).toEqual(['deployment', 'trace', 'db', 'error', 'log']);
    expect(res.events.every((e) => e.contributing)).toBe(true);
    expect(res.redactedCount).toBeGreaterThanOrEqual(1);
    expect(res.events[4].detail).not.toContain('alice@example.com');
  });

  it('finds related historical issues with resolution notes and excludes unrelated issues', () => {
    const related = computeRelatedIssues(
      {
        id: 'iss-1',
        fingerprint: 'fp_checkout_db_1234',
        title: 'DB timeout on POST /checkout',
        category: 'database_error',
        severity: 'high',
        status: 'open',
        serviceName: 'orders-api',
        endpoint: '/checkout',
        affectedServices: ['orders-api'],
        linkedErrorGroupIds: ['eg-100'],
        stackFiles: ['src/orders/repo.ts'],
      },
      [
        {
          id: 'iss-2',
          fingerprint: 'fp_checkout_db_9999',
          title: 'Prior DB timeout on POST /checkout',
          category: 'database_error',
          severity: 'high',
          status: 'resolved',
          serviceName: 'orders-api',
          endpoint: '/checkout',
          affectedServices: ['orders-api'],
          linkedErrorGroupIds: ['eg-100'],
          stackFiles: ['src/orders/repo.ts'],
          statusHistory: [
            {
              toStatus: 'resolved',
              reason: 'Added composite index on orders.userId',
              changedAt: '2026-11-20T00:00:00.000Z',
            },
          ],
        },
        {
          id: 'iss-3',
          fingerprint: 'fp_email_bounce_xyz',
          title: 'SMTP soft bounce',
          category: 'external_api_error',
          severity: 'low',
          status: 'open',
          serviceName: 'mailer',
          endpoint: '/send',
          affectedServices: ['mailer'],
          linkedErrorGroupIds: ['eg-999'],
          stackFiles: ['src/mailer.ts'],
        },
      ],
    );

    expect(related).toHaveLength(1);
    expect(related[0].issueId).toBe('iss-2');
    expect(related[0].resolutionNote).toBe('Added composite index on orders.userId');
  });

  it('enforces strict character/token budget by trimming lower-priority evidence', () => {
    const longMsg = 'x'.repeat(300);
    const { charsUsed, truncated } = enforceTokenBudget(
      {
        issue: { id: '1', title: 'Test issue' },
        errorGroups: [{ name: 'Err', message: 'boom' }],
        traces: Array.from({ length: 10 }, (_, i) => ({ traceId: `t-${i}`, note: longMsg })),
        spans: Array.from({ length: 15 }, (_, i) => ({ spanId: `s-${i}`, note: longMsg })),
        logs: Array.from({ length: 20 }, (_, i) => ({ message: `${i}-${longMsg}` })),
        timeline: [],
        relatedIssues: [],
        stackFrames: [],
        userProvidedCodeContext: null,
      },
      2_500,
    );

    expect(truncated).toBe(true);
    expect(charsUsed).toBeLessThanOrEqual(2_500);
  });

  it('evaluates fix verification accurately across improved, persisting, regressed, and insufficient_data', () => {
    const ref = new Date('2026-12-01T12:00:00.000Z');
    const baseWindow = (overrides: Record<string, unknown>) => ({
      windowStart: '2026-12-01T11:00:00.000Z',
      windowEnd: '2026-12-01T12:00:00.000Z',
      traceCount: 50,
      errorTraceCount: 10,
      errorOccurrenceCount: 10,
      errorRatePercent: 20,
      avgLatencyMs: 300,
      p95LatencyMs: 600,
      ...overrides,
    });

    expect(
      evaluateFixVerification({
        referenceTimestamp: ref,
        windowMinutes: 60,
        before: baseWindow({ traceCount: 1, errorOccurrenceCount: 1 }),
        after: baseWindow({ traceCount: 1, errorOccurrenceCount: 0, errorRatePercent: 0 }),
      }).verdict,
    ).toBe('insufficient_data');

    expect(
      evaluateFixVerification({
        referenceTimestamp: ref,
        windowMinutes: 60,
        before: baseWindow({}),
        after: baseWindow({ errorTraceCount: 0, errorOccurrenceCount: 0, errorRatePercent: 0, avgLatencyMs: 120 }),
      }).verdict,
    ).toBe('improved');

    expect(
      evaluateFixVerification({
        referenceTimestamp: ref,
        windowMinutes: 60,
        before: baseWindow({}),
        after: baseWindow({ errorTraceCount: 9, errorOccurrenceCount: 9, errorRatePercent: 18 }),
      }).verdict,
    ).toBe('persisting');

    expect(
      evaluateFixVerification({
        referenceTimestamp: ref,
        windowMinutes: 60,
        before: baseWindow({}),
        after: baseWindow({ errorTraceCount: 25, errorOccurrenceCount: 25, errorRatePercent: 50 }),
      }).verdict,
    ).toBe('regressed');
  });
});

describe('Phase 4 — GeminiAiProvider retries, schema params & honest error handling', () => {
  it('calls interactions.create with store:false, response_format and reads output_text', async () => {
    const createMock = jest.fn(async (_params: Record<string, unknown>) => ({
      output_text: JSON.stringify({ ok: true, executiveSummary: 'Done' }),
      usage: { input_tokens: 120, output_tokens: 45 },
    }));
    const provider = new GeminiAiProvider(
      makeConfigService(),
      { interactions: { create: createMock } } as unknown as GeminiInteractionClient,
      1,
    );

    const res = await provider.generateStructured<{ ok: boolean }>({
      systemInstruction: 'System rule',
      input: '{"issue":"test"}',
      responseSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
    });

    expect(res.data.ok).toBe(true);
    expect(res.inputTokensEstimate).toBe(120);
    expect(res.outputTokensEstimate).toBe(45);
    expect(res.attempts).toBe(1);
    const callArg = createMock.mock.calls[0][0];
    expect(callArg.store).toBe(false);
    expect(callArg.model).toBe('gemini-helium');
    expect(callArg.response_format).toMatchObject({
      type: 'text',
      mime_type: 'application/json',
    });
  });

  it('retries transient 429 rate-limit responses and succeeds', async () => {
    let calls = 0;
    const createMock = jest.fn(async () => {
      calls += 1;
      if (calls === 1) {
        const err = new Error('Resource exhausted: rate limit') as Error & { status?: number };
        err.status = 429;
        throw err;
      }
      return { output_text: JSON.stringify({ recovered: true }) };
    });

    const provider = new GeminiAiProvider(
      makeConfigService({ aiMaxRetries: 2 }),
      { interactions: { create: createMock } } as unknown as GeminiInteractionClient,
      1,
    );

    const res = await provider.generateStructured<{ recovered: boolean }>({
      systemInstruction: 'sys',
      input: '{}',
      responseSchema: { type: 'object' },
    });

    expect(res.data.recovered).toBe(true);
    expect(res.attempts).toBe(2);
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it('fails explicitly without retries on missing API key (no mock fallback)', async () => {
    const provider = new GeminiAiProvider(makeConfigService({ geminiApiKey: undefined }));
    expect(provider.isConfigured()).toBe(false);

    await expect(
      provider.generateStructured({
        systemInstruction: 'sys',
        input: '{}',
        responseSchema: { type: 'object' },
      }),
    ).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED', retryable: false, httpStatus: 503 });
  });

  it('fails explicitly without retrying on 403 authentication error', async () => {
    const createMock = jest.fn(async () => {
      const err = new Error('API key not valid') as Error & { status?: number };
      err.status = 403;
      throw err;
    });
    const provider = new GeminiAiProvider(
      makeConfigService({ aiMaxRetries: 2 }),
      { interactions: { create: createMock } } as unknown as GeminiInteractionClient,
      1,
    );

    await expect(
      provider.generateStructured({
        systemInstruction: 'sys',
        input: '{}',
        responseSchema: { type: 'object' },
      }),
    ).rejects.toMatchObject({ code: 'AI_AUTH_OR_CONFIG_ERROR', retryable: false });
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});

describe('Phase 4 — AiInvestigationService caching, concurrency locks, retries & isolation', () => {
  function createHarness(aiProvider: AiProvider) {
    const projectId = new Types.ObjectId();
    const issueId = new Types.ObjectId();
    const ownerId = new Types.ObjectId().toString();
    const now = new Date('2026-12-01T12:00:00.000Z');

    const docs: Array<Record<string, unknown>> = [];

    const makeDoc = (raw: Record<string, unknown>) => ({
      ...raw,
      toJSON() {
        const copy = { ...this } as Record<string, unknown>;
        copy.id = String(raw._id);
        copy.projectId = String(raw.projectId);
        copy.issueId = String(raw.issueId);
        delete copy._id;
        delete copy.lockOwner;
        delete copy.lockExpiresAt;
        delete copy.toJSON;
        return copy;
      },
    });

    const queryOf = <T,>(result: T) => {
      const q = {
        sort: () => q,
        limit: () => q,
        select: () => q,
        lean: () => q,
        exec: async () => result,
      };
      return q;
    };

    const investigationModel = {
      findOne: jest.fn((filter: Record<string, unknown>) => {
        const found = docs.find((d) => {
          if (filter._id && String(d._id) !== String(filter._id)) return false;
          if (filter.projectId && String(d.projectId) !== String(filter.projectId)) return false;
          if (filter.issueId && String(d.issueId) !== String(filter.issueId)) return false;
          if (filter.status && d.status !== filter.status) return false;
          if (filter.evidenceHash && d.evidenceHash !== filter.evidenceHash) return false;
          if (filter.lockExpiresAt && typeof filter.lockExpiresAt === 'object') {
            const gt = (filter.lockExpiresAt as { $gt?: Date }).$gt;
            if (gt && (!d.lockExpiresAt || (d.lockExpiresAt as Date) <= gt)) return false;
          }
          return true;
        });
        return queryOf(found ? makeDoc(found) : null);
      }),
      find: jest.fn(() => queryOf(docs.map((d) => makeDoc(d)))),
      create: jest.fn(async (payload: Record<string, unknown>) => {
        const doc = { _id: new Types.ObjectId(), createdAt: now, updatedAt: now, ...payload };
        docs.unshift(doc);
        return makeDoc(doc);
      }),
      findOneAndUpdate: jest.fn(
        (filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $inc?: Record<string, number> }) => {
          const found = docs.find((d) => {
            if (filter._id && String(d._id) !== String(filter._id)) return false;
            if (filter.lockOwner && d.lockOwner !== filter.lockOwner) return false;
            if (filter.status && d.status !== filter.status) return false;
            return true;
          });
          if (!found) return queryOf(null);
          if (update.$set) Object.assign(found, update.$set);
          if (update.$inc) {
            for (const [k, v] of Object.entries(update.$inc)) {
              found[k] = Number(found[k] ?? 0) + v;
            }
          }
          return queryOf(makeDoc(found));
        },
      ),
      updateMany: jest.fn(() => queryOf({ modifiedCount: 0 })),
    };

    const issueDoc = {
      _id: issueId,
      projectId,
      fingerprint: 'fp_test_1',
      issueType: 'error',
      category: 'database_error',
      severity: 'high',
      status: 'open',
      title: 'Mongo timeout on /orders',
      summary: 'Repeated database timeouts.',
      environment: 'production',
      serviceName: 'orders-api',
      endpoint: '/orders',
      affectedServices: ['orders-api'],
      occurrenceCount: 5,
      firstSeenAt: new Date('2026-12-01T11:50:00.000Z'),
      lastSeenAt: now,
      linkedErrorGroupIds: [],
      sampleTraceIds: [],
      deploymentCorrelation: null,
      evidence: { reason: 'Spike detected', sampleCount: 5 },
    };

    const issueModel = {
      findOne: jest.fn((filter: Record<string, unknown>) => {
        if (String(filter.projectId) === String(projectId) && String(filter._id) === String(issueId)) {
          return queryOf(issueDoc);
        }
        return queryOf(null);
      }),
      find: jest.fn(() => queryOf([])),
    };

    const emptyModel = { find: jest.fn(() => queryOf([])), countDocuments: jest.fn(() => queryOf(0)) };
    const projectsService = {
      assertOwnedProject: jest.fn(async (reqOwner: string, reqProj: string) => {
        if (reqOwner !== ownerId || reqProj !== String(projectId)) {
          throw new NotFoundException('Project not found.');
        }
        return { _id: projectId };
      }),
    };

    const service = new AiInvestigationService(
      investigationModel as never,
      issueModel as never,
      emptyModel as never,
      emptyModel as never,
      emptyModel as never,
      emptyModel as never,
      emptyModel as never,
      projectsService as never,
      makeConfigService(),
      aiProvider,
    );

    return {
      service,
      docs,
      ownerId,
      projectId: String(projectId),
      issueId: String(issueId),
    };
  }

  const fakeResult = {
    executiveSummary: 'DB timeout caused 5xx spike.',
    whatHappened: 'Queries hung.',
    errorExplanation: 'Pool exhausted.',
    stackTraceExplanation: 'No stack trace captured.',
    confirmedFacts: ['5 occurrences observed'],
    rootCauseHypotheses: [
      {
        title: 'Slow unindexed query',
        explanation: 'Pool saturated.',
        whyItHappened: 'Full collection scan.',
        whereItHappened: 'orders-api /orders',
        confidence: 'medium',
        supportingEvidence: ['Issue evidence'],
        uncertainties: ['No query explain plan attached'],
      },
    ],
    affectedServices: ['orders-api'],
    affectedEndpoints: ['/orders'],
    affectedDependencies: ['mongodb'],
    codeContextAnalysis: {
      available: false,
      summary: 'No code context available.',
      frames: [],
      suspiciousPatterns: [],
    },
    suggestedFixes: [],
    impact: { technical: '5xx errors', business: 'Delayed orders' },
    verificationSteps: ['Monitor p95 latency'],
    missingEvidence: ['DB query plan'],
  };

  it('persists completed investigation, reuses cache on identical evidence, and forces refresh when requested', async () => {
    const aiProvider: AiProvider = {
      providerName: 'gemini',
      defaultModel: 'gemini-helium',
      isConfigured: () => true,
      generateStructured: jest.fn(async () => ({
        data: fakeResult,
        rawText: JSON.stringify(fakeResult),
        provider: 'gemini',
        model: 'gemini-helium',
        inputTokensEstimate: 200,
        outputTokensEstimate: 150,
        durationMs: 320,
        attempts: 1,
      })) as AiProvider['generateStructured'],
    };

    const h = createHarness(aiProvider);
    const first = await h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId);
    expect(first.status).toBe('completed');
    expect(first.cacheHit).toBe(false);
    expect(aiProvider.generateStructured).toHaveBeenCalledTimes(1);

    const second = await h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId);
    expect(second.cacheHit).toBe(true);
    expect(aiProvider.generateStructured).toHaveBeenCalledTimes(1);

    const forced = await h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId, { force: true });
    expect(forced.cacheHit).toBe(false);
    expect(aiProvider.generateStructured).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate concurrent investigations when an active lock exists', async () => {
    const aiProvider: AiProvider = {
      providerName: 'gemini',
      defaultModel: 'gemini-helium',
      isConfigured: () => true,
      generateStructured: jest.fn() as AiProvider['generateStructured'],
    };
    const h = createHarness(aiProvider);
    h.docs.push({
      _id: new Types.ObjectId(),
      projectId: new Types.ObjectId(h.projectId),
      issueId: new Types.ObjectId(h.issueId),
      status: 'processing',
      lockExpiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('records failed status honestly on provider errors and succeeds on retry', async () => {
    let fail = true;
    const aiProvider: AiProvider = {
      providerName: 'gemini',
      defaultModel: 'gemini-helium',
      isConfigured: () => true,
      generateStructured: jest.fn(async () => {
        if (fail) {
          throw new AiProviderError('AI_UPSTREAM_ERROR', 'Upstream timeout', true, 502);
        }
        return {
          data: fakeResult,
          rawText: JSON.stringify(fakeResult),
          provider: 'gemini',
          model: 'gemini-helium',
          inputTokensEstimate: 180,
          outputTokensEstimate: 140,
          durationMs: 250,
          attempts: 1,
        };
      }) as AiProvider['generateStructured'],
    };

    const h = createHarness(aiProvider);
    await expect(
      h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(h.docs[0].status).toBe('failed');
    expect(h.docs[0].result).toBeNull();
    expect((h.docs[0].error as { code: string }).code).toBe('AI_UPSTREAM_ERROR');

    fail = false;
    const retried = await h.service.retryInvestigation(
      h.ownerId,
      h.projectId,
      h.issueId,
      String(h.docs[0]._id),
    );
    expect(retried.status).toBe('completed');
    expect(retried.result).not.toBeNull();
  });

  it('propagates ServiceUnavailableException when API key is missing and enforces ownership isolation', async () => {
    const aiProvider: AiProvider = {
      providerName: 'gemini',
      defaultModel: 'gemini-helium',
      isConfigured: () => false,
      generateStructured: jest.fn(async () => {
        throw new AiProviderError('AI_NOT_CONFIGURED', 'Missing key', false, 503);
      }) as AiProvider['generateStructured'],
    };
    const h = createHarness(aiProvider);

    await expect(
      h.service.analyzeIssue('wrong-owner-id', h.projectId, h.issueId),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      h.service.analyzeIssue(h.ownerId, h.projectId, h.issueId),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
