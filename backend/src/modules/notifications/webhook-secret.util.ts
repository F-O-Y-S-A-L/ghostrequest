import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { IntegrationChannel } from './schemas/notification-integration.schema.js';

const BLOCKED_HOSTNAME_EXACT = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export function isPrivateOrReservedIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isPrivateOrReservedIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === '::1' || clean === '::' || clean === '0:0:0:0:0:0:0:1' || clean === '0:0:0:0:0:0:0:0') {
    return true;
  }
  if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // Unique local fc00::/7
  if (/^fe[89ab]/.test(clean)) return true; // Link-local fe80::/10
  if (clean.startsWith('ff')) return true; // Multicast ff00::/8
  if (clean.startsWith('2001:db8:')) return true; // Documentation
  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice(7);
    if (isIP(mapped) === 4) {
      return isPrivateOrReservedIpv4(mapped);
    }
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(v4);
    }
    return true;
  }
  if (clean.startsWith('64:ff9b:')) return true; // NAT64
  return false;
}

export function isIpPrivateOrReserved(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').trim();
  const family = isIP(clean);
  if (family === 4) return isPrivateOrReservedIpv4(clean);
  if (family === 6) return isPrivateOrReservedIpv6(clean);
  return true;
}

const SLACK_ALLOWED_HOSTS = new Set(['hooks.slack.com', 'hooks.slack-gov.com']);
const DISCORD_ALLOWED_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

/**
 * Validates outbound URLs against scheme, embedded credentials, obfuscated IPv4,
 * and private/link-local/loopback/reserved address rules. Slack and Discord channels
 * are further restricted to official HTTPS hosts.
 */
export function validateWebhookUrl(
  rawUrl: string,
  channel: IntegrationChannel,
): { valid: true; normalizedUrl: string; hostname: string } | { valid: false; reason: string } {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Webhook URL must be a valid absolute URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Webhook URL must use https:// or http://.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Webhook URL must not embed credentials.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const cleanHost = hostname.replace(/^\[|\]$/g, '');
  if (
    !cleanHost ||
    BLOCKED_HOSTNAME_EXACT.has(cleanHost) ||
    cleanHost.endsWith('.local') ||
    cleanHost.endsWith('.internal') ||
    cleanHost.endsWith('.localhost') ||
    /^\d+$/.test(cleanHost) ||
    /^0x[0-9a-f]+$/i.test(cleanHost) ||
    isPrivateOrReservedIpv4(cleanHost) ||
    isPrivateOrReservedIpv6(cleanHost)
  ) {
    return {
      valid: false,
      reason: 'Outbound URL cannot target loopback, private, link-local, or reserved addresses.',
    };
  }

  if (channel === 'slack') {
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Slack webhooks must use https://.' };
    }
    if (!SLACK_ALLOWED_HOSTS.has(cleanHost)) {
      return { valid: false, reason: 'Slack webhook must point to hooks.slack.com.' };
    }
  }

  if (channel === 'discord') {
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Discord webhooks must use https://.' };
    }
    if (!DISCORD_ALLOWED_HOSTS.has(cleanHost) || !parsed.pathname.startsWith('/api/webhooks/')) {
      return {
        valid: false,
        reason: 'Discord webhook must point to https://discord.com/api/webhooks/...',
      };
    }
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: cleanHost,
  };
}

export type DnsLookupFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

export type ResolvedOutboundUrlResult =
  | {
      valid: true;
      normalizedUrl: string;
      hostname: string;
      resolvedAddress: string;
      resolvedFamily: 4 | 6;
    }
  | { valid: false; reason: string };

/**
 * Validates URL syntax AND resolves DNS records to block DNS rebinding or domains
 * pointing at private, loopback, link-local, or metadata IP addresses. Every resolved
 * address must be public; the first validated IP is returned for connection pinning.
 */
