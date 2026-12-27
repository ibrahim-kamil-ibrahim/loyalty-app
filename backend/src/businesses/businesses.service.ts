import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import { normalizeBusinessPrefix } from '../common/customer-code.js';
import { normalizeBusinessCategory } from '../common/categories.js';
import type { AuthUser } from '../common/auth.types.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type { AdminBusinessQuery } from './dto/admin-business.query.js';
import { toBusinessResponse, type BusinessResponse } from './dto/business.response.js';
import type { RegisterBusinessInput } from './dto/register-business.input.js';
import type { UpdateBusinessInput } from './dto/update-business.input.js';

@Injectable()
export class BusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
  ) {}

  /** Owner view of their business. Tenant check in the service, not just the guard. */
  async getForOwner(user: AuthUser, businessId: string): Promise<BusinessResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const business = await this.prisma.business.findUnique({ where: { id: businessId } });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    return toBusinessResponse(business);
  }

  /** Owner edits profile fields. Status stays a super-admin concern. */
  async updateProfile(
    user: AuthUser,
    businessId: string,
    input: UpdateBusinessInput,
  ): Promise<BusinessResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    const data = this.withNormalizedCategory(input);

    const business = await this.prisma.business
      .update({ where: { id: businessId }, data: data })
      .catch(() => null);
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');

    this.audit.record({
      actorId: user.sub,
      action: 'business.updated',
      entity: 'business',
      entityId: businessId,
      metadata: { fields: Object.keys(input) },
    });

    return toBusinessResponse(business);
  }

  /** Super admin registers a business for an existing owner (starts PENDING). */
  async register(admin: AuthUser, input: RegisterBusinessInput): Promise<BusinessResponse> {
    const owner = await this.prisma.user.findUnique({
      where: { id: input.ownerId },
      select: { role: true, status: true },
    });
    if (!owner || owner.role !== 'OWNER' || owner.status !== 'ACTIVE') {
      throw apiError(
        422,
        'OWNER_NOT_AVAILABLE',
        'ownerId must belong to an active user with role OWNER.',
      );
    }

    const normalized = this.withNormalizedCategory(input);
    const { ownerId, customerIdPrefix, ...profile } = normalized;
    const business = await this.prisma.business.create({
      data: {
        ...profile,
        ownerId,
        customerIdPrefix: normalizeBusinessPrefix(customerIdPrefix, input.name),
        status: 'PENDING',
      },
    });

    this.audit.record({
      actorId: admin.sub,
      action: 'business.registered',
      entity: 'business',
      entityId: business.id,
      metadata: { ownerId },
    });

    return toBusinessResponse(business);
  }

  async approve(admin: AuthUser, businessId: string): Promise<BusinessResponse> {
    return this.setStatus(admin, businessId, 'ACTIVE', 'business.approved');
  }

  async suspend(admin: AuthUser, businessId: string): Promise<BusinessResponse> {
    return this.setStatus(admin, businessId, 'SUSPENDED', 'business.suspended');
  }

  /** Super admin edits any business profile field (status has its own actions). */
  async adminUpdate(
    admin: AuthUser,
    businessId: string,
    input: UpdateBusinessInput,
  ): Promise<BusinessResponse> {
    const data = this.withNormalizedCategory(input);
    const business = await this.prisma.business
      .update({ where: { id: businessId }, data })
      .catch(() => null);
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');

    this.audit.record({
      actorId: admin.sub,
      action: 'business.admin_updated',
      entity: 'business',
      entityId: businessId,
      metadata: { fields: Object.keys(input) },
    });

    return toBusinessResponse(business);
  }

  /**
   * Super admin deletes a business along with its redemptions, transactions,
   * wallets, and other business-scoped records.
   */
  async adminRemove(admin: AuthUser, businessId: string): Promise<void> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true, name: true },
    });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');

    const { deletedRedemptions, deletedTransactions } = await this.prisma.$transaction(
      async (tx) => {
        const redemptions = await tx.redemption.deleteMany({ where: { businessId } });
        const transactions = await tx.transaction.deleteMany({ where: { businessId } });
        await tx.business.delete({ where: { id: businessId } });
        return {
          deletedRedemptions: redemptions.count,
          deletedTransactions: transactions.count,
        };
      },
    );

    this.audit.record({
      actorId: admin.sub,
      action: 'business.deleted',
      entity: 'business',
      entityId: businessId,
      metadata: {
        name: business.name,
        deletedTransactions,
        deletedRedemptions,
      },
    });
  }

  async list(query: AdminBusinessQuery): Promise<Page<BusinessResponse>> {
    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.business.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: 'insensitive' } },
                { city: { contains: query.search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, toBusinessResponse) as Page<BusinessResponse>;
  }

  private withNormalizedCategory<T extends { category?: string }>(input: T): T {
    if (input.category === undefined) return input;
    const category = normalizeBusinessCategory(input.category);
    if (!category) {
      throw apiError(
        400,
        'INVALID_CATEGORY',
        `category must be one of: hotel, restaurant, cafe, shop, other.`,
      );
    }
    return { ...input, category };
  }

  private async setStatus(
    admin: AuthUser,
    businessId: string,
    status: 'ACTIVE' | 'SUSPENDED',
    action: string,
  ): Promise<BusinessResponse> {
    const business = await this.prisma.business
      .update({ where: { id: businessId }, data: { status } })
      .catch(() => null);
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');

    this.audit.record({
      actorId: admin.sub,
      action,
      entity: 'business',
      entityId: businessId,
      metadata: { status },
    });

    return toBusinessResponse(business);
  }
}
