import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from './client.controller.js';
import { EarnResponse, RedemptionConfirmResponse } from './dto/coin-engine.responses.js';
import { EarnInput } from './dto/earn.input.js';
import { RedemptionConfirmInput } from './dto/redemption.input.js';
import { EarnService } from './earn.service.js';
import { RedemptionService } from './redemption.service.js';

/** Endpoints used by the staff app (STAFF role only). */
@ApiTags('staff')
@Controller('staff')
export class StaffController {
  constructor(
    private readonly earn: EarnService,
    private readonly redemptions: RedemptionService,
  ) {}

  @Post('earn')
  @Roles(Role.STAFF)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: EarnResponse, description: 'Coins awarded; server-computed.' })
  award(
    @Req() request: AuthenticatedRequest,
    @Body() input: EarnInput,
  ): Promise<EarnResponse> {
    return this.earn.earn(requireUser(request), input);
  }

  @Post('redemptions/confirm')
  @Roles(Role.STAFF)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: RedemptionConfirmResponse, description: 'Code redeemed; coins deducted.' })
  confirm(
    @Req() request: AuthenticatedRequest,
    @Body() input: RedemptionConfirmInput,
  ): Promise<RedemptionConfirmResponse> {
    return this.redemptions.confirm(requireUser(request), input);
  }
}
