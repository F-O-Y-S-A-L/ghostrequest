import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { getModelToken } from "@nestjs/mongoose";
import { Test } from "@nestjs/testing";
import * as argon2 from "argon2";
import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { AuthToken } from "../src/modules/auth/schemas/auth-token.schema.js";
import { JwtStrategy } from "../src/modules/auth/strategies/jwt.strategy.js";
import {
  EmailProviderService,
  type EmailSendRequest,
} from "../src/modules/notifications/email-provider.service.js";
import { UsersService } from "../src/modules/users/users.service.js";
import type { UserDocument } from "../src/modules/users/schemas/user.schema.js";

interface StoredToken {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: "email_verification" | "password_reset";
  tokenHash: string;
  attempts: number;
  maxAttempts: number;
  usedAt: Date | null;
  lastSentAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

describe("AuthService", () => {
  let authService: AuthService;
  let jwtService: JwtService;
  let usersService: jest.Mocked<UsersService>;
  let sentEmails: EmailSendRequest[];
  let tokenStore: StoredToken[];

  const mockConfig = {
    app: {
      nodeEnv: "test",
      port: 4000,
      appUrl: "https://ghostrequest.vercel.app",
      mongodbUri: "mongodb://127.0.0.1:27017/test",
      mongodbDbName: "test",
      corsOrigins: ["http://localhost:3000", "https://ghostrequest.vercel.app"],
      jwtAccessSecret: "test-access-secret-value-at-least-32-chars-long",
      jwtAccessExpiresIn: "15m",
      jwtRefreshSecret: "test-refresh-secret-value-at-least-32-chars-long",
      jwtRefreshExpiresIn: "7d",
      cookieSecure: false,
      cookieSameSite: "lax",
      throttleTtlMs: 60000,
      throttleLimit: 120,
      authThrottleTtlMs: 60000,
      authThrottleLimit: 10,
      swaggerEnabled: false,
      usingEphemeralJwtSecrets: false,
      emailVerificationTtlMs: 10 * 60_000,
      emailVerificationResendCooldownMs: 60_000,
      emailVerificationMaxAttempts: 5,
      passwordResetTtlMs: 30 * 60_000,
      passwordResetResendCooldownMs: 60_000,
    },
  };

  const makeUserDoc = (overrides: Record<string, unknown> = {}) => {
    const id = new Types.ObjectId();
    return {
      _id: id,
      name: "Alex Morgan",
      email: "alex@company.dev",
      organization: "Northline Labs",
      role: "Developer",
      passwordHash: null as string | null,
      emailVerified: true,
      emailVerifiedAt: new Date(),
      avatarUrl: null as string | null,
      oauthAccounts: [] as Array<{
        provider: "google" | "github";
        providerAccountId: string;
        email: string;
        linkedAt: Date;
      }>,
      tokenVersion: 0,
      refreshTokenHash: null as string | null,
      refreshTokenExpiresAt: null as Date | null,
      lastLoginAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    };
  };

  const matchFilter = (
    doc: StoredToken,
    filter: Record<string, unknown>,
  ): boolean => {
    for (const [k, v] of Object.entries(filter)) {
      if (k === "_id" && !doc._id.equals(v as Types.ObjectId)) return false;
      if (k === "userId" && !doc.userId.equals(v as Types.ObjectId))
        return false;
      if (k === "type" && doc.type !== v) return false;
      if (k === "tokenHash" && doc.tokenHash !== v) return false;
      if (k === "usedAt" && v === null && doc.usedAt !== null) return false;
      if (
        k === "expiresAt" &&
        typeof v === "object" &&
        v !== null &&
        "$gt" in v
      ) {
        const gt = (v as { $gt: Date }).$gt;
        if (doc.expiresAt.getTime() <= gt.getTime()) return false;
      }
    }
    return true;
  };

  const makeTokenModel = () => ({
    create: jest.fn(async (input: Omit<StoredToken, "_id" | "createdAt">) => {
      const doc: StoredToken = {
        ...input,
        _id: new Types.ObjectId(),
        createdAt: new Date(),
      };
      tokenStore.push(doc);
      return doc;
    }),
    findOne: jest.fn((filter: Record<string, unknown>) => {
      let sortDesc = false;
      const chain = {
        sort: () => {
          sortDesc = true;
          return chain;
        },
        exec: async () => {
          const matches = tokenStore.filter((t) => matchFilter(t, filter));
          if (matches.length === 0) return null;
          if (sortDesc) {
            matches.sort(
              (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
            );
          }
          return matches[0];
        },
      };
      return chain;
    }),
    updateOne: jest.fn(
      (
        filter: Record<string, unknown>,
        update: { $set?: Partial<StoredToken> },
      ) => ({
        exec: async () => {
          const found = tokenStore.find((t) => matchFilter(t, filter));
          if (found && update.$set) Object.assign(found, update.$set);
        },
      }),
    ),
    updateMany: jest.fn(
      (
        filter: Record<string, unknown>,
        update: { $set?: Partial<StoredToken> },
      ) => ({
        exec: async () => {
          for (const t of tokenStore) {
            if (matchFilter(t, filter) && update.$set) {
              Object.assign(t, update.$set);
            }
          }
        },
      }),
    ),
    findOneAndUpdate: jest.fn(
      (
        filter: Record<string, unknown>,
        update: { $set?: Partial<StoredToken>; $inc?: { attempts?: number } },
      ) => ({
        exec: async () => {
          const found = tokenStore.find((t) => matchFilter(t, filter));
          if (!found) return null;
          if (update.$set) Object.assign(found, update.$set);
          if (update.$inc?.attempts) found.attempts += update.$inc.attempts;
          return { ...found };
        },
      }),
    ),
  });

  beforeEach(async () => {
    sentEmails = [];
    tokenStore = [];

    const mockUsersService = {
      findByEmail: jest.fn(),
      findByEmailWithAuthSecrets: jest.fn(),
      findByEmailWithPassword: jest.fn(),
      findByOAuthAccount: jest.fn(),
      findById: jest.fn(),
      findByIdWithRefreshToken: jest.fn(),
      create: jest.fn(),
      markEmailVerified: jest.fn(),
      linkOAuthAccount: jest.fn(),
      updatePasswordAndRevokeSessions: jest.fn(),
      setRefreshToken: jest.fn(),
      toSafeView: jest.fn((u: UserDocument) => ({
        id: u._id.toString(),
        name: u.name,
        email: u.email,
        organization: u.organization,
        role: u.role,
        emailVerified: Boolean(u.emailVerified),
        avatarUrl: u.avatarUrl ?? null,
        authProviders: u.passwordHash ? ["password"] : [],
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
      })),
    };

    const mockEmailProvider = {
      isConfigured: jest.fn(() => true),
      sendEmail: jest.fn(async (req: EmailSendRequest) => {
        sentEmails.push(req);
        return {
          configured: true,
          sent: true,
          skipped: false,
          messageId: "msg-1",
        };
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        JwtService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: EmailProviderService, useValue: mockEmailProvider },
        { provide: getModelToken(AuthToken.name), useValue: makeTokenModel() },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn(() => mockConfig.app),
          },
        },
      ],
    }).compile();

    authService = moduleRef.get(AuthService);
    jwtService = moduleRef.get(JwtService);
    usersService = moduleRef.get(UsersService);
  });

