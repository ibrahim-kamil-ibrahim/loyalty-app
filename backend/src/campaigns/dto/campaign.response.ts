import { ApiProperty } from '@nestjs/swagger';
import type { Campaign, CampaignStatus, CampaignType } from '../../generated/prisma/client.js';

export class CampaignResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({ enum: ['MULTIPLIER', 'BONUS_COINS'] }) type!: CampaignType;
  @ApiProperty({ example: '1.50' }) multiplier!: string;
  @ApiProperty() startsAt!: string;
  @ApiProperty() endsAt!: string;
  @ApiProperty({ enum: ['DRAFT', 'ACTIVE', 'ENDED'] }) status!: CampaignStatus;
  @ApiProperty() createdAt!: string;
}

export function toCampaignResponse(campaign: Campaign): CampaignResponse {
  return {
    id: campaign.id,
    businessId: campaign.businessId,
    type: campaign.type,
    multiplier: campaign.multiplier.toString(),
    startsAt: campaign.startsAt.toISOString(),
    endsAt: campaign.endsAt.toISOString(),
    status: campaign.status,
    createdAt: campaign.createdAt.toISOString(),
  };
}
