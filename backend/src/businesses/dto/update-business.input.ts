import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUrl, Length, Matches, MaxLength } from 'class-validator';
import { BUSINESS_CATEGORIES, normalizeBusinessCategory } from '../../common/categories.js';

/** PATCH /businesses/:businessId — owner edits their own profile. */
export class UpdateBusinessInput {
  @ApiPropertyOptional({ example: 'History Hotel' })
  @IsOptional()
  @IsString()
  @Length(2, 160)
  name?: string;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/logo.png' })
  @IsOptional()
  @IsUrl()
  logoUrl?: string;

  @ApiPropertyOptional({ enum: BUSINESS_CATEGORIES, example: 'hotel' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? (normalizeBusinessCategory(value) ?? value.trim()) : value,
  )
  @IsString()
  @IsIn(BUSINESS_CATEGORIES)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;

  @ApiPropertyOptional({ example: 'Bole Road, near Edna Mall' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;

  @ApiPropertyOptional({ example: 'Addis Ababa' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({
    example: 'HH',
    description: '2-letter uppercase prefix for auto-generated Customer IDs (e.g. HH -> HH-AA001).',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{2}$/, { message: 'customerIdPrefix must be 2 letters (e.g. HH)' })
  customerIdPrefix?: string;
}
