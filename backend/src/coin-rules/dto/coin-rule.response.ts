import { ApiProperty } from '@nestjs/swagger';
import type { CoinRule } from '../../generated/prisma/client.js';

export class CoinRuleResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({ example: '100.00' }) etbPerCoin!: string;
  @ApiProperty({ example: '1.00' }) bonusMultiplier!: string;
  @ApiProperty({ example: 365, description: '0 = never expires.' }) coinExpiryDays!: number;
  @ApiProperty({ example: 1000, description: '0 = no limit.' }) dailyLimitPerCustomer!: number;
  @ApiProperty() active!: boolean;
  @ApiProperty() createdAt!: string;
}

export function toCoinRuleResponse(rule: CoinRule): CoinRuleResponse {
  return {
    id: rule.id,
    businessId: rule.businessId,
    etbPerCoin: rule.etbPerCoin.toString(),
    bonusMultiplier: rule.bonusMultiplier.toString(),
    coinExpiryDays: rule.coinExpiryDays,
    dailyLimitPerCustomer: rule.dailyLimitPerCustomer,
    active: rule.active,
    createdAt: rule.createdAt.toISOString(),
  };
}
