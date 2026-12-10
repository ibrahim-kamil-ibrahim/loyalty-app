import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import {
  CreateSubscriptionInput,
  UpdateSubscriptionInput,
} from './dto/subscription.input.js';
import { SubscriptionResponse } from './dto/subscription.response.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** Super admin: subscription plan per business. */
@ApiTags('admin-subscriptions')
@Controller()
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get('admin/businesses/:businessId/subscriptions')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [SubscriptionResponse] })
  list(@Param('businessId', ParseUUIDPipe) businessId: string): Promise<SubscriptionResponse[]> {
    return this.subscriptions.list(businessId);
  }

  @Get('businesses/:businessId/subscriptions')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [SubscriptionResponse], description: 'Own business only.' })
  listForOwner(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<SubscriptionResponse[]> {
    return this.subscriptions.listForOwner(requireUser(request), businessId);
  }

  @Post('admin/businesses/:businessId/subscriptions')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: SubscriptionResponse })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateSubscriptionInput,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.create(requireUser(request), businessId, input);
  }

  @Patch('admin/subscriptions/:subscriptionId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: SubscriptionResponse })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('subscriptionId', ParseUUIDPipe) subscriptionId: string,
    @Body() input: UpdateSubscriptionInput,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.update(requireUser(request), subscriptionId, input);
  }
}
