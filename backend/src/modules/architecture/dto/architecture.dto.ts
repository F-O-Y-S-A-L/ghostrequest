import {
  IsIn,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  IsBoolean,
  IsInt,
  Min,
  Max,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import {
  DEPENDENCY_NODE_KINDS,
  type DependencyNodeKind,
} from "../schemas/service-dependency.schema.js";

export class ArchitectureQueryDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @Transform(({ obj, key }) => {
    const raw = obj[key];

    if (raw === "true" || raw === true) return true;
    if (raw === "false" || raw === false) return false;

    return raw;
  })
  @IsBoolean()
  includeInfrastructure?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  kind?: string;

  @IsOptional()
  @IsIn(["all", "healthy", "degraded", "critical", "no_data"])
  health?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  maxNodes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  maxEdges?: number;
}

export class DiscoverDependenciesDto {
  @IsMongoId()
  projectId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  environment?: string;
}

export class CreateManualDependencyDto {
  @IsMongoId()
  projectId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  environment!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  sourceName!: string;

  @IsIn(DEPENDENCY_NODE_KINDS)
  sourceKind!: DependencyNodeKind;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  targetName!: string;

  @IsIn(DEPENDENCY_NODE_KINDS)
  targetKind!: DependencyNodeKind;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  protocol?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  sourceNamespace?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  targetNamespace?: string;
}

export class CompareServicesQueryDto extends ArchitectureQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(600)
  services?: string;
}
