import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { type Connection, Model, Types } from 'mongoose';
import { ProjectsService } from '../projects/projects.service.js';
import type { CreateApiKeyDto } from './dto/create-api-key.dto.js';
import { ApiKey, ApiKeyDocument, ApiKeyStatus } from './schemas/api-key.schema.js';

export interface MaskedApiKeyView {
  id: string;
  projectId: string;
  name: string;
  prefix: string;
  lastFour: string;
  maskedKey: string;
  status: ApiKeyStatus;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKeyView {
  apiKey: MaskedApiKeyView;
  secretKey: string;
}

export type ApiKeyVerificationResult =
  | {
      valid: true;
      apiKeyId: string;
      projectId: string;
      ownerId: string;
    }
  | {
      valid: false;
      reason: 'invalid' | 'revoked' | 'expired' | 'project_unavailable';
    };

const API_KEY_PREFIX_REGEX = /^(gr_[0-9a-f]{8})_[A-Za-z0-9_-]{20,}$/;

@Injectable()
export class ApiKeysService {
  constructor(
    @InjectModel(ApiKey.name)
    private readonly apiKeyModel: Model<ApiKeyDocument>,
    private readonly projectsService: ProjectsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  private async isOwnerActive(ownerId: string): Promise<boolean> {
    if (!this.connection?.db || !Types.ObjectId.isValid(ownerId)) {
      return true;
    }
    const owner = await this.connection.db
      .collection<{ accountStatus?: string }>('users')
      .findOne(
        { _id: new Types.ObjectId(ownerId) },
        { projection: { accountStatus: 1 } },
      );
    if (!owner) return false;
    return (owner.accountStatus ?? 'active') === 'active';
  }

  toMaskedView(doc: ApiKeyDocument): MaskedApiKeyView {
    return {
      id: doc._id.toString(),
      projectId: doc.projectId.toString(),
      name: doc.name,
      prefix: doc.prefix,
      lastFour: doc.lastFour,
      maskedKey: `${doc.prefix}••••${doc.lastFour}`,
      status: doc.status,
      lastUsedAt: doc.lastUsedAt ? doc.lastUsedAt.toISOString() : null,
      expiresAt: doc.expiresAt ? doc.expiresAt.toISOString() : null,
      revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
      createdAt: doc.createdAt.toISOString(),
    };
  }

  async generate(
    ownerId: string,
    projectId: string,
    dto: CreateApiKeyDto,
  ): Promise<CreatedApiKeyView> {
    if (!(await this.isOwnerActive(ownerId))) {
      throw new ForbiddenException(
        'Cannot generate API keys while the account is scheduled for deletion.',
      );
    }
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    if (project.status === 'archived') {
      throw new BadRequestException(
        'Cannot generate API keys for an archived project.',
      );
    }

    const rawSecret = randomBytes(32).toString('base64url');
    const prefix = `gr_${randomBytes(4).toString('hex')}`;
    const fullKey = `${prefix}_${rawSecret}`;
    const lastFour = fullKey.slice(-4);

    const keyHash = await argon2.hash(fullKey, {
      type: argon2.argon2id,
    });

    const created = new this.apiKeyModel({
      projectId: project._id,
      ownerId: new Types.ObjectId(ownerId),
      name: dto.name?.trim() || 'Default Key',
      prefix,
      lastFour,
      keyHash,
      status: 'active',
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
    });

    const saved = await created.save();

    return {
      apiKey: this.toMaskedView(saved),
      secretKey: fullKey,
    };
  }

  async list(ownerId: string, projectId: string): Promise<MaskedApiKeyView[]> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    const docs = await this.apiKeyModel
      .find({
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .sort({ createdAt: -1 })
      .exec();

    return docs.map((doc) => this.toMaskedView(doc));
  }

  async revoke(
    ownerId: string,
    projectId: string,
    keyId: string,
  ): Promise<MaskedApiKeyView> {
    const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
    if (!Types.ObjectId.isValid(keyId)) {
      throw new NotFoundException('API key not found.');
    }

    const key = await this.apiKeyModel
      .findOne({
        _id: new Types.ObjectId(keyId),
        projectId: project._id,
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();

    if (!key) {
      throw new NotFoundException('API key not found.');
    }

    if (key.status !== 'revoked') {
      key.status = 'revoked';
      key.revokedAt = new Date();
      await key.save();
    }

    return this.toMaskedView(key);
  }

  async verifyRawKey(rawKey: string | undefined): Promise<ApiKeyVerificationResult> {
    if (!rawKey || typeof rawKey !== 'string') {
      return { valid: false, reason: 'invalid' };
    }
    const trimmed = rawKey.trim();
    const match = trimmed.match(API_KEY_PREFIX_REGEX);
    if (!match) {
      return { valid: false, reason: 'invalid' };
    }
    const prefix = match[1];

    const candidates = await this.apiKeyModel
      .find({ prefix })
      .select('+keyHash')
      .exec();

    for (const candidate of candidates) {
      let verified = false;
      try {
        verified = await argon2.verify(candidate.keyHash, trimmed);
      } catch {
        verified = false;
      }
      if (!verified) {
        continue;
      }

      if (candidate.status !== 'active') {
        return { valid: false, reason: 'revoked' };
      }

      if (candidate.expiresAt && candidate.expiresAt.getTime() <= Date.now()) {
        return { valid: false, reason: 'expired' };
      }

      const ownerId = candidate.ownerId.toString();
      const projectId = candidate.projectId.toString();

      if (!(await this.isOwnerActive(ownerId))) {
        return { valid: false, reason: 'project_unavailable' };
      }

      try {
        const project = await this.projectsService.assertOwnedProject(ownerId, projectId);
        if (project.status !== 'active') {
          return { valid: false, reason: 'project_unavailable' };
        }
      } catch {
        return { valid: false, reason: 'project_unavailable' };
      }

      return {
        valid: true,
        apiKeyId: candidate._id.toString(),
        projectId,
        ownerId,
      };
    }

    return { valid: false, reason: 'invalid' };
  }

  async markUsed(keyId: string): Promise<void> {
    if (!Types.ObjectId.isValid(keyId)) return;
    await this.apiKeyModel
      .updateOne(
        { _id: new Types.ObjectId(keyId), status: 'active' },
        { $set: { lastUsedAt: new Date() } },
      )
      .exec();
  }

  async revokeAllForOwner(ownerId: string, now = new Date()): Promise<number> {
    if (!Types.ObjectId.isValid(ownerId)) return 0;
    const ownerObjId = new Types.ObjectId(ownerId);
    const result = await this.apiKeyModel
      .updateMany(
        { ownerId: ownerObjId, status: 'active' },
        { $set: { status: 'revoked', revokedAt: now } },
      )
      .exec();
    return result.modifiedCount ?? 0;
  }
}
