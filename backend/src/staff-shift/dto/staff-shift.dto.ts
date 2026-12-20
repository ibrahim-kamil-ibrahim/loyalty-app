import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import type {
  BusinessStatus,
  RedemptionStatus,
  TransactionType,
} from '../../generated/prisma/client.js';

/** GET /staff/shift */
export class StaffShiftQuery extends PaginationQuery {}

/** GET /staff/redemptions/lookup */
export class RedemptionLookupQuery {
  @ApiProperty({ example: 'K7M2PQX4TA' })
  @IsString()
  @Length(6, 32)
  code!: string;
}

export class StaffBusinessResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) city!: string | null;
  @ApiProperty({ enum: ['PENDING', 'ACTIVE', 'SUSPENDED'] }) status!: BusinessStatus;
}

export class StaffCoinRuleResponse {
  @ApiProperty({ example: '100.00' }) etbPerCoin!: string;
  @ApiProperty({ example: '1.00' }) bonusMultiplier!: string;
  @ApiProperty() coinExpiryDays!: number;
  @ApiProperty() dailyLimitPerCustomer!: number;
  @ApiPropertyOptional({
    type: String,
    example: '500.00',
    description: 'Minimum ETB purchase to earn coins; null = no minimum.',
    nullable: true,
  })
  minPurchaseEtb!: string | null;
  @ApiPropertyOptional({
    type: Number,
    example: 100,
    description: 'Cap on coins awarded in one earn; null = no cap.',
    nullable: true,
  })
  maxCoinsPerTransaction!: number | null;
  @ApiPropertyOptional({
    type: Number,
    example: 500,
    description: 'Cap on the client coin balance at this business; null = no cap.',
    nullable: true,
  })
  maxWalletBalance!: number | null;
  @ApiProperty() active!: boolean;
}

export class StaffShiftTotals {
  @ApiProperty({ example: 120, description: 'Coins this staff member awarded today.' })
  earnedCoins!: number;
  @ApiProperty({ example: 25, description: 'Coins this staff member redeemed today.' })
  redeemedCoins!: number;
  @ApiProperty({ example: 6 }) earnCount!: number;
  @ApiProperty({ example: 1 }) redeemCount!: number;
  @ApiProperty({ example: 95, description: 'earnedCoins - redeemedCoins.' }) netCoins!: number;
}

export class StaffTransactionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'] }) type!: TransactionType;
  @ApiProperty({ example: 20 }) coins!: number;
  @ApiPropertyOptional({ nullable: true }) amountEtb!: string | null;
  @ApiProperty() customerId!: string;
  @ApiProperty() customerPhone!: string;
  @ApiProperty() createdAt!: string;
}

export class StaffShiftResponse {
  @ApiProperty({ type: StaffBusinessResponse }) business!: StaffBusinessResponse;
  @ApiPropertyOptional({ type: StaffCoinRuleResponse, nullable: true })
  coinRule!: StaffCoinRuleResponse | null;
  @ApiProperty({ type: StaffShiftTotals }) totals!: StaffShiftTotals;
  @ApiProperty({ type: [StaffTransactionResponse] }) transactions!: StaffTransactionResponse[];
  @ApiProperty({ nullable: true }) nextCursor!: string | null;
}

export class RedemptionLookupResponse {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: ['PENDING', 'USED', 'EXPIRED', 'CANCELLED'] })
  status!: RedemptionStatus;
  @ApiProperty() serviceName!: string;
  @ApiProperty() priceCoins!: number;
  @ApiProperty() expiresAt!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty() customerPhone!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({
    example: false,
    description: 'True when the customer wallet has not reached the business activation threshold.',
  })
  locked!: boolean;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: null,
    description: 'Coins still needed to unlock redeeming when locked; null otherwise.',
  })
  coinsNeeded!: number | null;
}
