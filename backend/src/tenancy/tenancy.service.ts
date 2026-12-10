import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { apiError } from '../common/api-error.js';

/**
 * Single place that decides whether a user may act for a business
 * (CLAUDE.md rule 6, tenant isolation).
 *
 * `TenantGuard` calls this for every request carrying a `businessId`; services
 * call it before scoping any query by `business_id`, so a missing guard can
 * never widen access.
 */
@Injectable()
export class TenancyService {
  constructor(private readonly prisma: PrismaService) {}

  /** True when `user` may read/write data of `businessId`. Never throws 403. */
  async canAccessBusiness(user: AuthUser, businessId: string): Promise<boolean> {
    if (user.role === 'SUPER_ADMIN') return true;

    if (user.role === 'OWNER') {
      const business = await this.prisma.business.findFirst({
        where: { id: businessId },
        select: { ownerId: true },
      });
      return business?.ownerId === user.sub;
    }

    if (user.role === 'STAFF') {
      // One staff user, one business: the `staff` row is the whole authority.
      const staff = await this.prisma.staff.findFirst({
        where: { businessId, userId: user.sub, status: 'ACTIVE' },
        select: { id: true },
      });
      return staff !== null;
    }

    // CLIENT: business-scoped resources are owner/staff territory. Clients only
    // ever see their own rows, addressed by their own user id.
    return false;
  }

  /** Throwing variant: 404 when the business does not exist, 403 when it does. */
  async assertBusinessAccess(user: AuthUser, businessId: string): Promise<void> {
    if (await this.canAccessBusiness(user, businessId)) return;

    const exists = await this.prisma.business.findFirst({
      where: { id: businessId },
      select: { id: true },
    });
    if (!exists) {
      throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
    }

    throw apiError(403, 'TENANT_ISOLATION', 'You do not have access to this business.');
  }
}
