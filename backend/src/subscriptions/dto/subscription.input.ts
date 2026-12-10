import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { Plan, SubscriptionStatus } from '../../generated/prisma/client.js';

/** POST /admin/businesses/:businessId/subscriptions */
export class CreateSubscriptionInput {
  @ApiProperty({ enum: Plan })
  @IsEnum(Plan)
  plan!: Plan;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z' })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ example: '2027-12-01T00:00:00.000Z' })
  @IsDateString()
  endsAt!: string;
}

/** PATCH /admin/subscriptions/:subscriptionId */
export class UpdateSubscriptionInput {
  @ApiPropertyOptional({ enum: Plan })
  @IsOptional()
  @IsEnum(Plan)
  plan?: Plan;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({ enum: SubscriptionStatus })
  @IsOptional()
  @IsEnum(SubscriptionStatus)
  status?: SubscriptionStatus;
}
