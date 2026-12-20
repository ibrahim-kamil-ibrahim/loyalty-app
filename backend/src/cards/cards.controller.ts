import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { requireUser } from '../coin-engine/client.controller.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import { CardsService } from './cards.service.js';
import {
  AssignCardInput,
  AssignCardResponse,
  GenerateCardsInput,
  PhysicalCardResponse,
  TransferCoinsInput,
  TransferCoinsResponse,
  UpdateCardStatusInput,
} from './dto/cards.dto.js';

@ApiTags('cards')
@Controller()
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  @Post('admin/businesses/:businessId/cards/generate')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  generate(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: GenerateCardsInput,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.generateBatch(requireUser(request), businessId, input);
  }

  @Get('admin/businesses/:businessId/cards')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  listForAdmin(
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.listForAdmin(businessId);
  }

  @Get('businesses/:businessId/cards')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [PhysicalCardResponse] })
  listForOwner(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<PhysicalCardResponse[]> {
    return this.cards.listForOwner(requireUser(request), businessId);
  }

  @Post('businesses/:businessId/cards/assign')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: AssignCardResponse })
  assign(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: AssignCardInput,
  ): Promise<AssignCardResponse> {
    return this.cards.assignCard(requireUser(request), businessId, input);
  }

  @Patch('businesses/:businessId/cards/:cardId/status')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ type: PhysicalCardResponse })
  updateStatus(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('cardId', ParseUUIDPipe) cardId: string,
    @Body() input: UpdateCardStatusInput,
  ): Promise<PhysicalCardResponse> {
    return this.cards.updateStatus(requireUser(request), businessId, cardId, input);
  }

  @Post('client/transfers')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ type: TransferCoinsResponse })
  transfer(
    @Req() request: AuthenticatedRequest,
    @Body() input: TransferCoinsInput,
  ): Promise<TransferCoinsResponse> {
    return this.cards.transferCoins(requireUser(request), input);
  }
}
