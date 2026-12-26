import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AppConfig } from '../../config/app.config.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  CreateFeedbackDto,
  ListFeedbackQueryDto,
} from './dto/feedback.dto.js';
import {
  Feedback,
  FeedbackDocument,
  FeedbackStatus,
} from './schemas/feedback.schema.js';

export interface FeedbackView {
  id: string;
  category: string;
  title: string;
  description: string;
  userId: string;
  projectId: string | null;
  appVersion: string;
  status: FeedbackStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedFeedbackView {
  items: FeedbackView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Scrub accidental secrets (Ghost Request API keys, bearer tokens, control chars)
 * before storing user-submitted feedback text.
 */
function sanitizeFeedbackText(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/gr_[a-fA-F0-9]{8}_[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .trim();
}

@Injectable()
export class FeedbackService {
  private readonly appConfig: AppConfig;

  constructor(
    @InjectModel(Feedback.name)
    private readonly feedbackModel: Model<FeedbackDocument>,
    private readonly projectsService: ProjectsService,
    configService: ConfigService,
  ) {
    this.appConfig = configService.getOrThrow<AppConfig>('app');
  }

  isAdminEmail(email: string): boolean {
    const normalized = email.trim().toLowerCase();
    return (
      this.appConfig.betaAdminEmails.length > 0 &&
      this.appConfig.betaAdminEmails.includes(normalized)
    );
  }

  assertAdmin(email: string): void {
    if (!this.isAdminEmail(email)) {
      throw new ForbiddenException(
        'Administrator access is required to manage beta feedback.',
      );
    }
  }

  private toView(doc: FeedbackDocument): FeedbackView {
    return {
      id: doc._id.toString(),
      category: doc.category,
      title: doc.title,
      description: doc.description,
      userId: doc.userId.toString(),
      projectId: doc.projectId ? doc.projectId.toString() : null,
      appVersion: doc.appVersion,
      status: doc.status,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async create(userId: string, dto: CreateFeedbackDto): Promise<FeedbackView> {
    let projectObjectId: Types.ObjectId | null = null;
    if (dto.projectId) {
      const owned = await this.projectsService.assertOwnedProject(
        userId,
        dto.projectId,
      );
      projectObjectId = owned._id;
    }

    const saved = await new this.feedbackModel({
      category: dto.category,
      title: sanitizeFeedbackText(dto.title),
      description: sanitizeFeedbackText(dto.description),
      userId: new Types.ObjectId(userId),
      projectId: projectObjectId,
      appVersion: (dto.appVersion?.trim() || this.appConfig.appVersion).slice(0, 64),
      status: 'open',
    }).save();

    return this.toView(saved);
  }

  async listMine(
    userId: string,
    query: ListFeedbackQueryDto,
  ): Promise<PaginatedFeedbackView> {
    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(userId),
    };
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;

    return this.paginate(filter, query);
  }

  async listAllForAdmin(
    adminEmail: string,
    query: ListFeedbackQueryDto,
  ): Promise<PaginatedFeedbackView> {
    this.assertAdmin(adminEmail);
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;

    return this.paginate(filter, query);
  }

  async updateStatusForAdmin(
    adminEmail: string,
    feedbackId: string,
    status: FeedbackStatus,
  ): Promise<FeedbackView> {
    this.assertAdmin(adminEmail);
    if (!Types.ObjectId.isValid(feedbackId)) {
      throw new NotFoundException('Feedback entry not found.');
    }
    const updated = await this.feedbackModel
      .findByIdAndUpdate(
        feedbackId,
        { $set: { status } },
        { new: true },
      )
      .exec();

    if (!updated) {
      throw new NotFoundException('Feedback entry not found.');
    }
    return this.toView(updated);
  }

  private async paginate(
    filter: Record<string, unknown>,
    query: ListFeedbackQueryDto,
  ): Promise<PaginatedFeedbackView> {
    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.feedbackModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.feedbackModel.countDocuments(filter).exec(),
    ]);
    return {
      items: docs.map((d) => this.toView(d)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }
}
