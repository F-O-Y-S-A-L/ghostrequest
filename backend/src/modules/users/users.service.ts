import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { OAuthAccount, OAuthProvider, User, UserDocument } from './schemas/user.schema.js';

export type AuthProviderKind = 'password' | OAuthProvider;

export type AccountStatus = 'active' | 'pending_deletion' | 'deleting';

export interface SafeUserView {
  id: string;
  name: string;
  email: string;
  organization: string;
  role: string;
  emailVerified: boolean;
  avatarUrl: string | null;
  authProviders: AuthProviderKind[];
  accountStatus: AccountStatus;
  deletionRequestedAt: string | null;
  scheduledDeletionAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  toSafeView(user: UserDocument): SafeUserView {
    const authProviders: AuthProviderKind[] = [];
    // If passwordHash was selected on this document, accurately reflect password login availability.
    if (user.passwordHash) {
      authProviders.push('password');
    }
    const linked = Array.isArray(user.oauthAccounts) ? user.oauthAccounts : [];
    for (const acc of linked) {
      if (!authProviders.includes(acc.provider)) {
        authProviders.push(acc.provider);
      }
    }

    const fallbackTimestamp = new Date(0).toISOString();

    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      organization: user.organization,
      role: user.role,
      emailVerified: Boolean(user.emailVerified),
      avatarUrl: user.avatarUrl ?? null,
      authProviders,
      accountStatus: user.accountStatus ?? 'active',
      deletionRequestedAt: user.deletionRequestedAt
        ? user.deletionRequestedAt.toISOString()
        : null,
      scheduledDeletionAt: user.scheduledDeletionAt
        ? user.scheduledDeletionAt.toISOString()
        : null,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt ? user.createdAt.toISOString() : fallbackTimestamp,
      updatedAt: user.updatedAt ? user.updatedAt.toISOString() : fallbackTimestamp,
    };
  }

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.toLowerCase().trim() })
      .exec();
  }

  async findByEmailWithAuthSecrets(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.toLowerCase().trim() })
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async findByEmailWithPassword(email: string): Promise<UserDocument | null> {
    return this.findByEmailWithAuthSecrets(email);
  }

  async findByOAuthAccount(
    provider: OAuthProvider,
    providerAccountId: string,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOne({
        oauthAccounts: {
          $elemMatch: { provider, providerAccountId },
        },
      })
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.userModel.findById(id).select('+tokenVersion').exec();
  }

  async findByIdWithRefreshToken(id: string): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.userModel
      .findById(id)
      .select('+passwordHash +refreshTokenHash +refreshTokenExpiresAt +tokenVersion')
      .exec();
  }

  async create(input: {
    name: string;
    email: string;
    organization?: string;
    role?: string;
    passwordHash?: string | null;
    emailVerified?: boolean;
    avatarUrl?: string | null;
    oauthAccount?: OAuthAccount;
  }): Promise<UserDocument> {
    const emailVerified = Boolean(input.emailVerified);
    const created = new this.userModel({
      name: input.name.trim(),
      email: input.email.toLowerCase().trim(),
      organization: input.organization?.trim() || 'Personal Workspace',
      role: input.role?.trim() || 'Developer',
      passwordHash: input.passwordHash ?? null,
      emailVerified,
      emailVerifiedAt: emailVerified ? new Date() : null,
      avatarUrl: input.avatarUrl ?? null,
      oauthAccounts: input.oauthAccount ? [input.oauthAccount] : [],
      tokenVersion: 0,
      refreshTokenHash: null,
      refreshTokenExpiresAt: null,
      lastLoginAt: emailVerified ? new Date() : null,
    });
    return created.save();
  }

  async markEmailVerified(userId: string): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    return this.userModel
      .findByIdAndUpdate(
        userId,
        {
          $set: {
            emailVerified: true,
            emailVerifiedAt: new Date(),
          },
        },
        { new: true },
      )
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async linkOAuthAccount(
    userId: string,
    account: OAuthAccount,
    options: {
      avatarUrl?: string | null;
      markVerified?: boolean;
      clearUnverifiedPassword?: boolean;
    } = {},
  ): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(userId)) return null;

    const setFields: Record<string, unknown> = {};
    if (options.avatarUrl) {
      setFields.avatarUrl = options.avatarUrl;
    }
    if (options.markVerified) {
      setFields.emailVerified = true;
      setFields.emailVerifiedAt = new Date();
    }
    if (options.clearUnverifiedPassword) {
      // Prevent pre-account takeover if an attacker previously registered this email unverified.
      setFields.passwordHash = null;
      setFields.refreshTokenHash = null;
      setFields.refreshTokenExpiresAt = null;
    }

    const update: Record<string, unknown> = {
      $push: { oauthAccounts: account },
    };
    if (Object.keys(setFields).length > 0) {
      update.$set = setFields;
    }
    if (options.clearUnverifiedPassword) {
      update.$inc = { tokenVersion: 1 };
    }

    // Normalize legacy documents where oauthAccounts was explicitly saved as null.
    await this.userModel
      .updateOne(
        { _id: new Types.ObjectId(userId), oauthAccounts: null },
        { $set: { oauthAccounts: [] } },
      )
      .exec();

    return this.userModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(userId),
          oauthAccounts: {
            $not: { $elemMatch: { provider: account.provider } },
          },
        },
        update,
        { new: true },
      )
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async updatePasswordAndRevokeSessions(
    userId: string,
    passwordHash: string,
    markEmailVerified = true,
  ): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const setFields: Record<string, unknown> = {
      passwordHash,
      refreshTokenHash: null,
      refreshTokenExpiresAt: null,
    };
    if (markEmailVerified) {
      setFields.emailVerified = true;
      setFields.emailVerifiedAt = new Date();
    }
    return this.userModel
      .findByIdAndUpdate(
        userId,
        {
          $set: setFields,
          $inc: { tokenVersion: 1 },
        },
        { new: true },
      )
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async setRefreshToken(
    userId: string,
    refreshTokenHash: string | null,
    expiresAt: Date | null,
    updateLastLogin = false,
  ): Promise<void> {
    const update: Record<string, unknown> = {
      refreshTokenHash,
      refreshTokenExpiresAt: expiresAt,
    };
    if (updateLastLogin) {
      update.lastLoginAt = new Date();
    }
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { $set: update }).exec();
  }

  async scheduleAccountDeletion(
    userId: string,
    requestedAt: Date,
    scheduledDeletionAt: Date,
  ): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    // Atomic predicate guarantees duplicate deletion requests cannot overwrite the deadline.
    return this.userModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(userId),
          $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }],
        },
        {
          $set: {
            accountStatus: 'pending_deletion',
            deletionRequestedAt: requestedAt,
            scheduledDeletionAt,
            deletionReminder7dSentAt: null,
            deletionReminder24hSentAt: null,
            deletionLockAcquiredAt: null,
            lastDeletionError: null,
            refreshTokenHash: null,
            refreshTokenExpiresAt: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { new: true },
      )
      .select('+passwordHash +tokenVersion')
      .exec();
  }

  async cancelAccountDeletion(userId: string, now = new Date()): Promise<UserDocument | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    // Atomic guard ensures cancellation cannot race past the deadline or a running deletion worker.
    return this.userModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(userId),
          accountStatus: 'pending_deletion',
          scheduledDeletionAt: { $gt: now },
        },
        {
          $set: {
            accountStatus: 'active',
            deletionRequestedAt: null,
            scheduledDeletionAt: null,
            deletionReminder7dSentAt: null,
            deletionReminder24hSentAt: null,
            deletionLockAcquiredAt: null,
            lastDeletionError: null,
            refreshTokenHash: null,
            refreshTokenExpiresAt: null,
          },
          $inc: { tokenVersion: 1 },
        },
        { new: true },
      )
      .select('+passwordHash +tokenVersion')
      .exec();
  }
}
