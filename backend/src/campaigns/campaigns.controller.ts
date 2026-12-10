import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { CampaignsService } from './campaigns.service.js';
import {
  CampaignQuery,
  CreateCampaignInput,
  UpdateCampaignInput,
} from './dto/campaign.input.js';
import { CampaignResponse } from './dto/campaign.response.js';

/** Owner: manage their business's campaigns (earn multipliers). */
@ApiTags('campaigns')
@Controller('businesses/:businessId/campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Cursor-paginated campaigns.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: CampaignQuery,
  ) {
    return this.campaigns.list(requireUser(request), businessId, query);
  }

  @Post()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: CampaignResponse })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateCampaignInput,
  ): Promise<CampaignResponse> {
    return this.campaigns.create(requireUser(request), businessId, input);
  }

  @Patch(':campaignId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: CampaignResponse })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Body() input: UpdateCampaignInput,
  ): Promise<CampaignResponse> {
    return this.campaigns.update(requireUser(request), businessId, campaignId, input);
  }

  @Delete(':campaignId')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
  ): Promise<void> {
    await this.campaigns.remove(requireUser(request), businessId, campaignId);
  }
}
