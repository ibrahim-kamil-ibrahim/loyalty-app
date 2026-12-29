import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import {
  cursorWhere,
  decodeCursor,
  pageSize,
  toPage,
  type Page,
} from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PushService } from '../push/push.service.js';
import { formatCampaignSms } from '../sms/sms-templates.js';
import { TenancyService } from '../tenancy/tenancy.service.js';
import type {
  CampaignQuery,
  CreateCampaignInput,
  UpdateCampaignInput,
} from './dto/campaign.input.js';
import { toCampaignResponse, type CampaignResponse } from './dto/campaign.response.js';

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenancy: TenancyService,
    private readonly audit: AuditService,
    private readonly push: PushService,
  ) {}

  async list(
    user: AuthUser,
    businessId: string,
    query: CampaignQuery,
  ): Promise<Page<CampaignResponse>> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const limit = pageSize(query.limit);
    const cursor = query.cursor ? decodeCursor(query.cursor) : undefined;

    const rows = await this.prisma.campaign.findMany({
      where: {
        businessId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...cursorWhere(cursor),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return toPage(rows, limit, toCampaignResponse) as Page<CampaignResponse>;
  }

  async create(
    user: AuthUser,
    businessId: string,
    input: CreateCampaignInput,
  ): Promise<CampaignResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);
    this.validate(input.multiplier, input.startsAt, input.endsAt);

    const campaign = await this.prisma.campaign.create({
      data: {
        businessId,
        type: input.type,
        multiplier: input.multiplier,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        status: input.status ?? 'DRAFT',
      },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'campaign.created',
      entity: 'campaign',
      entityId: campaign.id,
      metadata: { businessId, type: campaign.type, multiplier: campaign.multiplier.toString() },
    });

    // Announce an already-active campaign to the business's customers.
    if (campaign.status === 'ACTIVE') {
      const [business, customers] = await Promise.all([
        this.prisma.business.findUnique({ where: { id: businessId }, select: { name: true } }),
        this.prisma.coinWallet.findMany({ where: { businessId }, select: { customerId: true } }),
      ]);
      void this.push.notifyUsers(
        customers.map((customer) => customer.customerId),
        {
          title: 'New campaign',
          body: `A new bonus campaign is live at ${business?.name ?? 'a business you follow'}.`,
          data: { type: 'campaign', businessId },
          sms: formatCampaignSms({ businessName: business?.name }),
        },
      );
    }

    return toCampaignResponse(campaign);
  }

  async update(
    user: AuthUser,
    businessId: string,
    campaignId: string,
    input: UpdateCampaignInput,
  ): Promise<CampaignResponse> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const existing = await this.prisma.campaign.findFirst({
      where: { id: campaignId, businessId },
    });
    if (!existing) throw apiError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found for this business.');

    this.validate(
      input.multiplier ?? existing.multiplier.toString(),
      input.startsAt ?? existing.startsAt.toISOString(),
      input.endsAt ?? existing.endsAt.toISOString(),
    );

    const campaign = await this.prisma.campaign.update({
      where: { id: campaignId },
      data: {
        ...(input.type ? { type: input.type } : {}),
        ...(input.multiplier ? { multiplier: input.multiplier } : {}),
        ...(input.startsAt ? { startsAt: new Date(input.startsAt) } : {}),
        ...(input.endsAt ? { endsAt: new Date(input.endsAt) } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });

    this.audit.record({
      actorId: user.sub,
      action: 'campaign.updated',
      entity: 'campaign',
      entityId: campaignId,
      metadata: { businessId, fields: Object.keys(input) },
    });

    return toCampaignResponse(campaign);
  }

  async remove(user: AuthUser, businessId: string, campaignId: string): Promise<void> {
    await this.tenancy.assertBusinessAccess(user, businessId);

    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, businessId },
      select: { id: true },
    });
    if (!campaign) throw apiError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found for this business.');

    await this.prisma.campaign.delete({ where: { id: campaignId } });

    this.audit.record({
      actorId: user.sub,
      action: 'campaign.deleted',
      entity: 'campaign',
      entityId: campaignId,
      metadata: { businessId },
    });
  }

  private validate(multiplier: string, startsAt: string, endsAt: string): void {
    if (decimalToScaled(multiplier, 2) <= 0n) {
      throw apiError(422, 'INVALID_MULTIPLIER', 'Multiplier must be greater than zero.');
    }
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      throw apiError(422, 'INVALID_CAMPAIGN_WINDOW', 'endsAt must be after startsAt.');
    }
  }
}
