import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FraudFlagQuery, ResolveFraudFlagInput } from './dto/fraud-flag.input.js';
import {
  toFraudFlagResponse,
  type FraudFlagResponse,
} from './dto/fraud-flag.response.js';

@Injectable()
export class FraudFlagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: FraudFlagQuery): Promise<Page<FraudFlagResponse>> {
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.fraudFlag.findMany({
      where: {
        ...(query.type ? { type: query.type } : {}),
        ...(query.businessId ? { businessId: query.businessId } : {}),
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.resolved === 'true'
          ? { resolvedAt: { not: null } }
          : query.resolved === 'false'
            ? { resolvedAt: null }
            : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, toFraudFlagResponse) as Page<FraudFlagResponse>;
  }

  async resolve(
    admin: AuthUser,
    flagId: string,
    input: ResolveFraudFlagInput,
  ): Promise<FraudFlagResponse> {
    const existing = await this.prisma.fraudFlag.findUnique({
      where: { id: flagId },
      select: { id: true, resolvedAt: true },
    });
    if (!existing) throw apiError(404, 'FRAUD_FLAG_NOT_FOUND', 'Fraud flag not found.');
    if (existing.resolvedAt) {
      throw apiError(409, 'FRAUD_FLAG_ALREADY_RESOLVED', 'This flag is already resolved.');
    }

    const flag = await this.prisma.fraudFlag.update({
      where: { id: flagId },
      data: {
        resolvedAt: new Date(),
        resolvedBy: admin.sub,
        resolution: input.resolution ?? null,
      },
    });

    this.audit.record({
      actorId: admin.sub,
      action: 'fraud_flag.resolved',
      entity: 'fraud_flag',
      entityId: flagId,
      metadata: { type: flag.type, businessId: flag.businessId, resolution: input.resolution },
    });

    return toFraudFlagResponse(flag);
  }
}
