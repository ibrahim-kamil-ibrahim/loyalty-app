import { Injectable } from '@nestjs/common';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { ReportQuery } from './dto/report.query.js';
import type { ReportResponse, TopServiceResponse } from './dto/report.response.js';
import {
  buildReportBuckets,
  sumEtb,
  toCsv,
  totalsOf,
  type LedgerRow,
  type ReportPeriod,
} from './report-utils.js';

const DEFAULT_RANGE_DAYS = 30;
const TOP_SERVICES = 5;

export type ReportResult =
  | { kind: 'json'; report: ReportResponse }
  | { kind: 'csv'; filename: string; csv: string };

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
  ) {}

  async report(user: AuthUser, businessId: string, query: ReportQuery): Promise<ReportResult> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    return this.buildReport(businessId, query);
  }

  /** Platform-wide version for the Super Admin portal (no business scope). */
  async adminReport(query: ReportQuery): Promise<ReportResult> {
    return this.buildReport(undefined, query);
  }

  private async buildReport(
    businessId: string | undefined,
    query: ReportQuery,
  ): Promise<ReportResult> {
    const period: ReportPeriod = query.period ?? 'daily';
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - DEFAULT_RANGE_DAYS * 86_400_000);

    if (from.getTime() >= to.getTime()) {
      throw apiError(422, 'INVALID_REPORT_RANGE', 'from must be before to.');
    }

    const rows = await this.prisma.transaction.findMany({
      where: { ...(businessId ? { businessId } : {}), createdAt: { gte: from, lte: to } },
      select: {
        type: true,
        coins: true,
        customerId: true,
        createdAt: true,
        amountEtb: true,
      },
    });

    const buckets = buildReportBuckets(rows as LedgerRow[], period);
    const distinctCustomers = new Set(rows.map((row) => row.customerId)).size;
    const topServices = await this.topServices(from, to, businessId);

    const report: ReportResponse = {
      period,
      from: from.toISOString(),
      to: to.toISOString(),
      buckets,
      totals: totalsOf(
        buckets,
        distinctCustomers,
        sumEtb(rows.map((row) => ({ type: row.type, amountEtb: row.amountEtb?.toString() ?? null }))),
      ),
      topServices,
    };

    if (query.format === 'csv') {
      return {
        kind: 'csv',
        filename: `report-${period}-${report.from.slice(0, 10)}-${report.to.slice(0, 10)}.csv`,
        csv: toCsv(buckets, topServices),
      };
    }

    return { kind: 'json', report };
  }

  /** Redemptions actually used in the range, ranked by count. */
  private async topServices(
    from: Date,
    to: Date,
    businessId?: string,
  ): Promise<TopServiceResponse[]> {
    const grouped = await this.prisma.redemption.groupBy({
      by: ['serviceId'],
      where: {
        ...(businessId ? { businessId } : {}),
        status: 'USED',
        usedAt: { gte: from, lte: to },
      },
      _count: { _all: true },
      _sum: { priceCoins: true },
    });

    const ranked = grouped
      .map((row) => ({
        serviceId: row.serviceId,
        redemptions: row._count._all,
        coins: row._sum.priceCoins ?? 0,
      }))
      .sort((a, b) => b.redemptions - a.redemptions || b.coins - a.coins)
      .slice(0, TOP_SERVICES);

    if (ranked.length === 0) return [];

    const services = await this.prisma.service.findMany({
      where: { id: { in: ranked.map((row) => row.serviceId) } },
      select: { id: true, name: true },
    });
    const names = new Map(services.map((service) => [service.id, service.name]));

    return ranked.map((row) => ({
      ...row,
      name: names.get(row.serviceId) ?? '(deleted service)',
    }));
  }
}
