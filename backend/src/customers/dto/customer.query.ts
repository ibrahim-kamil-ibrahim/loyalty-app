import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import type { Language } from '../../generated/prisma/client.js';

export const CUSTOMER_SORT_OPTIONS = [
  'newest',
  'oldest',
  'highest_balance',
  'lowest_balance',
  'name_asc',
] as const;
export type CustomerSortOption = (typeof CUSTOMER_SORT_OPTIONS)[number];

/** Visit frequency, derived from EARN transactions for the business:
 * WEEKLY = ≥1 EARN in the last 7 days, MONTHLY = ≥1 in the last 30 days but
 * none in the last 7, INACTIVE = none in the last 30 days. */
export const CUSTOMER_FREQUENCY_OPTIONS = ['WEEKLY', 'MONTHLY', 'INACTIVE'] as const;
export type CustomerFrequencyOption = (typeof CUSTOMER_FREQUENCY_OPTIONS)[number];

/** GET /businesses/:businessId/customers */
export class CustomerQuery extends PaginationQuery {
  @ApiPropertyOptional({ description: 'Matches phone, Customer ID, name, or email.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  search?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_FREQUENCY_OPTIONS })
  @IsOptional()
  @IsIn(CUSTOMER_FREQUENCY_OPTIONS)
  frequency?: CustomerFrequencyOption;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'LOCKED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'LOCKED'])
  status?: 'ACTIVE' | 'LOCKED';

  @ApiPropertyOptional({ enum: ['CLAIMED', 'UNCLAIMED'] })
  @IsOptional()
  @IsIn(['CLAIMED', 'UNCLAIMED'])
  claimed?: 'CLAIMED' | 'UNCLAIMED';

  @ApiPropertyOptional({ enum: ['EN', 'AM', 'OM', 'SO'] })
  @IsOptional()
  @IsIn(['EN', 'AM', 'OM', 'SO'])
  language?: Language;

  @ApiPropertyOptional({ enum: ['ENABLED', 'OPTED_OUT'] })
  @IsOptional()
  @IsIn(['ENABLED', 'OPTED_OUT'])
  smsOptOut?: 'ENABLED' | 'OPTED_OUT';

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minBalance?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxBalance?: number;

  @ApiPropertyOptional({ description: 'Joined on or after (ISO date).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'Joined on or before (ISO date).' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: CUSTOMER_SORT_OPTIONS, default: 'newest' })
  @IsOptional()
  @IsIn(CUSTOMER_SORT_OPTIONS)
  sort?: CustomerSortOption;
}

export class CustomerSummary {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '+251911000011' }) phone!: string;
  @ApiPropertyOptional({ nullable: true }) fullName?: string | null;
  @ApiPropertyOptional({ example: '+25191***0011' }) displayName?: string;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty({ enum: ['EN', 'AM', 'OM', 'SO'] }) language!: Language;
  @ApiPropertyOptional() claimed?: boolean;
  @ApiPropertyOptional() smsOptOut?: boolean;
}

/**
 * Redeem-activation state of one wallet. Phase 1: this is owner-visible and
 * manually settable only — the lock is NOT enforced until Phase 2 ships.
 */
export class CustomerWalletState {
  @ApiProperty({ example: 30, description: 'Cached balance for this business.' })
  balance!: number;
  @ApiProperty({
    description: 'Whether the wallet is redeem-active (activatedAt set). Sticky once true.',
  })
  activated!: boolean;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 1000,
    description: 'The business redeemActivationCoins threshold; null = no threshold.',
  })
  threshold!: number | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 970,
    description:
      'Coins still needed to reach the threshold; null when there is no threshold or the wallet is already activated.',
  })
  coinsToActivate!: number | null;
}

export class CustomerWalletResponse {
  @ApiProperty({ type: CustomerSummary }) customer!: CustomerSummary;
  @ApiProperty({ example: 30, description: 'Cached balance for this business.' })
  balance!: number;
  @ApiPropertyOptional({ nullable: true, example: 'HH-AA001' })
  customerCode!: string | null;
  @ApiProperty({ description: 'When the customer joined (wallet row created).' })
  joinedAt!: string;
  @ApiProperty({
    type: CustomerWalletState,
    description: 'Redeem-activation wallet state (Phase 1: visible + manually settable).',
  })
  wallet!: CustomerWalletState;
}

/** POST /businesses/:businessId/customers */
export class AddCustomerInput {
  @ApiProperty({ example: '0911223344', description: 'Ethiopian mobile number (OTP not required).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @ApiPropertyOptional({ example: 'Abebe Bikila' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fullName?: string;

  @ApiPropertyOptional({ example: 0, minimum: 0, maximum: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  initialCoins?: number;

  @ApiPropertyOptional({ enum: ['EN', 'AM', 'OM', 'SO'], default: 'EN' })
  @IsOptional()
  @IsIn(['EN', 'AM', 'OM', 'SO'])
  language?: Language;
}

/** POST /businesses/:businessId/customers/:customerId/activate-wallet */
export class ActivateWalletInput {
  @ApiProperty({
    example: 'Customer verified in person; activating early at the owner’s discretion.',
    description: 'Why this wallet is being activated (recorded in the audit log).',
  })
  @IsString()
  @Length(3, 500)
  reason!: string;
}

/** POST /businesses/:businessId/customers/:customerId/sms-opt-out */
export class SmsOptOutInput {
  @ApiProperty({ example: true })
  @IsBoolean()
  optOut!: boolean;
}
