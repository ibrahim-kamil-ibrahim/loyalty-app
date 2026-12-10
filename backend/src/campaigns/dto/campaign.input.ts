import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/dto/pagination.query.js';
import { CampaignStatus, CampaignType } from '../../generated/prisma/client.js';

const DECIMAL_4_2 = /^\d{1,2}(\.\d{1,2})?$/;

/** POST /businesses/:businessId/campaigns */
export class CreateCampaignInput {
  @ApiProperty({ enum: CampaignType, example: CampaignType.MULTIPLIER })
  @IsEnum(CampaignType)
  type!: CampaignType;

  @ApiProperty({ example: '1.50', description: 'Earn multiplier, e.g. 1.50 = +50%.' })
  @Matches(DECIMAL_4_2, { message: 'multiplier must be a decimal like 1 or 1.50' })
  multiplier!: string;

  @ApiProperty({ example: '2026-12-01T00:00:00.000Z' })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ example: '2026-12-31T23:59:59.000Z' })
  @IsDateString()
  endsAt!: string;

  @ApiPropertyOptional({ enum: CampaignStatus, default: CampaignStatus.DRAFT })
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;
}

/** PATCH /businesses/:businessId/campaigns/:campaignId */
export class UpdateCampaignInput {
  @ApiPropertyOptional({ enum: CampaignType })
  @IsOptional()
  @IsEnum(CampaignType)
  type?: CampaignType;

  @ApiPropertyOptional({ example: '1.25' })
  @IsOptional()
  @Matches(DECIMAL_4_2, { message: 'multiplier must be a decimal like 1 or 1.50' })
  multiplier?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({ enum: CampaignStatus })
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;
}

/** GET /businesses/:businessId/campaigns */
export class CampaignQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CampaignStatus })
  @IsOptional()
  @IsEnum(CampaignStatus)
  status?: CampaignStatus;

  @ApiPropertyOptional({ enum: CampaignType })
  @IsOptional()
  @IsEnum(CampaignType)
  type?: CampaignType;
}