  it("registers an unverified account, hashes password & 6-digit code with Argon2id, and emails the code", async () => {
    const userDoc = makeUserDoc({
      emailVerified: false,
      emailVerifiedAt: null,
    });
    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockImplementation(async (input) => {
      userDoc.passwordHash = input.passwordHash ?? null;
      userDoc.emailVerified = Boolean(input.emailVerified);
      return userDoc as never;
    });

    const result = await authService.register({
      name: "Alex Morgan",
      email: "ALEX@company.dev",
      password: "Str0ng!Password123",
      organization: "Northline Labs",
    });

    expect(result.verificationRequired).toBe(true);
    expect(result.email).toBe("alex@company.dev");
    expect(result.emailSent).toBe(true);
    expect(userDoc.emailVerified).toBe(false);
    expect(userDoc.passwordHash).toMatch(/^\$argon2id\$/);
    expect(sentEmails).toHaveLength(1);

    const codeMatch = sentEmails[0].text.match(/\b(\d{6})\b/);
    expect(codeMatch).toBeTruthy();
    const plaintextCode = codeMatch![1];

    expect(tokenStore).toHaveLength(1);
    expect(tokenStore[0].tokenHash).toMatch(/^\$argon2id\$/);
    expect(tokenStore[0].tokenHash).not.toBe(plaintextCode);
  });

