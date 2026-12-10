import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { FraudFlag, FraudFlagType } from '../../generated/prisma/client.js';

export class FraudFlagResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() customerId!: string;
  @ApiPropertyOptional({ nullable: true }) staffId!: string | null;
  @ApiPropertyOptional({ nullable: true }) transactionId!: string | null;
  @ApiProperty({ enum: ['EARN_VELOCITY', 'HIGH_EARN_AMOUNT'] }) type!: FraudFlagType;
  @ApiProperty({ description: 'Rule inputs at flag time.' }) metadata!: Record<string, unknown>;
  @ApiPropertyOptional({ nullable: true }) resolvedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) resolvedBy!: string | null;
  @ApiPropertyOptional({ nullable: true }) resolution!: string | null;
  @ApiProperty() createdAt!: string;
}

export function toFraudFlagResponse(flag: FraudFlag): FraudFlagResponse {
  return {
    id: flag.id,
    businessId: flag.businessId,
    customerId: flag.customerId,
    staffId: flag.staffId,
    transactionId: flag.transactionId,
    type: flag.type,
    metadata: (flag.metadata ?? {}) as Record<string, unknown>,
    resolvedAt: flag.resolvedAt?.toISOString() ?? null,
    resolvedBy: flag.resolvedBy,
    resolution: flag.resolution,
    createdAt: flag.createdAt.toISOString(),
  };
}
