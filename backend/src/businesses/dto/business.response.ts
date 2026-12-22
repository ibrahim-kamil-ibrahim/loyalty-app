import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Business, BusinessStatus } from '../../generated/prisma/client.js';

export class BusinessResponse {
  @ApiProperty() id!: string;
  @ApiProperty() ownerId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) logoUrl!: string | null;
  @ApiPropertyOptional({ nullable: true }) category!: string | null;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiPropertyOptional({ nullable: true }) address!: string | null;
  @ApiPropertyOptional({ nullable: true }) city!: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'HH' }) customerIdPrefix!: string | null;
  @ApiProperty({ enum: ['PENDING', 'ACTIVE', 'SUSPENDED'] }) status!: BusinessStatus;
  @ApiProperty() createdAt!: string;
}

/** Public-safe projection: never returns the owner's personal data. */
export function toBusinessResponse(business: Business): BusinessResponse {
  return {
    id: business.id,
    ownerId: business.ownerId,
    name: business.name,
    logoUrl: business.logoUrl,
    category: business.category,
    description: business.description,
    address: business.address,
    city: business.city,
    customerIdPrefix: business.customerIdPrefix,
    status: business.status,
    createdAt: business.createdAt.toISOString(),
  };
}
