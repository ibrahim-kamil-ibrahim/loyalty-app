import { Body, Controller, Get, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Req } from '@nestjs/common';
import { requireUser } from '../coin-engine/client.controller.js';
import { BusinessesService } from './businesses.service.js';
import { BusinessResponse } from './dto/business.response.js';
import { UpdateBusinessInput } from './dto/update-business.input.js';

/** Owner: manage their own business profile. */
@ApiTags('businesses')
@Controller('businesses')
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Get(':businessId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: BusinessResponse })
  get(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<BusinessResponse> {
    return this.businesses.getForOwner(requireUser(request), businessId);
  }

  @Patch(':businessId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: BusinessResponse, description: 'Updated profile.' })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: UpdateBusinessInput,
  ): Promise<BusinessResponse> {
    return this.businesses.updateProfile(requireUser(request), businessId, input);
  }
}
