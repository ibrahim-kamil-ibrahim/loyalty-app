import { ApiProperty } from '@nestjs/swagger';
import type { Plan, Subscription, SubscriptionStatus } from '../../generated/prisma/client.js';

export class SubscriptionResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({ enum: ['FREE', 'STANDARD', 'PREMIUM'] }) plan!: Plan;
  @ApiProperty() startsAt!: string;
  @ApiProperty() endsAt!: string;
  @ApiProperty({ enum: ['ACTIVE', 'EXPIRED', 'CANCELLED'] }) status!: SubscriptionStatus;
  @ApiProperty() createdAt!: string;
}

export function toSubscriptionResponse(subscription: Subscription): SubscriptionResponse {
  return {
    id: subscription.id,
    businessId: subscription.businessId,
    plan: subscription.plan,
    startsAt: subscription.startsAt.toISOString(),
    endsAt: subscription.endsAt.toISOString(),
    status: subscription.status,
    createdAt: subscription.createdAt.toISOString(),
  };
}
