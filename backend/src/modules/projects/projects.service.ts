import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';
import type { CreateProjectDto } from './dto/create-project.dto.js';
import type { ListProjectsQueryDto } from './dto/list-projects-query.dto.js';
import type { UpdateProjectDto } from './dto/update-project.dto.js';
import { Project, ProjectDocument, ProjectStatus } from './schemas/project.schema.js';

export interface ProjectView {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  status: ProjectStatus;
  archivedAt: string | null;
  slowTraceThresholdMs: number | null;
  traceRetentionDays: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedProjectsView {
  items: ProjectView[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name)
    private readonly projectModel: Model<ProjectDocument>,
  ) {}

  toView(doc: ProjectDocument): ProjectView {
    return {
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
      description: doc.description,
      ownerId: doc.ownerId.toString(),
      status: doc.status,
      archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
      slowTraceThresholdMs: doc.slowTraceThresholdMs ?? null,
      traceRetentionDays: doc.traceRetentionDays ?? null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  private slugify(name: string): string {
    const base = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);
    const suffix = randomBytes(2).toString('hex');
    return `${base || 'project'}-${suffix}`;
  }

  async create(ownerId: string, dto: CreateProjectDto): Promise<ProjectView> {
    const created = new this.projectModel({
      name: dto.name.trim(),
      slug: this.slugify(dto.name),
      description: (dto.description ?? '').trim(),
      ownerId: new Types.ObjectId(ownerId),
      status: 'active',
      archivedAt: null,
    });
    const saved = await created.save();
    return this.toView(saved);
  }

  async list(
    ownerId: string,
    query: ListProjectsQueryDto,
  ): Promise<PaginatedProjectsView> {
    const filter: Record<string, unknown> = {
      ownerId: new Types.ObjectId(ownerId),
    };
    if (query.status !== 'all') {
      filter.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const [docs, total] = await Promise.all([
      this.projectModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .exec(),
      this.projectModel.countDocuments(filter).exec(),
    ]);

    return {
      items: docs.map((doc) => this.toView(doc)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async assertOwnedProject(
    ownerId: string,
    projectId: string,
  ): Promise<ProjectDocument> {
    if (!Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('Project not found.');
    }
    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        ownerId: new Types.ObjectId(ownerId),
      })
      .exec();

    if (!project) {
      throw new NotFoundException('Project not found.');
    }
    return project;
  }

  async findOne(ownerId: string, projectId: string): Promise<ProjectView> {
    const project = await this.assertOwnedProject(ownerId, projectId);
    return this.toView(project);
  }

  async update(
    ownerId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectView> {
    const project = await this.assertOwnedProject(ownerId, projectId);
    if (dto.name !== undefined) {
      project.name = dto.name.trim();
    }
    if (dto.description !== undefined) {
      project.description = dto.description.trim();
    }
    if (dto.slowTraceThresholdMs !== undefined) {
      project.slowTraceThresholdMs = dto.slowTraceThresholdMs;
    }
    if (dto.traceRetentionDays !== undefined) {
      project.traceRetentionDays = dto.traceRetentionDays;
    }
    const saved = await project.save();
    return this.toView(saved);
  }

  async archive(ownerId: string, projectId: string): Promise<ProjectView> {
    const project = await this.assertOwnedProject(ownerId, projectId);
    if (project.status !== 'archived') {
      project.status = 'archived';
      project.archivedAt = new Date();
      await project.save();
    }
    return this.toView(project);
  }
}
