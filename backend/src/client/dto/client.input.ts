import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { BUSINESS_CATEGORIES, normalizeBusinessCategory } from '../../common/categories.js';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { Language } from '../../generated/prisma/client.js';

export const DISCOVER_SORT_FIELDS = [
  'name',
  'servicePrice',
  'etbPerCoin',
  'joinBonus',
] as const;
export type DiscoverSortField = (typeof DISCOVER_SORT_FIELDS)[number];

const toOptionalBoolean = ({ value }: { value: unknown }): unknown => {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
};

/** GET /client/businesses */
export class ClientBusinessQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches business name (case-insensitive).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ example: 'Addis Ababa' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({ enum: BUSINESS_CATEGORIES })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? (normalizeBusinessCategory(value) ?? value.trim()) : value,
  )
  @IsString()
  @IsIn(BUSINESS_CATEGORIES)
  category?: string;

  @ApiPropertyOptional({ description: 'true = joined businesses, false = not joined.' })
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  joined?: boolean;

  @ApiPropertyOptional({
    description: 'true = businesses where this wallet can afford at least one active service.',
  })
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  affordable?: boolean;

  @ApiPropertyOptional({ enum: DISCOVER_SORT_FIELDS })
  @IsOptional()
  @IsIn(DISCOVER_SORT_FIELDS)
  sortBy?: DiscoverSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';
}

/** GET /client/businesses/:businessId/services */
export class ClientCatalogQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches service name.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

/** PATCH /client/profile */
export class UpdateProfileInput {
  @ApiPropertyOptional({ enum: Language })
  @IsOptional()
  @IsEnum(Language)
  language?: Language;

  @ApiPropertyOptional({ example: 'Selam Tesfaye', minLength: 1, maxLength: 80 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 80)
  fullName?: string;

  @ApiPropertyOptional({ example: 'client@example.com', nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsEmail()
  email?: string | null;

  @ApiPropertyOptional({ example: 'Coffee lover in Addis.', maxLength: 160, nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(160)
  bio?: string | null;
}
