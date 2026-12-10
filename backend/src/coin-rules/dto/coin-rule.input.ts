import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Matches, Min } from 'class-validator';

const DECIMAL_12_2 = /^\d{1,10}(\.\d{1,2})?$/;
const DECIMAL_4_2 = /^\d{1,2}(\.\d{1,2})?$/;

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

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
