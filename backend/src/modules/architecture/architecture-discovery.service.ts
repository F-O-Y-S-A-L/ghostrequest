import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Types } from 'mongoose';
import { Span, type SpanDocument } from '../telemetry/schemas/span.schema.js';
import {
  type DiscoveredEdgeAggregate,
  discoverEdgesFromSpans,
  type SpanForDiscovery,
} from './architecture-intelligence.util.js';
import {
  ServiceDependency,
  type ServiceDependencyDocument,
} from './schemas/service-dependency.schema.js';

@Injectable()
export class ArchitectureDiscoveryService {
  private readonly logger = new Logger(ArchitectureDiscoveryService.name);

  constructor(
    @InjectModel(ServiceDependency.name)
    private readonly dependencyModel: Model<ServiceDependencyDocument>,
    @InjectModel(Span.name)
    private readonly spanModel: Model<SpanDocument>,
  ) {}

  private async upsertAggregatedEdges(
    projectId: Types.ObjectId,
    edges: DiscoveredEdgeAggregate[],
  ): Promise<{ upserted: number; updated: number }> {
    if (edges.length === 0) return { upserted: 0, updated: 0 };

    // Avoid overwriting origin='manual' edges; keep telemetry stats updated cleanly on discovered edges.
    const ops = edges.map((edge) => ({
      updateOne: {
        filter: {
          projectId,
          environment: edge.environment,
          sourceId: edge.sourceId,
          targetId: edge.targetId,
          origin: 'discovered' as const,
        },
        update: {
          $setOnInsert: {
            projectId,
            environment: edge.environment,
            sourceId: edge.sourceId,
            sourceName: edge.sourceName,
            sourceKind: edge.sourceKind,
            sourceNamespace: edge.sourceNamespace ?? null,
            sourceTechnology: edge.sourceTechnology ?? null,
            targetId: edge.targetId,
            targetName: edge.targetName,
            targetKind: edge.targetKind,
            targetNamespace: edge.targetNamespace ?? null,
            targetTechnology: edge.targetTechnology ?? null,
            targetCategory: edge.targetCategory ?? null,
            edgeKind: edge.edgeKind ?? 'unknown',
            messagingSystem: edge.messagingSystem ?? null,
            messagingDestination: edge.messagingDestination ?? null,
            evidence: edge.evidence ?? null,
            origin: 'discovered' as const,
            protocol: edge.protocol,
            description: null,
            enabled: true,
          },
          $min: { firstSeenAt: edge.firstSeenAt },
          $max: {
            lastSeenAt: edge.lastSeenAt,
            maxLatencyMs: edge.maxLatencyMs,
          },
          $inc: {
            callCount: edge.callCount,
            errorCount: edge.errorCount,
            timeoutCount: edge.timeoutCount,
            connectionErrorCount: edge.connectionErrorCount,
            totalLatencyMs: edge.totalLatencyMs,
          },
          $addToSet: {
            sampleTraceIds: { $each: edge.sampleTraceIds.slice(0, 10) },
          },
          ...(edge.lastErrorMessage || edge.sourceTechnology || edge.targetTechnology || edge.evidence
            ? {
                $set: {
                  ...(edge.sourceTechnology ? { sourceTechnology: edge.sourceTechnology } : {}),
                  ...(edge.targetTechnology ? { targetTechnology: edge.targetTechnology } : {}),
                  ...(edge.targetCategory ? { targetCategory: edge.targetCategory } : {}),
                  ...(edge.evidence ? { evidence: edge.evidence } : {}),
                  ...(edge.lastErrorMessage
                    ? {
                        lastErrorMessage: edge.lastErrorMessage,
                        lastErrorAt: edge.lastErrorAt ?? edge.lastSeenAt,
                      }
                    : {}),
                },
              }
            : {}),
        },
        upsert: true,
      },
    }));

    try {
      const res = await this.dependencyModel.bulkWrite(ops, { ordered: false });
      return {
        upserted: res.upsertedCount ?? 0,
        updated: res.modifiedCount ?? 0,
      };
    } catch (err) {
      // Ignore duplicate key races when a manual edge exists for the same (projectId, env, sourceId, targetId).
      const bulkErr = err as { writeErrors?: Array<{ code?: number }> };
      if (
        Array.isArray(bulkErr.writeErrors) &&
        bulkErr.writeErrors.every((w) => w.code === 11000)
      ) {
        return { upserted: 0, updated: 0 };
      }
      this.logger.warn(
        `Dependency discovery bulkWrite warning: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { upserted: 0, updated: 0 };
    }
  }

  /**
   * Called non-blockingly during telemetry ingestion to incrementally discover
   * and update service dependency relationships. Also loads parent spans for
   * cross-trace/out-of-order parentSpanId correlation when needed.
   */
  async recordIngestedSpans(
    projectId: Types.ObjectId,
    spans: SpanForDiscovery[],
  ): Promise<number> {
    if (spans.length === 0) return 0;

    const existingSpanKeys = new Set(spans.map((s) => `${s.traceId}:${s.spanId}`));
    const missingParentIds = new Set<string>();
    const traceIds = new Set<string>();

    for (const s of spans) {
      traceIds.add(s.traceId);
      if (s.parentSpanId && !existingSpanKeys.has(`${s.traceId}:${s.parentSpanId}`)) {
        missingParentIds.add(s.parentSpanId);
      }
    }

    let combined: SpanForDiscovery[] = spans;
    if (missingParentIds.size > 0 && traceIds.size <= 50) {
      const parents = await this.spanModel
        .find(
          {
            projectId,
            traceId: { $in: Array.from(traceIds) },
            spanId: { $in: Array.from(missingParentIds) },
          },
          {
            traceId: 1,
            spanId: 1,
            parentSpanId: 1,
            serviceName: 1,
            serviceNamespace: 1,
            serviceVersion: 1,
            serviceInstanceId: 1,
            spanKind: 1,
            environment: 1,
            eventType: 1,
            operationName: 1,
            duration: 1,
            status: 1,
            startedAt: 1,
            otel: 1,
            metadata: 1,
          },
        )
        .lean()
        .exec();

      if (parents.length > 0) {
        combined = [
          ...spans,
          ...parents.map((p) => ({
            traceId: p.traceId,
            spanId: p.spanId,
            parentSpanId: p.parentSpanId,
            serviceName: p.serviceName,
            serviceNamespace: p.serviceNamespace ?? null,
            serviceVersion: p.serviceVersion ?? null,
            serviceInstanceId: p.serviceInstanceId ?? null,
            spanKind: p.spanKind ?? null,
            environment: p.environment,
            eventType: p.eventType,
            operationName: p.operationName,
            duration: p.duration,
            status: p.status,
            startedAt: p.startedAt,
            otel: p.otel ?? null,
            metadata: p.metadata ?? null,
          })),
        ];
      }
    }

    const edges = discoverEdgesFromSpans(combined);
    if (edges.length === 0) return 0;

    await this.upsertAggregatedEdges(projectId, edges);
    return edges.length;
  }

  /**
   * Re-scans recent project spans and replaces counters on discovered edges
   * cleanly while leaving manually configured edges completely intact.
   */
  async rediscoverProject(
    projectId: Types.ObjectId,
    environment?: string,
    maxSpans = 5000,
  ): Promise<{ scannedSpans: number; discoveredEdges: number }> {
    const filter: Record<string, unknown> = { projectId };
    if (environment && environment !== 'all') {
      filter.environment = environment.trim().toLowerCase();
    }

    const spans = await this.spanModel
      .find(filter, {
        traceId: 1,
        spanId: 1,
        parentSpanId: 1,
        serviceName: 1,
        serviceNamespace: 1,
        serviceVersion: 1,
        serviceInstanceId: 1,
        spanKind: 1,
        environment: 1,
        eventType: 1,
        operationName: 1,
        duration: 1,
        status: 1,
        startedAt: 1,
        request: 1,
        response: 1,
        error: 1,
        otel: 1,
        metadata: 1,
      })
      .sort({ startedAt: -1 })
      .limit(maxSpans)
      .lean()
      .exec();

    if (spans.length === 0) {
      return { scannedSpans: 0, discoveredEdges: 0 };
    }

    const edges = discoverEdgesFromSpans(
      spans.map((s) => ({
        traceId: s.traceId,
        spanId: s.spanId,
        parentSpanId: s.parentSpanId,
        serviceName: s.serviceName,
        serviceNamespace: s.serviceNamespace ?? null,
        serviceVersion: s.serviceVersion ?? null,
        serviceInstanceId: s.serviceInstanceId ?? null,
        spanKind: s.spanKind ?? null,
        environment: s.environment,
        eventType: s.eventType,
        operationName: s.operationName,
        duration: s.duration,
        status: s.status,
        startedAt: s.startedAt,
        request: s.request,
        response: s.response,
        error: s.error,
        otel: s.otel ?? null,
        metadata: s.metadata,
      })),
    );

    if (edges.length > 0) {
      const ops = edges.map((edge) => ({
        updateOne: {
          filter: {
            projectId,
            environment: edge.environment,
            sourceId: edge.sourceId,
            targetId: edge.targetId,
            origin: 'discovered' as const,
          },
          update: {
            $set: {
              sourceName: edge.sourceName,
              sourceKind: edge.sourceKind,
              sourceNamespace: edge.sourceNamespace ?? null,
              sourceTechnology: edge.sourceTechnology ?? null,
              targetName: edge.targetName,
              targetKind: edge.targetKind,
              targetNamespace: edge.targetNamespace ?? null,
              targetTechnology: edge.targetTechnology ?? null,
              targetCategory: edge.targetCategory ?? null,
              edgeKind: edge.edgeKind ?? 'unknown',
              messagingSystem: edge.messagingSystem ?? null,
              messagingDestination: edge.messagingDestination ?? null,
              evidence: edge.evidence ?? null,
              protocol: edge.protocol,
              callCount: edge.callCount,
              errorCount: edge.errorCount,
              timeoutCount: edge.timeoutCount,
              connectionErrorCount: edge.connectionErrorCount,
              totalLatencyMs: edge.totalLatencyMs,
              maxLatencyMs: edge.maxLatencyMs,
              firstSeenAt: edge.firstSeenAt,
              lastSeenAt: edge.lastSeenAt,
              sampleTraceIds: edge.sampleTraceIds.slice(0, 10),
              lastErrorMessage: edge.lastErrorMessage,
              lastErrorAt: edge.lastErrorAt,
              enabled: true,
            },
            $setOnInsert: {
              projectId,
              environment: edge.environment,
              sourceId: edge.sourceId,
              targetId: edge.targetId,
              origin: 'discovered' as const,
              description: null,
            },
          },
          upsert: true,
        },
      }));

      try {
        await this.dependencyModel.bulkWrite(ops, { ordered: false });
      } catch (err) {
        const bulkErr = err as { writeErrors?: Array<{ code?: number }> };
        if (
          !Array.isArray(bulkErr.writeErrors) ||
          !bulkErr.writeErrors.every((w) => w.code === 11000)
        ) {
          throw err;
        }
      }
    }

    return {
      scannedSpans: spans.length,
      discoveredEdges: edges.length,
    };
  }
}
