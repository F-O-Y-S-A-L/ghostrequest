import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken, getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Connection, Model } from 'mongoose';
import { Types } from 'mongoose';
import * as argon2 from 'argon2';
import type { AppConfig } from '../src/config/app.config.js';
import { ApiKeysService } from '../src/modules/api-keys/api-keys.service.js';
import { ApiKey, ApiKeyDocument, ApiKeySchema } from '../src/modules/api-keys/schemas/api-key.schema.js';
import { AlertsService } from '../src/modules/alerts/alerts.service.js';
import { AlertEvent, AlertEventDocument, AlertEventSchema } from '../src/modules/alerts/schemas/alert-event.schema.js';
import { AlertRule, AlertRuleDocument, AlertRuleSchema } from '../src/modules/alerts/schemas/alert-rule.schema.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import {
  renderAccountDeletionCancelledEmail,
  renderAccountDeletionReminderEmail,
  renderAccountDeletionRequestedEmail,
  renderAccountPermanentlyDeletedEmail,
} from '../src/modules/auth/email-templates.js';
import { AuthToken, AuthTokenDocument, AuthTokenSchema } from '../src/modules/auth/schemas/auth-token.schema.js';
import { OAuthState, OAuthStateDocument, OAuthStateSchema } from '../src/modules/auth/schemas/oauth-state.schema.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { AccountDeletionWorkerService } from '../src/modules/deletion/account-deletion-worker.service.js';
import { CronSecretGuard } from '../src/modules/deletion/cron-secret.guard.js';
import { DataDeletionService } from '../src/modules/deletion/data-deletion.service.js';
import { ErrorGroup, ErrorGroupSchema } from '../src/modules/errors/schemas/error-group.schema.js';
import { EmailProviderService, type EmailSendRequest } from '../src/modules/notifications/email-provider.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { ProjectsService } from '../src/modules/projects/projects.service.js';
import { Project, ProjectDocument, ProjectSchema } from '../src/modules/projects/schemas/project.schema.js';
import { Trace, TraceSchema } from '../src/modules/telemetry/schemas/trace.schema.js';
import { User, UserDocument, UserSchema } from '../src/modules/users/schemas/user.schema.js';
import { UsersService } from '../src/modules/users/users.service.js';
import { createTestMongoServer, stopTestMongoServer } from './helpers/mongo-memory.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function extractRecoveryToken(urlOrText: string): string {
  const match = urlOrText.match(/[?&]token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error(`No recovery token found in: ${urlOrText}`);
  return decodeURIComponent(match[1]);
}

