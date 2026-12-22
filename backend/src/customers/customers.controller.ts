import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { CustomersService } from './customers.service.js';
import {
  ActivateWalletInput,
  AddCustomerInput,
  CustomerQuery,
  SmsOptOutInput,
} from './dto/customer.query.js';

/** Owner: who has joined the business, with their balance. */
@ApiTags('customers')
@Controller('businesses/:businessId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Cursor-paginated customers with balances.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: CustomerQuery,
  ) {
    return this.customers.list(requireUser(request), businessId, query);
  }

  @Post()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Pre-registers a customer by phone number without OTP.' })
  addCustomer(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: AddCustomerInput,
  ) {
    return this.customers.addCustomer(requireUser(request), businessId, input);
  }

  @Get('analytics')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Customer analytics summary for the business.' })
  analytics(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.customers.analytics(requireUser(request), businessId);
  }

  /**
   * Manually mark one customer's wallet redeem-active. Sets activatedAt, writes
   * no ledger row, requires a reason, and is audit-logged + tenant-checked.
   */
  @Post(':customerId/activate-wallet')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'The updated customer wallet state.' })
  activateWallet(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body() input: ActivateWalletInput,
  ) {
    return this.customers.activateWallet(requireUser(request), businessId, customerId, input);
  }

  @Post(':customerId/sms-opt-out')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Updates SMS opt-out preference for this customer.' })
  setSmsOptOut(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Body() input: SmsOptOutInput,
  ) {
    return this.customers.setSmsOptOut(requireUser(request), businessId, customerId, input);
  }
}
