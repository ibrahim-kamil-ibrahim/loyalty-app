import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { BusinessStatus } from '../../generated/prisma/client.js';

/** GET /admin/businesses?status=&search=&cursor=&limit= */
export class AdminBusinessQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: BusinessStatus })
  @IsOptional()
  @IsEnum(BusinessStatus)
  status?: BusinessStatus;

  @ApiPropertyOptional({ description: 'Matches name or city (case-insensitive).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}
