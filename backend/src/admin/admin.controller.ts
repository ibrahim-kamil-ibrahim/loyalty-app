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
import { AdminService } from './admin.service.js';
import {
  AdminCustomerQuery,
  AuditLogQuery,
  BroadcastNotificationInput,
  RegisterCustomerInput,
  RegisterOwnerInput,
  UpdateOwnerInput,
} from './dto/admin.input.js';
import {
  AdminStatsResponse,
  BroadcastResponse,
  OwnerCreatedResponse,
  TemporaryPasswordResponse,
} from './dto/admin.response.js';
import { UserResponse } from '../auth/dto/user.response.js';

/** Super admin: platform-wide views. */
@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('stats')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: AdminStatsResponse })
  stats(): Promise<AdminStatsResponse> {
    return this.admin.stats();
  }

  @Get('customers')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated client accounts with wallet totals.' })
  customers(@Query() query: AdminCustomerQuery) {
    return this.admin.customers(query);
  }

  @Get('audit-logs')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated audit trail (newest first).' })
  auditLogs(@Query() query: AuditLogQuery) {
    return this.admin.auditLogs(query);
  }

  @Post('owners')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: OwnerCreatedResponse,
    description: 'Owner account created; the generated password is returned once.',
  })
  registerOwner(
    @Req() request: AuthenticatedRequest,
    @Body() input: RegisterOwnerInput,
  ): Promise<OwnerCreatedResponse> {
    return this.admin.registerOwner(requireUser(request), input);
  }

  @Patch('owners/:ownerId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: UserResponse, description: 'Owner profile updated.' })
  updateOwner(
    @Req() request: AuthenticatedRequest,
    @Param('ownerId', ParseUUIDPipe) ownerId: string,
    @Body() input: UpdateOwnerInput,
  ): Promise<UserResponse> {
    return this.admin.updateOwner(requireUser(request), ownerId, input);
  }

  @Post('owners/:ownerId/reset-password')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: TemporaryPasswordResponse,
    description: 'New password generated and returned once.',
  })
  resetOwnerPassword(
    @Req() request: AuthenticatedRequest,
    @Param('ownerId', ParseUUIDPipe) ownerId: string,
  ): Promise<{ temporaryPassword: string }> {
    return this.admin.resetOwnerPassword(requireUser(request), ownerId);
  }

  @Delete('owners/:ownerId')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Owner deleted (none of their businesses may remain).' })
  removeOwner(
    @Req() request: AuthenticatedRequest,
    @Param('ownerId', ParseUUIDPipe) ownerId: string,
  ): Promise<void> {
    return this.admin.removeOwner(requireUser(request), ownerId);
  }

  @Post('customers')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: OwnerCreatedResponse,
    description:
      'Client account created with no password (phone + OTP sign-in); full name and email are optional.',
  })
  registerCustomer(
    @Req() request: AuthenticatedRequest,
    @Body() input: RegisterCustomerInput,
  ): Promise<OwnerCreatedResponse> {
    return this.admin.registerCustomer(requireUser(request), input);
  }

  @Patch('customers/:customerId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: UserResponse, description: 'Client profile updated.' })
  updateCustomer(
    @Req() request: AuthenticatedRequest,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body() input: UpdateOwnerInput,
  ): Promise<UserResponse> {
    return this.admin.updateCustomer(requireUser(request), customerId, input);
  }

  @Post('customers/:customerId/reset-password')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: TemporaryPasswordResponse,
    description: 'New password generated and returned once.',
  })
  resetCustomerPassword(
    @Req() request: AuthenticatedRequest,
    @Param('customerId', ParseUUIDPipe) customerId: string,
  ): Promise<{ temporaryPassword: string }> {
    return this.admin.resetCustomerPassword(requireUser(request), customerId);
  }

  @Delete('customers/:customerId')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Client deleted (no coin history may remain).' })
  removeCustomer(
    @Req() request: AuthenticatedRequest,
    @Param('customerId', ParseUUIDPipe) customerId: string,
  ): Promise<void> {
    return this.admin.removeCustomer(requireUser(request), customerId);
  }

  @Post('notifications/broadcast')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: BroadcastResponse })
  broadcast(
    @Req() request: AuthenticatedRequest,
    @Body() input: BroadcastNotificationInput,
  ): Promise<BroadcastResponse> {
    return this.admin.broadcast(requireUser(request), input);
  }

  @Get('ebirr-payments/summary')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'EBirr automatic verification and reward monitoring summary.' })
  ebirrSummary() {
    return this.admin.ebirrSummary();
  }

  @Get('ebirr-payments')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated EBirr payment monitoring list.' })
  ebirrPayments(
    @Query('tab') tab?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.admin.ebirrPayments({
      tab,
      status,
      search,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