  it("rejects duplicate email registration (both verified and unverified)", async () => {
    usersService.findByEmail.mockResolvedValue(
      makeUserDoc({ emailVerified: true }) as never,
    );
    await expect(
      authService.register({
        name: "Duplicate",
        email: "alex@company.dev",
        password: "Str0ng!Password123",
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    usersService.findByEmail.mockResolvedValue(
      makeUserDoc({ emailVerified: false }) as never,
    );
    await expect(
      authService.register({
        name: "Duplicate",
        email: "alex@company.dev",
        password: "Str0ng!Password123",
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("verifies a valid 6-digit code once, prevents reuse, and blocks unverified login", async () => {
    const hash = await argon2.hash("CorrectHorse!99", {
      type: argon2.argon2id,
    });
    const userDoc = makeUserDoc({
      passwordHash: hash,
      emailVerified: false,
      emailVerifiedAt: null,
    });

    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockResolvedValue(userDoc as never);
    await authService.register({
      name: "Alex Morgan",
      email: "alex@company.dev",
      password: "CorrectHorse!99",
    });

    const code = sentEmails[0].text.match(/\b(\d{6})\b/)![1];

    // Login blocked before verification
    usersService.findByEmailWithAuthSecrets.mockResolvedValue(userDoc as never);
    await expect(
      authService.login({
        email: "alex@company.dev",
        password: "CorrectHorse!99",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Wrong code decrements attempts
    const wrongCode = code === "000000" ? "111111" : "000000";
    await expect(
      authService.verifyEmail("alex@company.dev", wrongCode),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tokenStore[0].attempts).toBe(1);

    // Valid code succeeds and issues tokens
    usersService.markEmailVerified.mockImplementation(async () => {
      userDoc.emailVerified = true;
      return userDoc as never;
    });
    usersService.setRefreshToken.mockResolvedValue(undefined);

    const verified = await authService.verifyEmail("alex@company.dev", code);
    expect(verified.accessToken).toBeTruthy();
    expect(verified.user.emailVerified).toBe(true);
    expect(tokenStore[0].usedAt).not.toBeNull();

    // Reuse rejected
    await expect(
      authService.verifyEmail("alex@company.dev", code),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects expired verification codes and locks out after max incorrect attempts", async () => {
    const userDoc = makeUserDoc({ emailVerified: false });
    usersService.findByEmailWithAuthSecrets.mockResolvedValue(userDoc as never);

    // Expired code
    tokenStore.push({
      _id: new Types.ObjectId(),
      userId: userDoc._id,
      type: "email_verification",
      tokenHash: await argon2.hash("123456", { type: argon2.argon2id }),
      attempts: 0,
      maxAttempts: 5,
      usedAt: null,
      lastSentAt: new Date(Date.now() - 120_000),
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(),
    });
    await expect(
      authService.verifyEmail("alex@company.dev", "123456"),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Lockout after 5 bad attempts
    tokenStore.length = 0;
    tokenStore.push({
      _id: new Types.ObjectId(),
      userId: userDoc._id,
      type: "email_verification",
      tokenHash: await argon2.hash("654321", { type: argon2.argon2id }),
      attempts: 4,
      maxAttempts: 5,
      usedAt: null,
      lastSentAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    });
    await expect(
      authService.verifyEmail("alex@company.dev", "000000"),
    ).rejects.toBeInstanceOf(HttpException);
    expect(tokenStore[0].usedAt).not.toBeNull();
  });

  it("enforces resend cooldown and avoids email enumeration", async () => {
    // Unknown email returns neutral success
    usersService.findByEmail.mockResolvedValue(null);
    const unknownRes =
      await authService.resendVerificationCode("ghost@example.com");
    expect(unknownRes.sent).toBe(true);
    expect(sentEmails).toHaveLength(0);

    // Active cooldown blocks resend
    const userDoc = makeUserDoc({ emailVerified: false });
    usersService.findByEmail.mockResolvedValue(userDoc as never);
    tokenStore.push({
      _id: new Types.ObjectId(),
      userId: userDoc._id,
      type: "email_verification",
      tokenHash: await argon2.hash("111222", { type: argon2.argon2id }),
      attempts: 0,
      maxAttempts: 5,
      usedAt: null,
      lastSentAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    });

    await expect(
      authService.resendVerificationCode("alex@company.dev"),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it("handles forgot password without enumeration, validates reset token, and revokes sessions on reset", async () => {
    // Non-existent user gets same neutral response with no email sent
    usersService.findByEmail.mockResolvedValue(null);
    const unknown =
      await authService.requestPasswordReset("nobody@company.dev");
    expect(unknown.sent).toBe(true);
    expect(sentEmails).toHaveLength(0);

    // Existing user receives single-use SHA-256 hashed link
    const userDoc = makeUserDoc({ tokenVersion: 0 });
    usersService.findByEmail.mockResolvedValue(userDoc as never);
    const ok = await authService.requestPasswordReset("alex@company.dev");
    expect(ok.sent).toBe(true);
    expect(sentEmails).toHaveLength(1);

    const tokenMatch = sentEmails[0].text.match(/token=([^\s&]+)/);
    expect(tokenMatch).toBeTruthy();
    const rawToken = decodeURIComponent(tokenMatch![1]);
    expect(tokenStore[0].tokenHash).toBe(
      createHash("sha256").update(rawToken, "utf8").digest("hex"),
    );
    expect(tokenStore[0].tokenHash).not.toBe(rawToken);

    expect(await authService.validatePasswordResetToken(rawToken)).toEqual({
      valid: true,
    });
    expect(
      await authService.validatePasswordResetToken("invalid-short"),
    ).toEqual({
      valid: false,
      reason: "invalid",
    });

    usersService.updatePasswordAndRevokeSessions.mockImplementation(
      async (_id, newHash) => {
        userDoc.passwordHash = newHash;
        userDoc.tokenVersion += 1;
        userDoc.refreshTokenHash = null;
        return userDoc as never;
      },
    );

    const resetRes = await authService.resetPassword(
      rawToken,
      "NewStr0ng!Pass",
    );
    expect(resetRes.reset).toBe(true);
    expect(userDoc.tokenVersion).toBe(1);
    expect(userDoc.passwordHash).toMatch(/^\$argon2id\$/);

    // Used token rejected on validation and reuse
    expect(await authService.validatePasswordResetToken(rawToken)).toEqual({
      valid: false,
      reason: "used",
    });
    await expect(
      authService.resetPassword(rawToken, "Another!Pass1"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects expired password reset tokens", async () => {
    const raw = "a".repeat(40);
    tokenStore.push({
      _id: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      type: "password_reset",
      tokenHash: createHash("sha256").update(raw, "utf8").digest("hex"),
      attempts: 0,
      maxAttempts: 1,
      usedAt: null,
      lastSentAt: new Date(Date.now() - 3600_000),
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(),
    });
    expect(await authService.validatePasswordResetToken(raw)).toEqual({
      valid: false,
      reason: "expired",
    });
    await expect(
      authService.resetPassword(raw, "ValidPass!123"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("authenticates OAuth profiles safely and blocks unverified provider emails", async () => {
    // Reject unverified provider email
    usersService.findByOAuthAccount.mockResolvedValue(null);
    await expect(
      authService.authenticateOAuthProfile({
        provider: "google",
        providerAccountId: "g_123",
        email: "unverified@example.com",
        emailVerified: false,
        name: "Test",
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Safe linking against previously unverified local account clears attacker password
    const existingUnverified = makeUserDoc({
      emailVerified: false,
      passwordHash: "$argon2id$attacker",
    });
    usersService.findByEmailWithAuthSecrets.mockResolvedValue(
      existingUnverified as never,
    );
    usersService.linkOAuthAccount.mockResolvedValue({
      ...existingUnverified,
      emailVerified: true,
      passwordHash: null,
      tokenVersion: 1,
    } as never);
    usersService.setRefreshToken.mockResolvedValue(undefined);

    const linked = await authService.authenticateOAuthProfile({
      provider: "github",
      providerAccountId: "gh_42",
      email: "alex@company.dev",
      emailVerified: true,
      name: "Alex Morgan",
    });
    expect(linked.accessToken).toBeTruthy();
    expect(usersService.linkOAuthAccount).toHaveBeenCalledWith(
      existingUnverified._id.toString(),
      expect.objectContaining({
        provider: "github",
        providerAccountId: "gh_42",
      }),
      expect.objectContaining({
        markVerified: true,
        clearUnverifiedPassword: true,
      }),
    );
  });

  it("rotates refresh tokens and clears session on mismatch", async () => {
    const userDoc = makeUserDoc();
    const validRefresh = await jwtService.signAsync(
      {
        sub: userDoc._id.toString(),
        email: userDoc.email,
        jti: "j1",
        type: "refresh",
        tv: 0,
      },
      { secret: mockConfig.app.jwtRefreshSecret, expiresIn: "7d" },
    );
    const validHash = await argon2.hash(validRefresh, {
      type: argon2.argon2id,
    });

    usersService.findByIdWithRefreshToken.mockResolvedValue({
      ...userDoc,
      refreshTokenHash: validHash,
      refreshTokenExpiresAt: new Date(Date.now() + 60_000),
    } as never);
    usersService.setRefreshToken.mockResolvedValue(undefined);

    const rotated = await authService.refresh(validRefresh);
    expect(rotated.accessToken).toBeTruthy();
    expect(rotated.refreshToken).not.toBe(validRefresh);

    const badRefresh = await jwtService.signAsync(
      {
        sub: userDoc._id.toString(),
        email: userDoc.email,
        jti: "j2",
        type: "refresh",
        tv: 0,
      },
      { secret: mockConfig.app.jwtRefreshSecret, expiresIn: "7d" },
    );

    await expect(authService.refresh(badRefresh)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(usersService.setRefreshToken).toHaveBeenLastCalledWith(
      userDoc._id.toString(),
      null,
      null,
    );
  });

  it("clears refresh token on logout", async () => {
    usersService.setRefreshToken.mockResolvedValue(undefined);
    const res = await authService.logout("507f1f77bcf86cd799439011");
    expect(res).toEqual({ loggedOut: true });
    expect(usersService.setRefreshToken).toHaveBeenCalledWith(
      "507f1f77bcf86cd799439011",
      null,
      null,
    );
  });

  it("JwtStrategy rejects refresh tokens, deleted users, and stale tokenVersion", async () => {
    const activeUser = makeUserDoc({ tokenVersion: 2 });
    usersService.findById.mockImplementation(async (id: string) =>
      id === "507f1f77bcf86cd799439011" ? (activeUser as never) : null,
    );

    const strategy = new JwtStrategy(
      { getOrThrow: () => mockConfig.app } as unknown as ConfigService,
      usersService,
    );

    await expect(
      strategy.validate({
        sub: "507f1f77bcf86cd799439011",
        email: "alex@company.dev",
        type: "refresh",
        tv: 2,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      strategy.validate({
        sub: "507f1f77bcf86cd799439011",
        email: "alex@company.dev",
        type: "access",
        tv: 1,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      strategy.validate({
        sub: "507f1f77bcf86cd799439099",
        email: "deleted@company.dev",
        type: "access",
        tv: 0,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    await expect(
      strategy.validate({
        sub: "507f1f77bcf86cd799439011",
        email: "alex@company.dev",
        type: "access",
        tv: 2,
      }),
    ).resolves.toEqual({
      sub: "507f1f77bcf86cd799439011",
      email: "alex@company.dev",
    });
  });
});
