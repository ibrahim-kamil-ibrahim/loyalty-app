import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../common/auth.types.js';
import { toCsvDocument } from '../common/csv.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { TransactionQuery } from './dto/transaction.query.js';
import type { TransactionResponse } from './dto/transaction.response.js';

const CSV_ROW_LIMIT = 10_000;

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
  ) {}

  async list(
    user: AuthUser,
    businessId: string,
    query: TransactionQuery,
  ): Promise<Page<TransactionResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.transaction.findMany({
      where: { ...this.where(businessId, query), ...cursorWhere(cursor) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        customer: { select: { id: true, phone: true } },
        staff: { select: { id: true, phone: true } },
      },
    });

    return toPage(rows, limit, (row) => ({
      id: row.id,
      type: row.type,
      coins: row.coins,
      amountEtb: row.amountEtb?.toString() ?? null,
      customer: row.customer,
      staff: row.staff,
      referenceId: row.referenceId,
      createdAt: row.createdAt.toISOString(),
    })) as Page<TransactionResponse>;
  }

  /** CSV of every row matching the filters (no pagination, capped). */
  async exportCsv(user: AuthUser, businessId: string, query: TransactionQuery): Promise<string> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const rows = await this.prisma.transaction.findMany({
      where: this.where(businessId, query),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CSV_ROW_LIMIT,
      include: {
        customer: { select: { phone: true } },
        staff: { select: { phone: true } },
      },
    });

    return toCsvDocument([
      [
        'id',
        'type',
        'coins',
        'amount_etb',
        'customer_phone',
        'staff_phone',
        'reference_id',
        'created_at',
      ],
      ...rows.map((row) => [
        row.id,
        row.type,
        row.coins,
        row.amountEtb?.toString() ?? '',
        row.customer.phone,
        row.staff?.phone ?? '',
        row.referenceId ?? '',
        row.createdAt.toISOString(),
      ]),
    ]);
  }

  private where(businessId: string, query: TransactionQuery): Record<string, unknown> {
    return {
      businessId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.staffId ? { staffId: query.staffId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
  }
}
