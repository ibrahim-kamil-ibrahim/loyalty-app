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
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { SelectFsOrderInput } from './dto/fs-order.dto.js';
import {
  CreateSmsReviewInput,
  IgnorePaymentInput,
  IngestPaymentInput,
  LinkPaymentCandidateInput,
  MatchPaymentInput,
  PaymentIngestResponse,
  PaymentPayerAliasResponse,
  PaymentDeviceResponse,
  PaymentQuery,
  PaymentResponse,
  PaymentRewardResponse,
  PaymentSettingsResponse,
  ProcessPaymentInput,
  ReceivingAccountInput,
  RegisterPaymentDeviceInput,
  ReceivingAccountResponse,
  UpdateReceivingAccountInput,
  ResolveSmsReviewInput,
  ReversePaymentInput,
  ScanPaymentInput,
  ScanPaymentResponse,
  SmsReviewListResponse,
  SmsReviewResponse,
  UpdatePaymentSettingsInput,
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

  @Post('devices')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentDeviceResponse })
  registerDevice(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: RegisterPaymentDeviceInput,
  ): Promise<PaymentDeviceResponse> {
    return this.payments.registerOwnerDevice(requireUser(request), businessId, input);
  }

  @Get('summary')
  @Roles(Role.OWNER)
  summary(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.summary(requireUser(request), businessId);
  }

  @Get('settings')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentSettingsResponse })
  settings(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.getSettings(requireUser(request), businessId);
  }

  @Patch('settings')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentSettingsResponse })
  updateSettings(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: UpdatePaymentSettingsInput,
  ) {
    return this.payments.updateSettings(requireUser(request), businessId, input);
  }

  @Get('payer-aliases')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Learned payer-name aliases for this business.' })
  payerAliases(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.listPayerAliases(requireUser(request), businessId);
  }

  @Delete('payer-aliases/:aliasId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Learned payer-name alias removed.' })
  removePayerAlias(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('aliasId', ParseUUIDPipe) aliasId: string,
  ) {
    return this.payments.removePayerAlias(requireUser(request), businessId, aliasId);
  }

  @Get('receiving-accounts')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [ReceivingAccountResponse] })
  receivingAccounts(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.listReceivingAccounts(requireUser(request), businessId);
  }

  @Post('receiving-accounts')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: ReceivingAccountResponse })
  createReceivingAccount(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: ReceivingAccountInput,
  ) {
    return this.payments.createReceivingAccount(requireUser(request), businessId, input);
  }

  @Patch('receiving-accounts/:accountId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: ReceivingAccountResponse })
  updateReceivingAccount(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() input: UpdateReceivingAccountInput,
  ) {
    return this.payments.updateReceivingAccount(requireUser(request), businessId, accountId, input);
  }

  @Delete('receiving-accounts/:accountId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Receiving account removed.' })
  removeReceivingAccount(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.payments.removeReceivingAccount(requireUser(request), businessId, accountId);
  }

  @Get('sms-reviews')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: SmsReviewListResponse })
  smsReviews(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query('status') status?: string,
  ) {
    return this.payments.listSmsReviews(requireUser(request), businessId, status);
  }

  @Post('sms-reviews')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: SmsReviewResponse })
  createSmsReview(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateSmsReviewInput,
  ) {
    return this.payments.createSmsReview(requireUser(request), businessId, input);
  }

  @Patch('sms-reviews/:reviewId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: SmsReviewResponse })
  resolveSmsReview(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('reviewId', ParseUUIDPipe) reviewId: string,
    @Body() input: ResolveSmsReviewInput,
  ) {
    return this.payments.resolveSmsReview(requireUser(request), businessId, reviewId, input);
  }

  @Post('scan')
  @Roles(Role.OWNER, Role.STAFF)
  @ApiOkResponse({ type: ScanPaymentResponse })
  scanPayment(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: ScanPaymentInput,
  ) {
    return this.payments.scanPayment(requireUser(request), businessId, input);
  }

  @Get('scans')
  @Roles(Role.OWNER, Role.STAFF)
  @ApiOkResponse({ description: 'Owner sees all scans; staff sees only their own scans.' })
  scanList(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
  ) {
    return this.payments.listScanPayments(requireUser(request), businessId);
  }

  @Get('scans/:paymentId')
  @Roles(Role.OWNER, Role.STAFF)
  @ApiOkResponse({ type: PaymentResponse })
  scanDetail(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.getScanPayment(requireUser(request), businessId, paymentId);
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

  @Post(':paymentId/fs-order')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: PaymentResponse,
    description: 'Selects an existing FS No record, validates it, and triggers automatic reward when complete.',
  })
  selectFsOrder(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: SelectFsOrderInput,
  ): Promise<PaymentResponse> {
    return this.payments.selectFsOrder(requireUser(request), businessId, paymentId, input.fsOrderId);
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
    @Body() input: ProcessPaymentInput,
  ) {
    return this.payments.process(requireUser(request), businessId, paymentId, input ?? {});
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

  @Post(':paymentId/reverse')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  reverse(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: ReversePaymentInput,
  ) {
    return this.payments.reverseReward(requireUser(request), businessId, paymentId, input);
  }

  @Post(':paymentId/link-candidate')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  linkCandidate(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() input: LinkPaymentCandidateInput,
  ) {
    return this.payments.linkCandidate(requireUser(request), businessId, paymentId, input);
  }

  @Post(':paymentId/approve-staff-earn')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: PaymentResponse })
  approveStaffEarn(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.payments.approveStaffEarn(requireUser(request), businessId, paymentId);
  }
}
