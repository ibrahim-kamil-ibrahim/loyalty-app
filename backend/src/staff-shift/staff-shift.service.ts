import { Injectable } from '@nestjs/common';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
} from '../common/pagination.js';
import { startOfDayAddis } from '../coin-engine/addis-time.js';
import { requireStaffBinding } from '../coin-engine/staff-binding.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  RedemptionLookupResponse,
  StaffShiftQuery,
  StaffShiftResponse,
} from './dto/staff-shift.dto.js';

/**
 * Read side of the staff shell: today's shift totals + ledger for the staff
 * member's own business, and the pre-confirm preview of a redemption code.
 */
@Injectable()
export class StaffShiftService {
  constructor(private readonly prisma: PrismaService) {}

  async shift(user: AuthUser, query: StaffShiftQuery): Promise<StaffShiftResponse> {
    const binding = await requireStaffBinding(this.prisma, user);

    const business = await this.prisma.business.findUnique({
      where: { id: binding.businessId },
      select: { id: true, name: true, city: true, status: true },
    });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');

    const coinRule = await this.prisma.coinRule.findUnique({
      where: { businessId: binding.businessId },
      select: {
        etbPerCoin: true,
        bonusMultiplier: true,
        coinExpiryDays: true,
        dailyLimitPerCustomer: true,
        minPurchaseEtb: true,
        maxCoinsPerTransaction: true,
        maxWalletBalance: true,
        active: true,
      },
    });

    const start = startOfDayAddis(new Date());
    const end = new Date(start.getTime() + 86_400_000);
    const today = { businessId: binding.businessId, staffId: user.sub, createdAt: { gte: start, lt: end } };

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const [earn, redeem, rows] = await Promise.all([
      this.prisma.transaction.aggregate({
        _sum: { coins: true },
        _count: { _all: true },
        where: { ...today, type: 'EARN' },
      }),
      this.prisma.transaction.aggregate({
        _sum: { coins: true },
        _count: { _all: true },
        where: { ...today, type: 'REDEEM' },
      }),
      this.prisma.transaction.findMany({
        where: { ...today, ...cursorWhere(cursor) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { customer: { select: { id: true, phone: true } } },
      }),
    ]);

    const page = toPage(rows, limit, (row) => ({
      id: row.id,
      type: row.type,
      coins: row.coins,
      amountEtb: row.amountEtb?.toString() ?? null,
      customerId: row.customer.id,
      customerPhone: row.customer.phone,
      createdAt: row.createdAt.toISOString(),
    })) as { data: StaffShiftResponse['transactions']; nextCursor: string | null };

    const earnedCoins = earn._sum.coins ?? 0;
    const redeemedCoins = -(redeem._sum.coins ?? 0);

    return {
      business,
      coinRule: coinRule
        ? {
            etbPerCoin: coinRule.etbPerCoin.toString(),
            bonusMultiplier: coinRule.bonusMultiplier.toString(),
            coinExpiryDays: coinRule.coinExpiryDays,
            dailyLimitPerCustomer: coinRule.dailyLimitPerCustomer,
            minPurchaseEtb: coinRule.minPurchaseEtb?.toString() ?? null,
            maxCoinsPerTransaction: coinRule.maxCoinsPerTransaction,
            maxWalletBalance: coinRule.maxWalletBalance,
            active: coinRule.active,
          }
        : null,
      totals: {
        earnedCoins,
        redeemedCoins,
        earnCount: earn._count._all,
        redeemCount: redeem._count._all,
        netCoins: earnedCoins - redeemedCoins,
      },
      transactions: page.data,
      nextCursor: page.nextCursor,
    };
  }

  /** What the confirm screen shows before the staff commits the redeem. */
  async lookupRedemption(user: AuthUser, code: string): Promise<RedemptionLookupResponse> {
    const binding = await requireStaffBinding(this.prisma, user);

    const redemption = await this.prisma.redemption.findUnique({
      where: { code },
      include: {
        service: { select: { name: true } },
        customer: { select: { id: true, phone: true } },
      },
    });
    if (!redemption) {
      throw apiError(404, 'REDEMPTION_NOT_FOUND', 'Redemption code not found.');
    }
    if (redemption.businessId !== binding.businessId) {
      throw apiError(403, 'TENANT_ISOLATION', 'This redemption belongs to another business.');
    }

    const [rule, wallet] = await Promise.all([
      this.prisma.coinRule.findUnique({
        where: { businessId: redemption.businessId },
        select: { redeemActivationCoins: true },
      }),
      this.prisma.coinWallet.findUnique({
        where: {
          customerId_businessId: {
            customerId: redemption.customerId,
            businessId: redemption.businessId,
          },
        },
        select: { balance: true, activatedAt: true },
      }),
    ]);

    const threshold = rule?.redeemActivationCoins ?? null;
    const balance = wallet?.balance ?? 0;
    const locked = threshold != null && wallet?.activatedAt == null && balance < threshold;
    const coinsNeeded = locked ? Math.max(0, threshold - balance) : null;

    return {
      code: redemption.code,
      status: redemption.status,
      serviceName: redemption.service.name,
      priceCoins: redemption.priceCoins,
      expiresAt: redemption.expiresAt.toISOString(),
      customerId: redemption.customer.id,
      customerPhone: redemption.customer.phone,
      businessId: redemption.businessId,
      locked,
      coinsNeeded,
    };
  }

  async services(user: AuthUser) {
    const binding = await requireStaffBinding(this.prisma, user);
    return this.prisma.service.findMany({
      where: { businessId: binding.businessId, status: 'ACTIVE' },
      orderBy: [{ priceCoins: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        businessId: true,
        name: true,
        description: true,
        priceCoins: true,
        stock: true,
      },
    });
  }
}
