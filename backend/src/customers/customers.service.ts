import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/auth.types.js';
import { decodeCursor, encodeCursor, pageSize, type Page } from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { CustomerQuery, CustomerWalletResponse } from './dto/customer.query.js';

/**
 * A customer "belongs" to a business when they have a `coin_wallets` row for
 * it (a join creates the wallet with balance 0). The balance column is the
 * cache; `SUM(transactions.coins)` stays authoritative.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
  ) {}

  async list(
    user: AuthUser,
    businessId: string,
    query: CustomerQuery,
  ): Promise<Page<CustomerWalletResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.coinWallet.findMany({
      where: {
        businessId,
        ...(query.search
          ? { customer: { phone: { contains: query.search, mode: 'insensitive' } } }
          : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, customerId: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { customerId: 'desc' }],
      take: limit + 1,
      include: {
        customer: { select: { id: true, phone: true, email: true, language: true } },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);

    return {
      data: items.map((row) => ({
        customer: row.customer,
        balance: row.balance,
        joinedAt: row.createdAt.toISOString(),
      })),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.customerId })
          : null,
    };
  }
}
