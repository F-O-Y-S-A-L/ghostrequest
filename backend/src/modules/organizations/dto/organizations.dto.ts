import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ORGANIZATION_ROLES,
  type OrganizationRole,
} from '../schemas/organization-member.schema.js';

export class CreateOrganizationDto {
  @ApiProperty({ example: 'Acme Engineering', minLength: 2, maxLength: 120 })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateOrganizationDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 120 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class InviteMemberDto {
  @ApiProperty({ example: 'dev@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ enum: ['ADMIN', 'DEVELOPER', 'VIEWER'] })
  @IsIn(['ADMIN', 'DEVELOPER', 'VIEWER'])
  role!: Exclude<OrganizationRole, 'OWNER'>;

  @ApiPropertyOptional({ default: 7, minimum: 1, maximum: 30 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expiresInDays?: number;
}

export class AcceptInviteDto {
  @ApiProperty({ description: 'Raw invitation token issued when the invite was created.' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token!: string;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: ORGANIZATION_ROLES })
  @IsIn(['ADMIN', 'DEVELOPER', 'VIEWER'])
  role!: Exclude<OrganizationRole, 'OWNER'>;
}
