import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CoinRule } from '../../generated/prisma/client.js';

export class CoinRuleResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({ example: '100.00' }) etbPerCoin!: string;
  @ApiProperty({ example: '1.00' }) bonusMultiplier!: string;
  @ApiProperty({ example: 365, description: '0 = never expires.' }) coinExpiryDays!: number;
  @ApiProperty({ example: 1000, description: '0 = no limit.' }) dailyLimitPerCustomer!: number;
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
  @ApiPropertyOptional({
    type: Number,
    example: 1000,
    description: 'Coins a wallet must reach before it can redeem (sticky); null = no threshold.',
    nullable: true,
  })
  redeemActivationCoins!: number | null;
  @ApiProperty({ example: 10, description: 'Welcome coins awarded once on first join (0 = none).' })
  joinBonusCoins!: number;
  @ApiProperty() active!: boolean;
  @ApiProperty() createdAt!: string;
}

/** Numeric settings captured in coin_rule.created/updated audit metadata. */
export function coinRuleLimitSnapshot(rule: CoinRule) {
  return {
    etbPerCoin: rule.etbPerCoin.toString(),
    bonusMultiplier: rule.bonusMultiplier.toString(),
    coinExpiryDays: rule.coinExpiryDays,
    dailyLimitPerCustomer: rule.dailyLimitPerCustomer,
    minPurchaseEtb: rule.minPurchaseEtb?.toString() ?? null,
    maxCoinsPerTransaction: rule.maxCoinsPerTransaction,
    maxWalletBalance: rule.maxWalletBalance,
    redeemActivationCoins: rule.redeemActivationCoins,
    joinBonusCoins: rule.joinBonusCoins,
  };
}

export function toCoinRuleResponse(rule: CoinRule): CoinRuleResponse {
  return {
    id: rule.id,
    businessId: rule.businessId,
    etbPerCoin: rule.etbPerCoin.toString(),
    bonusMultiplier: rule.bonusMultiplier.toString(),
    coinExpiryDays: rule.coinExpiryDays,
    dailyLimitPerCustomer: rule.dailyLimitPerCustomer,
    minPurchaseEtb: rule.minPurchaseEtb?.toString() ?? null,
    maxCoinsPerTransaction: rule.maxCoinsPerTransaction,
    maxWalletBalance: rule.maxWalletBalance,
    redeemActivationCoins: rule.redeemActivationCoins,
    joinBonusCoins: rule.joinBonusCoins,
    active: rule.active,
    createdAt: rule.createdAt.toISOString(),
  };
}
