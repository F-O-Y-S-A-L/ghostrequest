import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  isIpPrivateOrReserved,
  resolveAndValidateOutboundUrl,
  validateWebhookUrl,
} from '../src/modules/notifications/webhook-secret.util.js';
import { OrganizationsService } from '../src/modules/organizations/organizations.service.js';
import { SyntheticsService } from '../src/modules/synthetics/synthetics.service.js';
import { redactStringSecrets } from '../src/modules/telemetry/telemetry-sanitizer.util.js';

describe('Phase 7 Security Audit Regression Tests', () => {
  describe('SSRF & DNS Rebinding Protection', () => {
    it('blocks obfuscated numeric, hex, IPv4-mapped IPv6, and reserved addresses', () => {
      expect(validateWebhookUrl('http://2130706433/admin', 'webhook').valid).toBe(false);
      expect(validateWebhookUrl('http://0x7f000001/admin', 'webhook').valid).toBe(false);
      expect(validateWebhookUrl('http://[::ffff:127.0.0.1]/admin', 'webhook').valid).toBe(false);
      expect(validateWebhookUrl('http://[::ffff:7f00:1]/admin', 'webhook').valid).toBe(false);
      expect(validateWebhookUrl('http://api.localhost/health', 'webhook').valid).toBe(false);
      expect(validateWebhookUrl('http://metadata.goog/computeMetadata/v1/', 'webhook').valid).toBe(false);
      expect(isIpPrivateOrReserved('100.64.0.1')).toBe(true);
      expect(isIpPrivateOrReserved('192.0.2.1')).toBe(true);
      expect(isIpPrivateOrReserved('224.0.0.1')).toBe(true);
      expect(isIpPrivateOrReserved('fe80::1')).toBe(true);
      expect(isIpPrivateOrReserved('febf::1')).toBe(true);
      expect(isIpPrivateOrReserved('fc00::1')).toBe(true);
      expect(isIpPrivateOrReserved('fd12:3456::1')).toBe(true);
      expect(isIpPrivateOrReserved('ff02::1')).toBe(true);
      expect(isIpPrivateOrReserved('::ffff:a9fe:a9fe')).toBe(true);
      expect(isIpPrivateOrReserved('93.184.216.34')).toBe(false);
      expect(isIpPrivateOrReserved('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
    });

    it('rejects hostnames that resolve to private/loopback IPs (DNS rebinding & dual-homed)', async () => {
      const loopback = await resolveAndValidateOutboundUrl(
        'https://rebind.attacker.example/hook',
        'webhook',
        async () => [{ address: '127.0.0.1', family: 4 }],
      );
      expect(loopback.valid).toBe(false);

      const metadata = await resolveAndValidateOutboundUrl(
        'https://meta.attacker.example/hook',
        'webhook',
        async () => [{ address: '169.254.169.254', family: 4 }],
      );
      expect(metadata.valid).toBe(false);

      const dualHomed = await resolveAndValidateOutboundUrl(
        'https://dual.attacker.example/hook',
        'webhook',
        async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.8', family: 4 },
        ],
      );
      expect(dualHomed.valid).toBe(false);

      const publicOnly = await resolveAndValidateOutboundUrl(
        'https://status.example.com/health',
        'webhook',
        async () => [{ address: '93.184.216.34', family: 4 }],
      );
      expect(publicOnly.valid).toBe(true);
      if (publicOnly.valid) {
        expect(publicOnly.resolvedAddress).toBe('93.184.216.34');
        expect(publicOnly.resolvedFamily).toBe(4);
      }
    });
  });

  describe('Synthetic Encryption Key & Lock Ownership Safety', () => {
    it('refuses storing encrypted synthetic headers in production when no encryption key is configured', async () => {
      const configService = {
        get: jest.fn(() => ({ nodeEnv: 'production' })),
      };
      const projectsService = {
        assertProjectAccess: jest
          .fn<() => Promise<{ project: { _id: Types.ObjectId }; role: string }>>()
          .mockResolvedValue({
            project: { _id: new Types.ObjectId() },
            role: 'OWNER',
          }),
      };
      const service = new SyntheticsService(
        { create: jest.fn() } as never,
        {} as never,
        projectsService as never,
        configService as never,
      );
      service.setTransportForTesting(async () => [{ address: '93.184.216.34', family: 4 }]);

      await expect(
        service.create(new Types.ObjectId().toString(), new Types.ObjectId().toString(), {
          name: 'Auth probe',
          url: 'https://status.example.com/health',
          headers: { Authorization: 'Bearer secret-value' },
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('releases lock scoped to runningLockOwner when execution fails unexpectedly', async () => {
      const checkId = new Types.ObjectId();
      const projectId = new Types.ObjectId();
      const updateOneMock = jest
        .fn<(...args: unknown[]) => { exec: () => Promise<Record<string, never>> }>()
        .mockReturnValue({ exec: async () => ({}) });

      const service = new SyntheticsService(
        {
          findOneAndUpdate: jest.fn().mockReturnValue({
            select: jest.fn().mockReturnValue({
              exec: jest.fn<() => Promise<Record<string, unknown>>>().mockResolvedValue({
                _id: checkId,
                projectId,
                url: 'https://status.example.com/health',
                method: 'GET',
                expectedStatus: 200,
                intervalSeconds: 300,
                timeoutMs: 5000,
                enabled: true,
                headersEncrypted: null,
              }),
            }),
          }),
          updateOne: updateOneMock,
        } as never,
        {
          create: jest
            .fn<() => Promise<never>>()
            .mockRejectedValue(new Error('Simulated Mongo write failure')),
        } as never,
        {} as never,
      );

      service.setTransportForTesting(
        async () => [{ address: '93.184.216.34', family: 4 }],
        async () => ({ status: 200, location: null }),
      );

      await expect(service.executeCheckById(checkId.toString())).rejects.toThrow(
        'Simulated Mongo write failure',
      );
      expect(updateOneMock).toHaveBeenCalledTimes(1);
      const [filter, update] = updateOneMock.mock.calls[0] as [
        Record<string, unknown>,
        { $set: Record<string, unknown> },
      ];
      expect(filter.runningLockOwner).toEqual(expect.any(String));
      expect(update.$set.runningLockUntil).toBeNull();
      expect(update.$set.runningLockOwner).toBeNull();
    });
  });

  describe('Organization Invitation & Privilege Escalation Security', () => {
    it('omits inviteToken from API response when SMTP email delivery succeeds', async () => {
      const orgId = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const inviteId = new Types.ObjectId();
      const emailProvider = {
        sendEmail: jest
          .fn<() => Promise<{ configured: boolean; sent: boolean; skipped: boolean }>>()
          .mockResolvedValue({ configured: true, sent: true, skipped: false }),
      };

      const service = new OrganizationsService(
        {
          findById: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ _id: Types.ObjectId; name: string }>>()
              .mockResolvedValue({ _id: orgId, name: 'Acme Org' }),
          }),
        } as never,
        {
          findOne: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ role: string }>>()
              .mockResolvedValue({ role: 'OWNER' }),
          }),
        } as never,
        {
          findOne: jest.fn().mockReturnValue({
            exec: jest.fn<() => Promise<null>>().mockResolvedValue(null),
          }),
          create: jest
            .fn<() => Promise<Record<string, unknown>>>()
            .mockResolvedValue({
              _id: inviteId,
              organizationId: orgId,
              email: 'alice@example.com',
              role: 'DEVELOPER',
              status: 'pending',
              invitedBy: userId,
              expiresAt: new Date(Date.now() + 86_400_000),
              createdAt: new Date(),
            }),
        } as never,
        { create: jest.fn<() => Promise<Record<string, never>>>().mockResolvedValue({}) } as never,
        undefined,
        emailProvider as never,
        { get: jest.fn(() => ({ nodeEnv: 'production', appUrl: 'https://app.example.com' })) } as never,
      );

      const res = await service.createInvite(userId.toString(), orgId.toString(), {
        email: 'alice@example.com',
        role: 'DEVELOPER',
      });

      expect(res.emailSent).toBe(true);
      expect(res.emailStatus).toBe('sent');
      expect(res.inviteToken).toBeUndefined();
      expect(emailProvider.sendEmail).toHaveBeenCalledTimes(1);
    });

    it('rolls back invite and returns 503 in production when email delivery fails', async () => {
      const orgId = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const inviteId = new Types.ObjectId();
      const deleteOneMock = jest
        .fn()
        .mockReturnValue({ exec: jest.fn<() => Promise<Record<string, never>>>().mockResolvedValue({}) });

      const service = new OrganizationsService(
        {
          findById: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ _id: Types.ObjectId; name: string }>>()
              .mockResolvedValue({ _id: orgId, name: 'Acme Org' }),
          }),
        } as never,
        {
          findOne: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ role: string }>>()
              .mockResolvedValue({ role: 'OWNER' }),
          }),
        } as never,
        {
          findOne: jest.fn().mockReturnValue({
            exec: jest.fn<() => Promise<null>>().mockResolvedValue(null),
          }),
          create: jest
            .fn<() => Promise<Record<string, unknown>>>()
            .mockResolvedValue({
              _id: inviteId,
              organizationId: orgId,
              email: 'bob@example.com',
              role: 'VIEWER',
              status: 'pending',
              invitedBy: userId,
              expiresAt: new Date(Date.now() + 86_400_000),
              createdAt: new Date(),
            }),
          deleteOne: deleteOneMock,
        } as never,
        { create: jest.fn() } as never,
        undefined,
        {
          sendEmail: jest
            .fn<() => Promise<{ configured: boolean; sent: boolean; skipped: boolean }>>()
            .mockResolvedValue({ configured: false, sent: false, skipped: true }),
        } as never,
        { get: jest.fn(() => ({ nodeEnv: 'production', appUrl: 'https://app.example.com' })) } as never,
      );

      await expect(
        service.createInvite(userId.toString(), orgId.toString(), {
          email: 'bob@example.com',
          role: 'VIEWER',
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(deleteOneMock).toHaveBeenCalledWith({ _id: inviteId });
    });

    it('blocks non-OWNER ADMIN from inviting or promoting another ADMIN', async () => {
      const orgId = new Types.ObjectId();
      const actorId = new Types.ObjectId();

      const service = new OrganizationsService(
        {
          findById: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ _id: Types.ObjectId; name: string }>>()
              .mockResolvedValue({ _id: orgId, name: 'Acme Org' }),
          }),
        } as never,
        {
          findOne: jest.fn().mockReturnValue({
            exec: jest
              .fn<() => Promise<{ role: string }>>()
              .mockResolvedValue({ role: 'ADMIN' }),
          }),
        } as never,
        {} as never,
        {} as never,
      );

      await expect(
        service.createInvite(actorId.toString(), orgId.toString(), {
          email: 'peer@example.com',
          role: 'ADMIN',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('Telemetry Secret Redaction', () => {
    it('redacts invite tokens, fine-grained GitHub tokens, sk- keys, and PEM headers', () => {
      const input =
        'invite=grinv_AbCdEf1234567890 gh=github_pat_11AAAAAA0123456789abcdef key=sk-1234567890abcdefghijklmnop -----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----';
      const out = redactStringSecrets(input, 500);
      expect(out).not.toContain('grinv_AbCdEf1234567890');
      expect(out).not.toContain('github_pat_11AAAAAA0123456789abcdef');
      expect(out).not.toContain('sk-1234567890abcdefghijklmnop');
      expect(out).not.toContain('BEGIN RSA PRIVATE KEY');
      expect(out).toContain('[REDACTED_INVITE_TOKEN]');
      expect(out).toContain('[REDACTED_API_KEY]');
      expect(out).toContain('[REDACTED_PRIVATE_KEY]');
    });
  });
});
