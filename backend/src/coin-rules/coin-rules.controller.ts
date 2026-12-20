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
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { CoinRulesService } from './coin-rules.service.js';
import { CreateCoinRuleInput, UpdateCoinRuleInput } from './dto/coin-rule.input.js';
import { CoinRuleResponse } from './dto/coin-rule.response.js';

/** Owner: manage the coin rule of their business. */
@ApiTags('coin-rules')
@Controller('businesses/:businessId/coin-rules')
export class CoinRulesController {
  constructor(private readonly coinRules: CoinRulesService) {}

  @Get()
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ type: [CoinRuleResponse] })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<CoinRuleResponse[]> {
    return this.coinRules.list(requireUser(request), businessId);
  }

  @Post()
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: CoinRuleResponse })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateCoinRuleInput,
  ): Promise<CoinRuleResponse> {
    return this.coinRules.create(requireUser(request), businessId, input);
  }

  @Patch(':ruleId')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ type: CoinRuleResponse })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() input: UpdateCoinRuleInput,
  ): Promise<CoinRuleResponse> {
    return this.coinRules.update(requireUser(request), businessId, ruleId, input);
  }

  @Delete(':ruleId')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
  ): Promise<void> {
    await this.coinRules.remove(requireUser(request), businessId, ruleId);
  }
}
