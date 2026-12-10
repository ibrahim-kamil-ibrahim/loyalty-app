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
  Query,
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SkipTenant } from '../common/decorators/skip-tenant.decorator.js';
import { PaginationQuery } from '../common/dto/pagination.query.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { UserResponse } from '../auth/dto/user.response.js';
import { ClientService } from './client.service.js';
import {
  ClientBusinessQuery,
  ClientCatalogQuery,
  UpdateProfileInput,
} from './dto/client.input.js';
import {
  ClientWalletResponse,
  JoinedBusinessResponse,
} from './dto/client.response.js';

/** Client app: browse, join, wallet, history, notifications, profile. */
@ApiTags('client-app')
@Controller('client')
export class ClientAppController {
  constructor(private readonly client: ClientService) {}

  @Get('businesses')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'Cursor-paginated ACTIVE businesses (search/city filters).' })
  businesses(@Query() query: ClientBusinessQuery) {
    return this.client.listBusinesses(query);
  }

  @Post('businesses/:businessId/join')
  @Roles(Role.CLIENT)
  @SkipTenant()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: JoinedBusinessResponse,
    description: 'Idempotent: joining twice returns the existing wallet.',
  })
  join(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ): Promise<JoinedBusinessResponse> {
    return this.client.joinBusiness(requireUser(request), businessId);
  }

  @Get('businesses/:businessId/services')
  @Roles(Role.CLIENT)
  @SkipTenant()
  @ApiOkResponse({ description: 'Cursor-paginated ACTIVE services of an active business.' })
  catalog(
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ClientCatalogQuery,
  ) {
    return this.client.catalog(businessId, query);
  }

  @Get('wallets')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ type: [ClientWalletResponse], description: 'Balance per joined business.' })
  wallets(@Req() request: AuthenticatedRequest): Promise<ClientWalletResponse[]> {
    return this.client.wallets(requireUser(request));
  }

  @Get('redemptions')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My redemption codes, newest first.' })
  redemptions(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.redemptions(requireUser(request), query.cursor, query.limit);
  }

  @Get('transactions')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My coin history across businesses.' })
  transactions(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.transactions(requireUser(request), query.cursor, query.limit);
  }

  @Get('notifications')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ description: 'My notifications, newest first.' })
  notifications(@Req() request: AuthenticatedRequest, @Query() query: PaginationQuery) {
    return this.client.notifications(requireUser(request), query.cursor, query.limit);
  }

  @Patch('profile')
  @Roles(Role.CLIENT)
  @ApiOkResponse({ type: UserResponse, description: 'Language / email updated.' })
  updateProfile(
    @Req() request: AuthenticatedRequest,
    @Body() input: UpdateProfileInput,
  ) {
    return this.client.updateProfile(requireUser(request), input);
  }
}
