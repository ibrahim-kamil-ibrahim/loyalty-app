import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import {
  IgnorePaymentInput,
  IngestPaymentInput,
  MatchPaymentInput,
  PaymentIngestResponse,
  PaymentQuery,
  PaymentResponse,
  PaymentRewardResponse,
  VerifyPaymentInput,
} from './dto/payment.dto.js';
import { PaymentsService } from './payments.service.js';

/**
 * WAFA Smart Payment Rewards — owner-scoped payment records.
 * Every route is OWNER-only and tenant-checked (TenantGuard + service).
 */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('businesses/:businessId/payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('providers')
  @Roles(Role.OWNER)
  providers() {
    return this.payments.providers();
  }

  @Get('summary')
  @Roles(Role.OWNER)
  summary(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.summary(requireUser(request), businessId);
  }

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Cursor-paginated payment inbox.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: PaymentQuery,
  ) {
    return this.payments.list(requireUser(request), businessId, query);
  }

  @Post()
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentIngestResponse })
  ingest(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: IngestPaymentInput,
  ) {
    return this.payments.ingest(requireUser(request), businessId, input);
  }

  @Get(':paymentId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  get(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.get(requireUser(request), businessId, paymentId);
  }

  @Post(':paymentId/match')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  match(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: MatchPaymentInput,
  ) {
    return this.payments.matchCustomer(requireUser(request), businessId, paymentId, input);
  }

  @Post(':paymentId/verify')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  verify(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: VerifyPaymentInput,
  ) {
    return this.payments.verify(requireUser(request), businessId, paymentId, input);
  }

  @Post(':paymentId/process')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentRewardResponse })
  process(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.process(requireUser(request), businessId, paymentId);
  }

  @Post(':paymentId/ignore')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  ignore(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: IgnorePaymentInput,
  ) {
    return this.payments.ignore(requireUser(request), businessId, paymentId, input);
  }
}
