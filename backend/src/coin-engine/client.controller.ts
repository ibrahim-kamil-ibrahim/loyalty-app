import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest, AuthUser } from '../common/auth.types.js';
import { ClientQrService } from './client-qr.service.js';
import {
  ClientQrResponse,
  RedemptionRequestResponse,
} from './dto/coin-engine.responses.js';
import { RedemptionRequestInput } from './dto/redemption.input.js';
import { RedemptionService } from './redemption.service.js';

/** Endpoints used by the client app (CLIENT role only). */
@ApiTags('client')
@Controller('client')
export class ClientController {
  constructor(
    private readonly qr: ClientQrService,
    private readonly redemptions: RedemptionService,
  ) {}

  @Get('qr')
  @Roles(Role.CLIENT)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOkResponse({ type: ClientQrResponse, description: 'Signed identity QR token, valid 2 minutes.' })
  qrCode(@Req() request: AuthenticatedRequest): ClientQrResponse {
    return this.qr.issue(requireUser(request));
  }

  @Post('redemptions')
  @Roles(Role.CLIENT)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: RedemptionRequestResponse,
    description: 'PENDING redemption with a single-use code valid 5 minutes. No coins are deducted yet.',
  })
  requestRedemption(
    @Req() request: AuthenticatedRequest,
    @Body() input: RedemptionRequestInput,
  ): Promise<RedemptionRequestResponse> {
    return this.redemptions.request(requireUser(request), input);
  }
}

export function requireUser(request: AuthenticatedRequest): AuthUser {
  if (!request.user) {
    // Unreachable behind JwtAuthGuard; keeps the type honest.
    throw new Error('request has no authenticated user');
  }
  return request.user;
}
