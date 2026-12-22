import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, Length, MaxLength } from 'class-validator';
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
  @ApiPropertyOptional({ nullable: true }) fullName?: string | null;
  @ApiPropertyOptional({ example: '+25191***0011' }) displayName?: string;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty({ enum: ['EN', 'AM', 'OM'] }) language!: Language;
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
