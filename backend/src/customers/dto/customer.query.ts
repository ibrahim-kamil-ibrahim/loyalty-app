import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import type { Language } from '../../generated/prisma/client.js';

/** GET /businesses/:businessId/customers */
export class CustomerQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches the customer phone (prefix, case-insensitive).' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  search?: string;
}

export class CustomerSummary {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '+251911000011' }) phone!: string;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty({ enum: ['EN', 'AM', 'OM'] }) language!: Language;
}

export class CustomerWalletResponse {
  @ApiProperty({ type: CustomerSummary }) customer!: CustomerSummary;
  @ApiProperty({ example: 30, description: 'Cached balance for this business.' }) balance!: number;
  @ApiProperty({ description: 'When the customer joined (wallet row created).' }) joinedAt!: string;
}
