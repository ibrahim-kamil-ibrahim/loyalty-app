import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import type { CoinRule } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import {
  MAX_COINS_PER_TRANSACTION,
  MAX_WALLET_BALANCE,
  type CreateCoinRuleInput,
  type UpdateCoinRuleInput,
} from './dto/coin-rule.input.js';
import {
  coinRuleLimitSnapshot,
  toCoinRuleResponse,
  type CoinRuleResponse,
} from './dto/coin-rule.response.js';

/** Same rule as the DTO, enforced again here for non-HTTP callers. */
const POSITIVE_DECIMAL_12_2 = /^(?=.*[1-9])\d{1,10}(\.\d{1,2})?$/;

type LimitInput = Pick<
  CreateCoinRuleInput | UpdateCoinRuleInput,
  'minPurchaseEtb' | 'maxCoinsPerTransaction' | 'maxWalletBalance'
>;

/**
 * One coin rule per business (unique `business_id`): the "CRUD" is
 * list/create/update/delete around that single row.
 */
@Injectable()
export class CoinRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, businessId: string): Promise<CoinRuleResponse[]> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const rules = await this.prisma.coinRule.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
    });
    return rules.map(toCoinRuleResponse);
  }

  async create(
    user: AuthUser,
    businessId: string,
    input: CreateCoinRuleInput,
  ): Promise<CoinRuleResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    this.assertLimits(input);

    const existing = await this.prisma.coinRule.findUnique({ where: { businessId } });
    if (existing) {
      throw apiError(409, 'COIN_RULE_EXISTS', 'This business already has a coin rule; update it instead.');
    }

    const rule = await this.prisma.coinRule.create({
      data: {
        businessId,
        etbPerCoin: input.etbPerCoin,
        ...(input.bonusMultiplier !== undefined
          ? { bonusMultiplier: input.bonusMultiplier }
          : {}),
        ...(input.coinExpiryDays !== undefined
          ? { coinExpiryDays: input.coinExpiryDays }
          : {}),
        ...(input.dailyLimitPerCustomer !== undefined
          ? { dailyLimitPerCustomer: input.dailyLimitPerCustomer }
          : {}),
        ...(input.minPurchaseEtb !== undefined
          ? { minPurchaseEtb: input.minPurchaseEtb }
          : {}),
        ...(input.maxCoinsPerTransaction !== undefined
          ? { maxCoinsPerTransaction: input.maxCoinsPerTransaction }
          : {}),
        ...(input.maxWalletBalance !== undefined
          ? { maxWalletBalance: input.maxWalletBalance }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'coin_rule.created',
      entity: 'coin_rule',
      entityId: rule.id,
      metadata: {
        businessId,
        etbPerCoin: input.etbPerCoin,
        limits: { before: null, after: coinRuleLimitSnapshot(rule) },
      },
    });

    return toCoinRuleResponse(rule);
  }

  async update(
    user: AuthUser,
    businessId: string,
    ruleId: string,
    input: UpdateCoinRuleInput,
  ): Promise<CoinRuleResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    this.assertLimits(input);
    const before = await this.requireRule(businessId, ruleId);

    const rule = await this.prisma.coinRule.update({ where: { id: ruleId }, data: input });

    this.audit.record({
      actorId: user.sub,
      action: 'coin_rule.updated',
      entity: 'coin_rule',
      entityId: ruleId,
      metadata: {
        businessId,
        fields: Object.keys(input),
        limits: {
          before: coinRuleLimitSnapshot(before),
          after: coinRuleLimitSnapshot(rule),
        },
      },
    });

    return toCoinRuleResponse(rule);
  }

  async remove(user: AuthUser, businessId: string, ruleId: string): Promise<void> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    await this.requireRule(businessId, ruleId);

    await this.prisma.coinRule.delete({ where: { id: ruleId } });

    this.audit.record({
      actorId: user.sub,
      action: 'coin_rule.deleted',
      entity: 'coin_rule',
      entityId: ruleId,
      metadata: { businessId },
    });
  }

  private assertLimits(input: LimitInput): void {
    const { minPurchaseEtb, maxCoinsPerTransaction, maxWalletBalance } = input;

    if (minPurchaseEtb != null && !POSITIVE_DECIMAL_12_2.test(minPurchaseEtb)) {
      throw apiError(
        422,
        'INVALID_COIN_LIMIT',
        'minPurchaseEtb must be a positive decimal like 500 or 500.50.',
      );
    }
    if (
      maxCoinsPerTransaction != null &&
      (!Number.isInteger(maxCoinsPerTransaction) ||
        maxCoinsPerTransaction < 1 ||
        maxCoinsPerTransaction > MAX_COINS_PER_TRANSACTION)
    ) {
      throw apiError(
        422,
        'INVALID_COIN_LIMIT',
        `maxCoinsPerTransaction must be an integer between 1 and ${MAX_COINS_PER_TRANSACTION}.`,
      );
    }
    if (
      maxWalletBalance != null &&
      (!Number.isInteger(maxWalletBalance) ||
        maxWalletBalance < 1 ||
        maxWalletBalance > MAX_WALLET_BALANCE)
    ) {
      throw apiError(
        422,
        'INVALID_COIN_LIMIT',
        `maxWalletBalance must be an integer between 1 and ${MAX_WALLET_BALANCE}.`,
      );
    }
  }

  private async requireRule(businessId: string, ruleId: string): Promise<CoinRule> {
    const rule = await this.prisma.coinRule.findFirst({
      where: { id: ruleId, businessId },
    });
    if (!rule) throw apiError(404, 'COIN_RULE_NOT_FOUND', 'Coin rule not found for this business.');
    return rule;
  }
}
