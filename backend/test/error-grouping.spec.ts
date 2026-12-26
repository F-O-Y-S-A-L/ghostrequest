import { describe, expect, it } from '@jest/globals';
import {
  computeErrorFingerprint,
  extractRelevantStackFrames,
  normalizeErrorMessage,
  normalizeOperationName,
} from '../src/modules/errors/error-fingerprint.util.js';

describe('error-fingerprint.util', () => {
  it('normalizes dynamic timestamps, UUIDs, ObjectIds, IPs, emails, prefixed IDs, and numbers', () => {
    const raw =
      'Order ord_998877 failed at 2026-12-22T05:30:10.123Z for user 507f1f77bcf86cd799439011 ' +
      '(uuid 550e8400-e29b-41d4-a716-446655440000, ip 10.0.42.9, email dev@example.com, ' +
      'addr 0x7fff5fbff8c0, retries 42)';

    const normalized = normalizeErrorMessage(raw);
    expect(normalized).toContain('ord_<id>');
    expect(normalized).toContain('<timestamp>');
    expect(normalized).toContain('<object_id>');
    expect(normalized).toContain('<uuid>');
    expect(normalized).toContain('<ip>');
    expect(normalized).toContain('<email>');
    expect(normalized).toContain('<hex>');
    expect(normalized).toContain('<n>');
    expect(normalized).not.toContain('998877');
    expect(normalized).not.toContain('dev@example.com');
  });

  it('normalizes dynamic path segments in operation names', () => {
    expect(
      normalizeOperationName('GET /v1/orders/12345/items/507f1f77bcf86cd799439011'),
    ).toBe('GET /v1/orders/:id/items/:id');
    expect(
      normalizeOperationName('DELETE /v1/keys/550e8400-e29b-41d4-a716-446655440000'),
    ).toBe('DELETE /v1/keys/:uuid');
  });

  it('prioritizes application stack frames over node_modules and strips line/column numbers', () => {
    const stack = [
      'TypeError: Cannot read properties of undefined',
      '    at Layer.handle (/app/node_modules/express/lib/router/layer.js:95:5)',
      '    at chargeCard (/app/src/payments/stripe.service.ts:88:12)',
      '    at processOrder (/app/src/orders/orders.service.ts:144:21)',
      '    at async run (node:internal/process/task_queues:95:5)',
    ].join('\n');

    const frames = extractRelevantStackFrames(stack, 3);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain('chargeCard');
    expect(frames[0]).toContain('stripe.service.ts');
    expect(frames[0]).not.toContain(':88:12');
    expect(frames[1]).toContain('processOrder');
  });

  it('produces identical fingerprints for same error with different dynamic values', () => {
    const a = computeErrorFingerprint({
      errorName: 'PaymentError',
      message: 'Charge failed for order ord_10011 at 2026-01-01T10:00:00Z',
      serviceName: 'orders-api',
      operationName: 'POST /v1/orders/10011/pay',
      stackTrace: 'PaymentError: x\n  at charge (/app/src/pay.ts:12:4)',
    });
    const b = computeErrorFingerprint({
      errorName: 'PaymentError',
      message: 'Charge failed for order ord_99882 at 2026-02-02T14:22:11Z',
      serviceName: 'orders-api',
      operationName: 'POST /v1/orders/99882/pay',
      stackTrace: 'PaymentError: x\n  at charge (/srv/release/src/pay.ts:15:9)',
    });

    expect(a.fingerprint).toBe(b.fingerprint);
  });

  it('produces distinct fingerprints for different error types, services, operations, or call sites', () => {
    const base = {
      errorName: 'TypeError',
      message: 'Connection refused',
      serviceName: 'orders-api',
      operationName: 'POST /v1/orders',
      stackTrace: 'TypeError: x\n  at handler (/app/src/a.ts:10:1)',
    };
    const fpBase = computeErrorFingerprint(base).fingerprint;
    const fpDiffName = computeErrorFingerprint({ ...base, errorName: 'TimeoutError' }).fingerprint;
    const fpDiffService = computeErrorFingerprint({ ...base, serviceName: 'billing-api' }).fingerprint;
    const fpDiffOp = computeErrorFingerprint({ ...base, operationName: 'GET /v1/orders' }).fingerprint;
    const fpDiffFrame = computeErrorFingerprint({
      ...base,
      stackTrace: 'TypeError: x\n  at otherHandler (/app/src/b.ts:20:1)',
    }).fingerprint;

    expect(new Set([fpBase, fpDiffName, fpDiffService, fpDiffOp, fpDiffFrame]).size).toBe(5);
  });
});
