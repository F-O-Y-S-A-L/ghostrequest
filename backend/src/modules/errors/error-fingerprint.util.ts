import { createHash } from 'crypto';

export interface FingerprintInput {
  errorName: string;
  message: string;
  stackTrace?: string | null;
  serviceName: string;
  operationName: string;
}

export interface FingerprintResult {
  fingerprint: string;
  normalizedMessage: string;
  normalizedOperation: string;
  topFrames: string[];
}

export function normalizeErrorMessage(raw: string): string {
  return raw
    .trim()
    // ISO timestamps
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/gi, '<timestamp>')
    // UUIDs
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      '<uuid>',
    )
    // MongoDB ObjectIds (24 hex chars)
    .replace(/\b[0-9a-f]{24}\b/gi, '<object_id>')
    // Hex memory addresses
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    // IPv4 addresses
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    // Email addresses
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '<email>')
    // Quoted dynamic identifiers
    .replace(/(["'])[0-9a-f_-]{8,}\1/gi, '$1<id>$1')
    // Prefixed IDs like ord_12345, tr_abc123, user-991
    .replace(/\b(ord|usr|user|inv|evt|tr|sp|req|pay|key)[_-][a-z0-9_-]{3,}\b/gi, '$1_<id>')
    // Standalone integer sequences (2+ digits)
    .replace(/\b\d{2,}\b/g, '<n>')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .slice(0, 500);
}

export function normalizeOperationName(raw: string): string {
  return raw
    .trim()
    .replace(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi,
      '/:uuid',
    )
    .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .slice(0, 256);
}

export function extractRelevantStackFrames(
  stackTrace?: string | null,
  maxFrames = 3,
): string[] {
  if (!stackTrace || typeof stackTrace !== 'string') return [];

  const lines = stackTrace
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '));

  const appFrames: string[] = [];
  const allFrames: string[] = [];

  for (const line of lines) {
    // Strip absolute directory prefixes and volatile line/column numbers
    const normalized = line
      .replace(/\s+/g, ' ')
      .replace(/\((?:file:\/\/)?[^)]*[\\/]([^\\/():]+)(?::\d+:\d+)?\)/g, '($1)')
      .replace(/(?:file:\/\/)?(?:[A-Za-z]:)?[\\/][^\s()]*[\\/]([^\\/():]+)(?::\d+:\d+)?/g, '$1')
      .replace(/:\d+:\d+/g, '')
      .slice(0, 160);

    allFrames.push(normalized);
    if (!line.includes('node_modules') && !line.includes('node:internal')) {
      appFrames.push(normalized);
    }
  }

  return (appFrames.length > 0 ? appFrames : allFrames).slice(0, maxFrames);
}

/**
 * Generates a deterministic SHA-256 error group fingerprint scoped by:
 * error name + normalized message + top relevant stack frames + service + normalized operation.
 *
 * Different error types, operations, or stack sites produce distinct fingerprints even
 * when messages appear similar.
 */
export function computeErrorFingerprint(
  input: FingerprintInput,
): FingerprintResult {
  const errorName = (input.errorName || 'Error').trim();
  const normalizedMessage = normalizeErrorMessage(input.message || errorName);
  const normalizedOperation = normalizeOperationName(input.operationName || 'unknown');
  const serviceName = (input.serviceName || 'unknown').trim().toLowerCase();
  const topFrames = extractRelevantStackFrames(input.stackTrace, 3);

  const canonical = JSON.stringify([
    'v1',
    errorName,
    normalizedMessage,
    serviceName,
    normalizedOperation,
    topFrames,
  ]);

  const fingerprint = createHash('sha256').update(canonical).digest('hex');

  return {
    fingerprint,
    normalizedMessage,
    normalizedOperation,
    topFrames,
  };
}
