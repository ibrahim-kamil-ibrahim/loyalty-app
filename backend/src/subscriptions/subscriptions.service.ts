import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  CreateSubscriptionInput,
  UpdateSubscriptionInput,
} from './dto/subscription.input.js';
import {
  toSubscriptionResponse,
  type SubscriptionResponse,
} from './dto/subscription.response.js';

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tenancy: TenancyService,
  ) {}

  /** Owner read: only the subscriptions of their own business. */
  async listForOwner(user: AuthUser, businessId: string): Promise<SubscriptionResponse[]> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    return this.list(businessId);
  }

  async list(businessId: string): Promise<SubscriptionResponse[]> {
    await this.requireBusiness(businessId);

    const rows = await this.prisma.subscription.findMany({
      where: { businessId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toSubscriptionResponse);
  }

  async create(
    admin: AuthUser,
    businessId: string,
    input: CreateSubscriptionInput,
  ): Promise<SubscriptionResponse> {
    await this.requireBusiness(businessId);

    if (new Date(input.endsAt).getTime() <= new Date(input.startsAt).getTime()) {
      throw apiError(422, 'INVALID_SUBSCRIPTION_WINDOW', 'endsAt must be after startsAt.');
    }

    const subscription = await this.prisma.subscription.create({
      data: {
        businessId,
        plan: input.plan,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        status: 'ACTIVE',
      },
    });

    this.audit.record({
      actorId: admin.sub,
      action: 'subscription.created',
      entity: 'subscription',
      entityId: subscription.id,
      metadata: { businessId, plan: subscription.plan },
    });

    return toSubscriptionResponse(subscription);
  }

  async update(
    admin: AuthUser,
    subscriptionId: string,
    input: UpdateSubscriptionInput,
  ): Promise<SubscriptionResponse> {
    const existing = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { id: true, businessId: true },
    });
    if (!existing) throw apiError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found.');

    const subscription = await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: {
        ...(input.plan ? { plan: input.plan } : {}),
        ...(input.endsAt ? { endsAt: new Date(input.endsAt) } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });

    this.audit.record({
      actorId: admin.sub,
      action: 'subscription.updated',
      entity: 'subscription',
      entityId: subscriptionId,
      metadata: { businessId: existing.businessId, fields: Object.keys(input) },
    });

    return toSubscriptionResponse(subscription);
  }

  private async requireBusiness(businessId: string): Promise<void> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { id: true },
    });
    if (!business) throw apiError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
  }
}
