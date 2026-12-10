import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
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

  @ApiPropertyOptional({ example: 'client@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;
}
