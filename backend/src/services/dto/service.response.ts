import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { ServiceStatus } from '../../generated/prisma/client.js';

/** GET /businesses/:businessId/services (owner view includes inactive rows). */
export class ServiceQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: ServiceStatus })
  @IsOptional()
  @IsEnum(ServiceStatus)
  status?: ServiceStatus;

  @ApiPropertyOptional({ description: 'Matches name (case-insensitive).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

/** Response shape for one service. */
export class ServiceResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty() priceCoins!: number;
  @ApiPropertyOptional({ nullable: true, description: 'null = unlimited.' }) stock!: number | null;
  @ApiPropertyOptional({ nullable: true }) imageUrl!: string | null;
  @ApiProperty({ enum: ServiceStatus }) status!: ServiceStatus;
  @ApiProperty() createdAt!: string;
}

export function toServiceResponse(service: {
  id: string;
  businessId: string;
  name: string;
  description: string | null;
  priceCoins: number;
  stock: number | null;
  imageUrl: string | null;
  status: ServiceStatus;
  createdAt: Date;
}): ServiceResponse {
  return {
    id: service.id,
    businessId: service.businessId,
    name: service.name,
    description: service.description,
    priceCoins: service.priceCoins,
    stock: service.stock,
    imageUrl: service.imageUrl,
    status: service.status,
    createdAt: service.createdAt.toISOString(),
  };
}
