import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RequestAccountDeletionDto {
  @ApiProperty({ example: 'DELETE', description: 'Must be exactly DELETE to confirm.' })
  @IsString()
  @Equals('DELETE', { message: 'Type DELETE exactly to confirm account deletion.' })
  confirmation!: string;

  @ApiPropertyOptional({ description: 'Current password for password-based accounts.' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({ description: 'Single-use OAuth re-authentication token.' })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  reauthToken?: string;
}

export class CancelAccountDeletionDto {
  @ApiPropertyOptional({ example: 'dev@company.dev' })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: 'Account password for fresh identity verification.' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({ description: 'Single-use OAuth re-authentication token.' })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  reauthToken?: string;

  @ApiPropertyOptional({ description: 'Single-use recovery token from deletion email.' })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  cancelToken?: string;
}

export class OAuthReauthUrlDto {
  @ApiPropertyOptional({
    enum: ['reauth_delete', 'reauth_cancel'],
    default: 'reauth_delete',
    description:
      'Re-authentication intent. reauth_delete requires a valid Bearer JWT; reauth_cancel supports account-deletion recovery after sessions are revoked.',
  })
  @IsOptional()
  @IsString()
  @IsIn(['reauth_delete', 'reauth_cancel'])
  intent?: 'reauth_delete' | 'reauth_cancel';

  @ApiPropertyOptional({
    description: 'Optional single-use recovery token to bind reauth_cancel strictly to its account.',
  })
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  cancelToken?: string;
}

