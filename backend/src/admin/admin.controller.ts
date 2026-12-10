import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { AdminService } from './admin.service.js';
import {
  AdminCustomerQuery,
  AuditLogQuery,
  BroadcastNotificationInput,
} from './dto/admin.input.js';
import {
  AdminStatsResponse,
  BroadcastResponse,
} from './dto/admin.response.js';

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
}
