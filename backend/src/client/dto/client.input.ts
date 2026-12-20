import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsOptional, IsString, Length, MaxLength, ValidateIf } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { Language } from '../../generated/prisma/client.js';

/** GET /client/businesses */
export class ClientBusinessQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches name or description (case-insensitive).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ example: 'Addis Ababa' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;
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