describe('Account Deletion 30-Day Grace Period', () => {
  let mongod: MongoMemoryServer | undefined;
  let moduleRef: TestingModule;
  let connection: Connection;
  let usersService: UsersService;
  let authService: AuthService;
  let apiKeysService: ApiKeysService;
  let alertsService: AlertsService;
  let jwtStrategy: JwtStrategy;
  let jwtService: JwtService;
  let dataDeletionService: DataDeletionService;
  let workerService: AccountDeletionWorkerService;
  let userModel: Model<UserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let oauthStateModel: Model<OAuthStateDocument>;
  let projectModel: Model<ProjectDocument>;
  let apiKeyModel: Model<ApiKeyDocument>;
  let alertRuleModel: Model<AlertRuleDocument>;

  const sentEmails: EmailSendRequest[] = [];
  let failNextEmail = false;
  let smtpConfigured = true;

  const mockAppConfig: AppConfig = {
    nodeEnv: 'test',
    serviceName: 'ghost-request-api',
    appVersion: '0.1.0-beta.1',
    betaAdminEmails: [],
    port: 4000,
    trustProxy: false,
    mongodbUri: '',
    mongodbMaxPoolSize: 5,
    mongodbMinPoolSize: 1,
    corsOrigins: ['https://ghostrequest.vercel.app'],
    jwtAccessSecret: 'test_access_secret_key_min_32_chars_0001',
    jwtAccessExpiresIn: '15m',
    jwtRefreshSecret: 'test_refresh_secret_key_min_32_chars_0002',
    jwtRefreshExpiresIn: '7d',
    cookieSecure: false,
    cookieSameSite: 'lax',
    throttleTtlMs: 60000,
    throttleLimit: 120,
    authThrottleTtlMs: 60000,
    authThrottleLimit: 10,
    ingestMaxBatchSize: 100,
    ingestMaxBodyBytes: 524288,
    ingestMaxMetadataBytes: 16384,
    ingestMaxStackTraceChars: 4096,
    ingestThrottleTtlMs: 60000,
    ingestThrottleLimit: 300,
    ingestEventsPerWindow: 5000,
    swaggerEnabled: false,
    usingEphemeralJwtSecrets: false,
    defaultSlowTraceThresholdMs: 500,
    alertEvaluatorEnabled: false,
    alertEvaluationIntervalMs: 60000,
    smtpPort: 587,
    smtpSecure: false,
    smtpFrom: 'noreply@ghostrequest.local',
    emailMaxRetries: 3,
    appUrl: 'https://ghostrequest.vercel.app',
    emailVerificationTtlMs: 10 * 60_000,
    emailVerificationResendCooldownMs: 60_000,
    emailVerificationMaxAttempts: 5,
    passwordResetTtlMs: 30 * 60_000,
    passwordResetResendCooldownMs: 60_000,
    traceRetentionDays: 30,
    notificationRetentionDays: 90,
    resolvedErrorRetentionDays: 90,
    retentionCleanupEnabled: false,
    retentionCleanupIntervalMs: 3_600_000,
    retentionBatchSize: 500,
    accountDeletionGraceDays: 30,
    deletionWorkerBatchSize: 25,
    deletionWorkerLockTtlMs: 10 * 60_000,
    cronSecret: 'super_secret_cron_value_123456',
  };

  const mockEmailProvider = {
    isConfigured: () => smtpConfigured,
    sendEmail: async (req: EmailSendRequest) => {
      if (!smtpConfigured) {
        return { configured: false, sent: false, skipped: true, error: 'SMTP not configured' };
      }
      if (failNextEmail) {
        failNextEmail = false;
        return { configured: true, sent: false, skipped: false, error: 'SMTP temporary failure' };
      }
      sentEmails.push(req);
      return { configured: true, sent: true, skipped: false, messageId: `msg-${sentEmails.length}` };
    },
  };

  beforeAll(async () => {
    mongod = await createTestMongoServer();
    mockAppConfig.mongodbUri = mongod.getUri('grace_period_test');

    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mockAppConfig.mongodbUri),
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: AuthToken.name, schema: AuthTokenSchema },
          { name: OAuthState.name, schema: OAuthStateSchema },
          { name: Project.name, schema: ProjectSchema },
          { name: ApiKey.name, schema: ApiKeySchema },
          { name: AlertRule.name, schema: AlertRuleSchema },
          { name: AlertEvent.name, schema: AlertEventSchema },
          { name: Trace.name, schema: TraceSchema },
          { name: ErrorGroup.name, schema: ErrorGroupSchema },
        ]),
      ],
      providers: [
        UsersService,
        ProjectsService,
        AuthService,
        ApiKeysService,
        AlertsService,
        JwtStrategy,
        DataDeletionService,
        AccountDeletionWorkerService,
        {
          provide: JwtService,
          useValue: new JwtService({}),
        },
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => mockAppConfig },
        },
        {
          provide: EmailProviderService,
          useValue: mockEmailProvider,
        },
        {
          provide: NotificationsService,
          useValue: {
            deliverAlertNotification: jest.fn(async () => undefined),
          },
        },
      ],
    }).compile();

    connection = moduleRef.get<Connection>(getConnectionToken());
    usersService = moduleRef.get(UsersService);
    authService = moduleRef.get(AuthService);
    apiKeysService = moduleRef.get(ApiKeysService);
    alertsService = moduleRef.get(AlertsService);
    jwtStrategy = moduleRef.get(JwtStrategy);
    jwtService = moduleRef.get(JwtService);
    dataDeletionService = moduleRef.get(DataDeletionService);
    workerService = moduleRef.get(AccountDeletionWorkerService);

    userModel = moduleRef.get(getModelToken(User.name));
    authTokenModel = moduleRef.get(getModelToken(AuthToken.name));
    oauthStateModel = moduleRef.get(getModelToken(OAuthState.name));
    projectModel = moduleRef.get(getModelToken(Project.name));
    apiKeyModel = moduleRef.get(getModelToken(ApiKey.name));
    alertRuleModel = moduleRef.get(getModelToken(AlertRule.name));
  });

  beforeEach(async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    smtpConfigured = true;
    const db = connection.db!;
    const collections = await db.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
  });

  afterAll(async () => {
    if (moduleRef) await moduleRef.close();
    await stopTestMongoServer(mongod);
  });

  async function seedPasswordUserWithData(email: string, password = 'StrongPassword123!') {
    const hash = await argon2.hash(password, { type: argon2.argon2id });
    const user = await usersService.create({
      name: 'Test Owner',
      email,
      passwordHash: hash,
      emailVerified: true,
    });
    const loginRes = await authService.login({ email, password });
    const project = await projectModel.create({
      name: `Project for ${email}`,
      slug: `proj-${user._id.toString().slice(-6)}`,
      ownerId: user._id,
      status: 'active',
    });
    const { apiKey, secretKey } = await apiKeysService.generate(
      user._id.toString(),
      project._id.toString(),
      { name: 'Primary Key' },
    );
    await connection.db!.collection('traces').insertOne({
      projectId: project._id,
      traceId: `tr_${user._id.toString().slice(-6)}`,
      statusCode: 500,
      durationMs: 900,
      startedAt: new Date(),
    });
    await connection.db!.collection('spans').insertOne({
      projectId: project._id,
      traceId: `tr_${user._id.toString().slice(-6)}`,
      name: 'db.query',
      durationMs: 400,
    });
    await connection.db!.collection('feedback').insertOne({
      userId: user._id,
      projectId: project._id,
      title: 'Feedback item',
      description: 'Test',
      category: 'general',
      status: 'open',
      appVersion: '0.1.0-beta.1',
    });
    await alertRuleModel.create({
      projectId: project._id,
      ownerId: user._id,
      name: 'High error count',
      conditionType: 'error_rate',
      threshold: 1,
      evaluationWindowMinutes: 10,
      cooldownMinutes: 5,
      enabled: true,
    });
    return { user, loginRes, project, apiKey, secretKey };
  }

  async function seedOAuthUser(email: string, provider: 'google' | 'github', accountId: string) {
    const authRes = await authService.authenticateOAuthProfile({
      provider,
      providerAccountId: accountId,
      email,
      emailVerified: true,
      name: 'OAuth User',
    });
    return authRes;
  }

  it('schedules deletion with exact +30d UTC deadline, revokes sessions/API keys, sends confirmation email, and blocks duplicates', async () => {
    const baseTime = new Date('2026-01-10T12:00:00.000Z');
    const { user, loginRes, project, secretKey } = await seedPasswordUserWithData('alice@example.com');

    // Wrong confirmation text rejected
    await expect(
      authService.requestAccountDeletion(
        user._id.toString(),
        { confirmation: 'delete' as 'DELETE', password: 'StrongPassword123!' },
        baseTime,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Wrong password rejected without scheduling
    await expect(
      authService.requestAccountDeletion(
        user._id.toString(),
        { confirmation: 'DELETE', password: 'WrongPassword!' },
        baseTime,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const stillActive = await usersService.findById(user._id.toString());
    expect(stillActive?.accountStatus).toBe('active');

    // Valid deletion request
    const res = await authService.requestAccountDeletion(
      user._id.toString(),
      { confirmation: 'DELETE', password: 'StrongPassword123!' },
      baseTime,
    );
    expect(res.status).toBe('pending_deletion');
    expect(res.deletionRequestedAt).toBe('2026-01-10T12:00:00.000Z');
    expect(res.scheduledDeletionAt).toBe(new Date(baseTime.getTime() + 30 * DAY_MS).toISOString());
    expect(res.apiKeysRevokedCount).toBe(1);
    expect(res.emailSent).toBe(true);

    // Email 1 contains UTC deadline + recovery link and NO secrets/JWT/password
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].text).toContain('2026-02-09 12:00:00 UTC');
    expect(sentEmails[0].text).toContain('/#/account/recover?token=');
    expect(sentEmails[0].text).not.toContain('StrongPassword123!');
    expect(sentEmails[0].text).not.toContain(secretKey);
    expect(sentEmails[0].text).not.toContain(loginRes.accessToken);

    // Duplicate deletion request rejected
    await expect(
      authService.requestAccountDeletion(
        user._id.toString(),
        { confirmation: 'DELETE', password: 'StrongPassword123!' },
        baseTime,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // Existing JWT rejected immediately
    const decoded = jwtService.decode(loginRes.accessToken) as {
      sub: string;
      email: string;
      type: 'access';
      tv?: number;
    };
    await expect(jwtStrategy.validate(decoded)).rejects.toBeInstanceOf(UnauthorizedException);

    // Existing refresh token rejected immediately
    await expect(authService.refresh(loginRes.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    // API key immediately revoked & telemetry rejected
    const verifyRes = await apiKeysService.verifyRawKey(secretKey);
    expect(verifyRes.valid).toBe(false);

    // Creating new API keys while pending deletion is blocked
    await expect(
      apiKeysService.generate(user._id.toString(), project._id.toString(), { name: 'New Key' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Login, register, forgot-password, and alert evaluation restricted
    await expect(
      authService.login({ email: 'alice@example.com', password: 'StrongPassword123!' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      authService.register({
        name: 'Alice',
        email: 'alice@example.com',
        password: 'AnotherPassword123!',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const forgotRes = await authService.requestPasswordReset('alice@example.com');
    expect(forgotRes.sent).toBe(true);
    const resetTokensCount = await authTokenModel.countDocuments({
      userId: user._id,
      type: 'password_reset',
    });
    expect(resetTokensCount).toBe(0);

    const evalSummary = await alertsService.evaluateAllEnabledRules();
    expect(evalSummary.evaluatedCount).toBe(0);
  });

  it('supports OAuth-only account deletion request and cancellation with scoped single-use reauth tokens', async () => {
    const baseTime = new Date('2026-02-01T00:00:00.000Z');
    const oauthA = await seedOAuthUser('oauth-a@example.com', 'google', 'google-sub-111');
    const oauthB = await seedOAuthUser('oauth-b@example.com', 'google', 'google-sub-222');

    // OAuth-only account cannot delete without reauth token
    await expect(
      authService.requestAccountDeletion(oauthA.user.id, { confirmation: 'DELETE' }, baseTime),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Wrong OAuth user cannot re-auth for user A's deletion
    await expect(
      authService.authenticateOAuthForReauth(
        {
          provider: 'google',
          providerAccountId: 'google-sub-222',
          email: 'oauth-b@example.com',
          emailVerified: true,
          name: 'User B',
        },
        'reauth_delete',
        oauthA.user.id,
        baseTime,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Correct OAuth user gets single-use reauth_delete token
    const deleteReauth = await authService.authenticateOAuthForReauth(
      {
        provider: 'google',
        providerAccountId: 'google-sub-111',
        email: 'oauth-a@example.com',
        emailVerified: true,
        name: 'User A',
      },
      'reauth_delete',
      oauthA.user.id,
      baseTime,
    );

    const delRes = await authService.requestAccountDeletion(
      oauthA.user.id,
      { confirmation: 'DELETE', reauthToken: deleteReauth.reauthToken },
      baseTime,
    );
    expect(delRes.status).toBe('pending_deletion');

    // Replaying the same reauthToken fails
    await expect(
      authService.cancelAccountDeletion({ reauthToken: deleteReauth.reauthToken }, baseTime),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // OAuth login blocked while pending deletion
    await expect(
      authService.authenticateOAuthProfile({
        provider: 'google',
        providerAccountId: 'google-sub-111',
        email: 'oauth-a@example.com',
        emailVerified: true,
        name: 'User A',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // OAuth re-auth for cancellation restores account (User B remains unaffected)
    const cancelReauth = await authService.authenticateOAuthForReauth(
      {
        provider: 'google',
        providerAccountId: 'google-sub-111',
        email: 'oauth-a@example.com',
        emailVerified: true,
        name: 'User A',
      },
      'reauth_cancel',
      null,
      new Date(baseTime.getTime() + 5 * DAY_MS),
    );
    const cancelRes = await authService.cancelAccountDeletion(
      { reauthToken: cancelReauth.reauthToken },
      new Date(baseTime.getTime() + 5 * DAY_MS),
    );
    expect(cancelRes.cancelled).toBe(true);
    expect(cancelRes.requiresLogin).toBe(true);
    expect(cancelRes.apiKeysRemainRevoked).toBe(true);

    const bAfter = await usersService.findById(oauthB.user.id);
    expect(bAfter?.accountStatus).toBe('active');
  });

  it('cancels deletion within 30d, preserves data, keeps API keys revoked, is idempotent, and rejects after deadline', async () => {
    const t0 = new Date('2026-03-01T08:00:00.000Z');
    const { user, project, apiKey, secretKey } = await seedPasswordUserWithData('carol@example.com');

    await authService.requestAccountDeletion(
      user._id.toString(),
      { confirmation: 'DELETE', password: 'StrongPassword123!' },
      t0,
    );
    const cancelToken = extractRecoveryToken(sentEmails[0].text);

    // Validate recovery token masks full email
    const validation = await authService.validateRecoveryToken(
      cancelToken,
      new Date(t0.getTime() + 2 * DAY_MS),
    );
    expect(validation.valid).toBe(true);
    if (validation.valid) {
      expect(validation.emailHint).toBe('ca***@example.com');
      expect(validation.emailHint).not.toBe('carol@example.com');
    }

    // Wrong password cannot cancel deletion
    await expect(
      authService.cancelAccountDeletion(
        { cancelToken, password: 'WrongPassword!' },
        new Date(t0.getTime() + 2 * DAY_MS),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Cancel at day 29
    const cancelRes = await authService.cancelAccountDeletion(
      { cancelToken, password: 'StrongPassword123!' },
      new Date(t0.getTime() + 29 * DAY_MS),
    );
    expect(cancelRes.cancelled).toBe(true);
    expect(cancelRes.alreadyActive).toBe(false);
    expect(cancelRes.apiKeysRemainRevoked).toBe(true);

    // Idempotent second cancellation via email + password
    const secondCancel = await authService.cancelAccountDeletion(
      { email: 'carol@example.com', password: 'StrongPassword123!' },
      new Date(t0.getTime() + 29 * DAY_MS + 1000),
    );
    expect(secondCancel.cancelled).toBe(true);
    expect(secondCancel.alreadyActive).toBe(true);

    // Projects and traces are preserved
    expect(await projectModel.countDocuments({ _id: project._id })).toBe(1);
    expect(await connection.db!.collection('traces').countDocuments({ projectId: project._id })).toBe(1);

    // API key stays revoked even after cancellation
    const keyDoc = await apiKeyModel.findById(apiKey.id).exec();
    expect(keyDoc?.status).toBe('revoked');
    expect((await apiKeysService.verifyRawKey(secretKey)).valid).toBe(false);

    // Fresh login succeeds again and can create a brand-new API key
    const freshLogin = await authService.login({
      email: 'carol@example.com',
      password: 'StrongPassword123!',
    });
    expect(freshLogin.accessToken).toBeTruthy();

    // Schedule again and verify cancellation after 30-day deadline fails with 410 Gone
    const t2 = new Date('2026-04-01T00:00:00.000Z');
    await authService.requestAccountDeletion(
      user._id.toString(),
      { confirmation: 'DELETE', password: 'StrongPassword123!' },
      t2,
    );
    const lateCancelToken = extractRecoveryToken(sentEmails[sentEmails.length - 1].text);
    await expect(
      authService.cancelAccountDeletion(
        { cancelToken: lateCancelToken, password: 'StrongPassword123!' },
        new Date(t2.getTime() + 30 * DAY_MS + 1000),
      ),
    ).rejects.toBeInstanceOf(GoneException);
  });

  it('sends 7d & 24h reminders with SMTP failure retry, deletes after 30d with cross-user isolation, and handles concurrent runs & failure retry', async () => {
    const t0 = new Date('2026-05-01T00:00:00.000Z');
    const alice = await seedPasswordUserWithData('del-alice@example.com');
    const bob = await seedPasswordUserWithData('keep-bob@example.com');

    // Add an oauth_states row targeting Alice to confirm cleanup
    await oauthStateModel.create({
      stateHash: 'a'.repeat(64),
      provider: 'google',
      intent: 'reauth_delete',
      targetUserId: alice.user._id,
      nonceHash: 'b'.repeat(64),
      codeVerifier: 'verifier_123',
      expiresAt: new Date(t0.getTime() + 3600_000),
    });

    await authService.requestAccountDeletion(
      alice.user._id.toString(),
      { confirmation: 'DELETE', password: 'StrongPassword123!' },
      t0,
    );
    expect(sentEmails).toHaveLength(1); // Request confirmation email

    // Day 23 (~7 days remaining): simulate SMTP failure first, verify revert, then retry succeeds
    const day23 = new Date(t0.getTime() + 23 * DAY_MS);
    failNextEmail = true;
    const retryRun1 = await workerService.processScheduledDeletions(day23);
    expect(retryRun1.reminders7dSent).toBe(0);

    const retryRun2 = await workerService.processScheduledDeletions(day23);
    expect(retryRun2.reminders7dSent).toBe(1);
    expect(sentEmails[1].subject).toContain('7 days');

    // Repeating same day sends zero duplicate 7d reminders
    const repeat7d = await workerService.processScheduledDeletions(day23);
    expect(repeat7d.reminders7dSent).toBe(0);

    // Day 29 + 1h (~23 hours remaining): sends 24h reminder once
    const day29 = new Date(t0.getTime() + 29 * DAY_MS + HOUR_MS);
    const run24h = await workerService.processScheduledDeletions(day29);
    expect(run24h.reminders24hSent).toBe(1);
    expect(sentEmails[2].subject).toContain('24 hours');

    // Day 30 + 1m: simulate deletion failure, verify lock released and retry succeeds
    const day30 = new Date(t0.getTime() + 30 * DAY_MS + 60_000);
    const delSpy = jest
      .spyOn(dataDeletionService, 'deleteAccountPermanently')
      .mockRejectedValueOnce(new Error('Transient MongoDB failure'));

    const failedRun = await workerService.processScheduledDeletions(day30);
    expect(failedRun.accountsFailed).toBe(1);
    expect(failedRun.accountsDeleted).toBe(0);
    const aliceAfterFail = await userModel
      .findById(alice.user._id)
      .select('+lastDeletionError +deletionLockAcquiredAt')
      .exec();
    expect(aliceAfterFail?.accountStatus).toBe('pending_deletion');
    expect(aliceAfterFail?.deletionLockAcquiredAt).toBeNull();
    expect(aliceAfterFail?.lastDeletionError).toContain('Transient MongoDB failure');

    delSpy.mockRestore();

    // Concurrent worker runs delete Alice exactly once and send 1 final email
    const [concurrentA, concurrentB] = await Promise.all([
      workerService.processScheduledDeletions(day30),
      workerService.processScheduledDeletions(day30),
    ]);
    expect(concurrentA.accountsDeleted + concurrentB.accountsDeleted).toBe(1);
    expect(sentEmails[sentEmails.length - 1].subject).toContain('permanently deleted');

    // All of Alice's data (including oauth_states and auth_tokens) is gone
    expect(await userModel.findById(alice.user._id)).toBeNull();
    expect(await projectModel.countDocuments({ ownerId: alice.user._id })).toBe(0);
    expect(await apiKeyModel.countDocuments({ ownerId: alice.user._id })).toBe(0);
    expect(await connection.db!.collection('traces').countDocuments({ projectId: alice.project._id })).toBe(0);
    expect(await connection.db!.collection('spans').countDocuments({ projectId: alice.project._id })).toBe(0);
    expect(await connection.db!.collection('feedback').countDocuments({ userId: alice.user._id })).toBe(0);
    expect(await authTokenModel.countDocuments({ userId: alice.user._id })).toBe(0);
    expect(await oauthStateModel.countDocuments({ targetUserId: alice.user._id })).toBe(0);

    // Bob's data is 100% untouched (cross-user isolation)
    expect(await userModel.findById(bob.user._id)).not.toBeNull();
    expect(await projectModel.countDocuments({ _id: bob.project._id })).toBe(1);
    expect(await apiKeyModel.countDocuments({ _id: bob.apiKey.id })).toBe(1);
    expect(await connection.db!.collection('traces').countDocuments({ projectId: bob.project._id })).toBe(1);
    expect(await connection.db!.collection('spans').countDocuments({ projectId: bob.project._id })).toBe(1);
    expect(await connection.db!.collection('feedback').countDocuments({ userId: bob.user._id })).toBe(1);
  });

  it('rejects cancellation when the deletion worker holds an active deleting lock', async () => {
    const t0 = new Date('2026-06-01T00:00:00.000Z');
    const { user } = await seedPasswordUserWithData('race@example.com');
    await authService.requestAccountDeletion(
      user._id.toString(),
      { confirmation: 'DELETE', password: 'StrongPassword123!' },
      t0,
    );
    const token = extractRecoveryToken(sentEmails[0].text);

    await userModel.updateOne(
      { _id: user._id },
      { $set: { accountStatus: 'deleting', deletionLockAcquiredAt: t0 } },
    );

    await expect(
      authService.cancelAccountDeletion(
        { cancelToken: token, password: 'StrongPassword123!' },
        new Date(t0.getTime() + DAY_MS),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('enforces CRON_SECRET on CronSecretGuard (503 unset, 401 invalid/missing, true valid)', () => {
    const makeContext = (headers: Record<string, string>) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ headers }),
        }),
      }) as never;

    const unsetGuard = new CronSecretGuard({
      getOrThrow: () => ({ ...mockAppConfig, cronSecret: undefined }),
    } as never);
    expect(() => unsetGuard.canActivate(makeContext({}))).toThrow(ServiceUnavailableException);

    const activeGuard = new CronSecretGuard({
      getOrThrow: () => ({ ...mockAppConfig, cronSecret: 'cron_secret_xyz' }),
    } as never);
    expect(() => activeGuard.canActivate(makeContext({}))).toThrow(UnauthorizedException);
    expect(() =>
      activeGuard.canActivate(makeContext({ authorization: 'Bearer wrong' })),
    ).toThrow(UnauthorizedException);
    expect(activeGuard.canActivate(makeContext({ authorization: 'Bearer cron_secret_xyz' }))).toBe(
      true,
    );
    expect(activeGuard.canActivate(makeContext({ 'x-cron-secret': 'cron_secret_xyz' }))).toBe(true);
  });

  it('renders all 5 account deletion email templates with HTML escaping and zero secrets', () => {
    const deadline = new Date('2026-07-01T15:30:00.000Z');
    const url = 'https://ghostrequest.vercel.app/#/account/recover?token=tok_123';
    const r1 = renderAccountDeletionRequestedEmail({
      name: '<script>x</script>',
      scheduledDeletionAt: deadline,
      recoveryUrl: url,
      graceDays: 30,
    });
    const r2 = renderAccountDeletionReminderEmail({
      name: 'Ada',
      windowLabel: '7 days',
      scheduledDeletionAt: deadline,
      recoveryUrl: url,
    });
    const r3 = renderAccountDeletionReminderEmail({
      name: 'Ada',
      windowLabel: '24 hours',
      scheduledDeletionAt: deadline,
      recoveryUrl: url,
    });
    const r4 = renderAccountDeletionCancelledEmail({
      name: 'Ada',
      loginUrl: 'https://ghostrequest.vercel.app/#/auth/login',
    });
    const r5 = renderAccountPermanentlyDeletedEmail({ name: 'Ada' });

    expect(r1.html).not.toContain('<script>');
    expect(r1.html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(r2.subject).toContain('7 days');
    expect(r3.subject).toContain('24 hours');
    expect(r4.text).toContain('remain revoked');
    expect(r5.subject).toContain('permanently deleted');
  });
});
