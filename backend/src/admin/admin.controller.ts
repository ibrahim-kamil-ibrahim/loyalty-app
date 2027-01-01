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
  Res,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { FsOrdersService } from '../payments/fs-orders.service.js';
import { PaymentEvidenceService } from '../payments/payment-evidence.service.js';
import { UpdateFsOrderInput } from '../payments/dto/fs-order.dto.js';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { AdminService } from './admin.service.js';
import {
  AdminCreateFsOrderInput,
  AdminCustomerQuery,
  AdminFsOrderQuery,
  AdminImportFsOrdersInput,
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
  constructor(
    private readonly admin: AdminService,
    private readonly paymentEvidence: PaymentEvidenceService,
    private readonly fsOrders: FsOrdersService,
  ) {}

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
    @Query('evidenceStatus') evidenceStatus?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.admin.ebirrPayments({
      tab,
      status,
      evidenceStatus,
      search,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('ebirr-payments/:paymentId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'EBirr payment detail with optional SMS evidence and audit history.' })
  ebirrPaymentDetail(@Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.admin.ebirrPaymentDetail(paymentId);
  }

  @Get('telebirr-payments/summary')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Telebirr automatic verification and reward monitoring summary.' })
  telebirrSummary() {
    return this.admin.ebirrSummary('telebirr');
  }

  @Get('telebirr-payments')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated Telebirr payment monitoring list.' })
  telebirrPayments(
    @Query('tab') tab?: string,
    @Query('status') status?: string,
    @Query('evidenceStatus') evidenceStatus?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.admin.ebirrPayments({
      tab,
      status,
      evidenceStatus,
      search,
      cursor,
      limit: limit ? Number(limit) : undefined,
      providerId: 'telebirr',
    });
  }

  @Get('telebirr-payments/:paymentId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Telebirr payment detail with optional SMS evidence and audit history.' })
  telebirrPaymentDetail(@Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.admin.ebirrPaymentDetail(paymentId, 'telebirr');
  }

  @Get('fs-orders')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Search/filter FS No records across businesses.' })
  adminFsOrders(@Query() query: AdminFsOrderQuery) {
    return this.admin.listFsOrders(query);
  }

  @Post('fs-orders')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOkResponse({ description: 'Creates an FS No record for a business.' })
  createAdminFsOrder(
    @Req() request: AuthenticatedRequest,
    @Body() input: AdminCreateFsOrderInput,
  ) {
    return this.fsOrders.create(requireUser(request), input.businessId, input);
  }

  @Post('fs-orders/import')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Idempotent import/upsert of FS No records.' })
  importAdminFsOrders(
    @Req() request: AuthenticatedRequest,
    @Body() input: AdminImportFsOrdersInput,
  ) {
    return this.fsOrders.importOrders(requireUser(request), input.businessId, input);
  }

  @Get('fs-orders/:orderId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'FS No detail with linked payment and audit history.' })
  async adminFsOrderDetail(
    @Req() request: AuthenticatedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    const row = await this.admin.fsOrderBusinessId(orderId);
    return this.fsOrders.get(requireUser(request), row, orderId);
  }

  @Patch('fs-orders/:orderId')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Updates/activates/deactivates an FS No record.' })
  async updateAdminFsOrder(
    @Req() request: AuthenticatedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: UpdateFsOrderInput,
  ) {
    const businessId = await this.admin.fsOrderBusinessId(orderId);
    return this.fsOrders.update(requireUser(request), businessId, orderId, input);
  }

  @Get('payment-evidence/:evidenceId/image')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Authenticated private customer screenshot evidence image.' })
  async evidenceImage(
    @Param('evidenceId', ParseUUIDPipe) evidenceId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const image = await this.paymentEvidence.getImageForAdmin(evidenceId);
    response.setHeader('Content-Type', image.mimeType);
    response.setHeader('Content-Length', String(image.size));
    response.setHeader('Content-Disposition', `inline; filename="${image.filename}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(createReadStream(image.streamPath));
  }
}
