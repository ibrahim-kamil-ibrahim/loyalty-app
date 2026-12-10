import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { BusinessesService } from './businesses.service.js';
import { AdminBusinessQuery } from './dto/admin-business.query.js';
import { BusinessResponse } from './dto/business.response.js';
import { RegisterBusinessInput } from './dto/register-business.input.js';

/** Super admin: register, approve, suspend and browse businesses. */
@ApiTags('admin-businesses')
@Controller('admin/businesses')
export class AdminBusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: BusinessResponse, description: 'Business registered as PENDING.' })
  register(
    @Req() request: AuthenticatedRequest,
    @Body() input: RegisterBusinessInput,
  ): Promise<BusinessResponse> {
    return this.businesses.register(requireUser(request), input);
  }

  @Get()
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated list of all businesses.' })
  list(@Query() query: AdminBusinessQuery) {
    return this.businesses.list(query);
  }

  @Post(':businessId/approve')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BusinessResponse })
  approve(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<BusinessResponse> {
    return this.businesses.approve(requireUser(request), businessId);
  }

  @Post(':businessId/suspend')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: BusinessResponse })
  suspend(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<BusinessResponse> {
    return this.businesses.suspend(requireUser(request), businessId);
  }
}
