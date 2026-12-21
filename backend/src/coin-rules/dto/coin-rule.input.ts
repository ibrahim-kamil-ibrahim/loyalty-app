import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

const DECIMAL_12_2 = /^\d{1,10}(\.\d{1,2})?$/;
const DECIMAL_4_2 = /^\d{1,2}(\.\d{1,2})?$/;
/** Like DECIMAL_12_2 but must contain a nonzero digit: "0" and "0.00" are rejected. */
const DECIMAL_12_2_POSITIVE = /^(?=.*[1-9])\d{1,10}(\.\d{1,2})?$/;

/** Upper bounds for the optional earn limits (see CoinRule.minPurchaseEtb etc.). */
export const MAX_COINS_PER_TRANSACTION = 1_000_000;
export const MAX_WALLET_BALANCE = 10_000_000;
/** Redeem-activation threshold is a balance ceiling, so it shares the wallet bound. */
export const MAX_REDEEM_ACTIVATION_COINS = 10_000_000;

/** POST /businesses/:businessId/coin-rules */
export class CreateCoinRuleInput {
  @ApiProperty({ example: '100.00', description: 'ETB needed for one coin (> 0).' })
  @Matches(DECIMAL_12_2, { message: 'etbPerCoin must be a decimal like 100 or 100.50' })
  etbPerCoin!: string;

  @ApiPropertyOptional({ example: '1.00', description: 'Base multiplier when no campaign is active.' })
  @IsOptional()
  @Matches(DECIMAL_4_2, { message: 'bonusMultiplier must be a decimal like 1 or 1.50' })
  bonusMultiplier?: string;

  @ApiPropertyOptional({ example: 365, description: '0 = coins never expire.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  coinExpiryDays?: number;

  @ApiPropertyOptional({ example: 1000, description: '0 = no daily limit.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  dailyLimitPerCustomer?: number;

  @ApiPropertyOptional({
    type: String,
    example: '500.00',
    description: 'Minimum ETB purchase for a sale to earn coins (empty = no minimum).',
    nullable: true,
  })
  @IsOptional()
  @Matches(DECIMAL_12_2_POSITIVE, {
    message: 'minPurchaseEtb must be a positive decimal like 500 or 500.50',
  })
  minPurchaseEtb?: string | null;

  @ApiPropertyOptional({
    type: Number,
    example: 100,
    description: `Cap on coins awarded in one earn, 1..${MAX_COINS_PER_TRANSACTION} (empty = no cap).`,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_COINS_PER_TRANSACTION)
  maxCoinsPerTransaction?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 500,
    description: `Cap on the client's coin balance at this business, 1..${MAX_WALLET_BALANCE} (empty = no cap).`,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_WALLET_BALANCE)
  maxWalletBalance?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 1000,
    description:
      'Coins a wallet must reach before it can redeem (sticky once reached). 1..' +
      MAX_REDEEM_ACTIVATION_COINS +
      ' (empty = no threshold).',
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_REDEEM_ACTIVATION_COINS)
  redeemActivationCoins?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 10,
    description: `Welcome coins automatically awarded when a client joins for the first time (0 = none).`,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_COINS_PER_TRANSACTION)
  joinBonusCoins?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/** PATCH /businesses/:businessId/coin-rules/:ruleId */
export class UpdateCoinRuleInput {
  @ApiPropertyOptional({ example: '120.00' })
  @IsOptional()
  @Matches(DECIMAL_12_2, { message: 'etbPerCoin must be a decimal like 100 or 100.50' })
  etbPerCoin?: string;

  @ApiPropertyOptional({ example: '1.25' })
  @IsOptional()
  @Matches(DECIMAL_4_2, { message: 'bonusMultiplier must be a decimal like 1 or 1.50' })
  bonusMultiplier?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  coinExpiryDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  dailyLimitPerCustomer?: number;

  @ApiPropertyOptional({
    type: String,
    example: '500.00',
    description: 'Minimum ETB purchase for a sale to earn coins (null = no minimum).',
    nullable: true,
  })
  @IsOptional()
  @Matches(DECIMAL_12_2_POSITIVE, {
    message: 'minPurchaseEtb must be a positive decimal like 500 or 500.50',
  })
  minPurchaseEtb?: string | null;

  @ApiPropertyOptional({
    type: Number,
    example: 100,
    description: `Cap on coins awarded in one earn, 1..${MAX_COINS_PER_TRANSACTION} (null = no cap).`,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_COINS_PER_TRANSACTION)
  maxCoinsPerTransaction?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 500,
    description: `Cap on the client's coin balance at this business, 1..${MAX_WALLET_BALANCE} (null = no cap).`,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_WALLET_BALANCE)
  maxWalletBalance?: number | null;

  @ApiPropertyOptional({
    type: Number,
    example: 1000,
    description:
      'Coins a wallet must reach before it can redeem (sticky once reached). 1..' +
      MAX_REDEEM_ACTIVATION_COINS +
      ' (null = no threshold).',
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_REDEEM_ACTIVATION_COINS)
  redeemActivationCoins?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
