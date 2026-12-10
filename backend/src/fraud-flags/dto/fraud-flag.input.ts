import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBooleanString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { FraudFlagType } from '../../generated/prisma/client.js';

/** GET /admin/fraud-flags */
export class FraudFlagQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: FraudFlagType })
  @IsOptional()
  @IsEnum(FraudFlagType)
  type?: FraudFlagType;

  @ApiPropertyOptional({ description: '"true" = only resolved, "false" = only open.' })
  @IsOptional()
  @IsBooleanString()
  resolved?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  businessId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

/** PATCH /admin/fraud-flags/:flagId/resolve */
export class ResolveFraudFlagInput {
  @ApiProperty({ example: 'Confirmed with the business owner; legitimate event.' })
  @ApiPropertyOptional()
  @IsOptional()
  resolution?: string;
}