export async function resolveAndValidateOutboundUrl(
  rawUrl: string,
  channel: IntegrationChannel,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<ResolvedOutboundUrlResult> {
  const staticCheck = validateWebhookUrl(rawUrl, channel);
  if (!staticCheck.valid) return staticCheck;

  const ipFamily = isIP(staticCheck.hostname);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isIpPrivateOrReserved(staticCheck.hostname)) {
      return {
        valid: false,
        reason: 'Outbound URL cannot target loopback, private, link-local, or reserved addresses.',
      };
    }
    return {
      ...staticCheck,
      resolvedAddress: staticCheck.hostname,
      resolvedFamily: ipFamily,
    };
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookupFn(staticCheck.hostname);
  } catch {
    return {
      valid: false,
      reason: 'Could not resolve hostname for outbound request.',
    };
  }

  if (!addresses || addresses.length === 0) {
    return {
      valid: false,
      reason: 'Hostname resolved to no IP addresses.',
    };
  }

  for (const entry of addresses) {
    if (!entry.address || isIpPrivateOrReserved(entry.address)) {
      return {
        valid: false,
        reason: 'Outbound URL hostname resolved to a disallowed private, loopback, or reserved IP.',
      };
    }
  }

  const chosen = addresses[0];
  const family: 4 | 6 = chosen.family === 6 || isIP(chosen.address) === 6 ? 6 : 4;
  return {
    ...staticCheck,
    resolvedAddress: chosen.address,
    resolvedFamily: family,
  };
}

/**
 * Performs an HTTP/HTTPS request pinned to a previously validated IP address so
 * DNS rebinding cannot redirect the socket after validation. Redirects are never followed.
 */
export function safePinnedHttpRequest(options: {
  url: string;
  hostname: string;
  resolvedAddress: string;
  resolvedFamily: 4 | 6;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
}): Promise<{ status: number; location: string | null }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(options.url);
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;

    const reqHeaders: Record<string, string | number> = {
      ...(options.headers ?? {}),
      Host: parsed.host,
    };
    if (options.body !== undefined) {
      reqHeaders['Content-Length'] = Buffer.byteLength(options.body, 'utf8');
    }

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: options.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method,
        headers: reqHeaders,
        timeout: options.timeoutMs,
        servername: isHttps ? options.hostname : undefined,
        lookup: (_host, opts, callback) => {
          const all = typeof opts === 'object' && opts !== null && opts.all;
          if (all) {
            (
              callback as unknown as (
                err: NodeJS.ErrnoException | null,
                addresses: Array<{ address: string; family: number }>,
              ) => void
            )(null, [
              { address: options.resolvedAddress, family: options.resolvedFamily },
            ]);
            return;
          }
          callback(null, options.resolvedAddress, options.resolvedFamily);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : null;
        // Drain/discard response body immediately to avoid holding sockets open.
        res.resume();
        res.on('end', () => resolve({ status, location }));
        res.on('error', () => resolve({ status, location }));
      },
    );

    req.on('timeout', () => {
      const err = new Error(`Request timed out after ${options.timeoutMs}ms.`);
      err.name = 'AbortError';
      req.destroy(err);
    });

    req.on('error', (err) => reject(err));

    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

export function deriveEncryptionKey(secretMaterial: string): Buffer {
  return createHash('sha256').update(secretMaterial).digest();
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptSecret(encrypted: string, key: Buffer): string {
  const parts = encrypted.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted integration secret.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function maskWebhookTarget(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const tail = parsed.pathname.slice(-4).replace(/[^a-zA-Z0-9]/g, '');
    return `${parsed.hostname}/••••${tail ? `/${tail}` : ''}`;
  } catch {
    return '••••';
  }
}

export function maskEmailTarget(email: string): string {
  const trimmed = email.trim();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return '••••';
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}•••@${domain}`;
}

export function signWebhookPayload(
  payloadBody: string,
  timestampSeconds: string,
  signingSecret: string,
): string {
  const mac = createHmac('sha256', signingSecret)
    .update(`${timestampSeconds}.${payloadBody}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${mac}`;
}
