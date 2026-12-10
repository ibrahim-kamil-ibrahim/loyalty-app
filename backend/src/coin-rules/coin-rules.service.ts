import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { CreateCoinRuleInput, UpdateCoinRuleInput } from './dto/coin-rule.input.js';
import { toCoinRuleResponse, type CoinRuleResponse } from './dto/coin-rule.response.js';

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
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'coin_rule.created',
      entity: 'coin_rule',
      entityId: rule.id,
      metadata: { businessId, etbPerCoin: input.etbPerCoin },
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
    await this.requireRule(businessId, ruleId);

    const rule = await this.prisma.coinRule.update({ where: { id: ruleId }, data: input });

    this.audit.record({
      actorId: user.sub,
      action: 'coin_rule.updated',
      entity: 'coin_rule',
      entityId: ruleId,
      metadata: { businessId, fields: Object.keys(input) },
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

  private async requireRule(businessId: string, ruleId: string): Promise<void> {
    const rule = await this.prisma.coinRule.findFirst({
      where: { id: ruleId, businessId },
      select: { id: true },
    });
    if (!rule) throw apiError(404, 'COIN_RULE_NOT_FOUND', 'Coin rule not found for this business.');
  }
}
