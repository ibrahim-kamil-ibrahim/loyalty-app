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
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { Role } from '../generated/prisma/client.js';
import {
  CreateFsOrderInput,
  FsOrderQuery,
  ImportFsOrdersInput,
  UpdateFsOrderInput,
} from './dto/fs-order.dto.js';
import { FsOrdersService } from './fs-orders.service.js';

/**
 * Tenant-scoped FS No (hotel-system Order ID) registry. Owner/Admin only:
 * ordinary payment operators/staff cannot create or modify FS No records.
 */
@ApiTags('payments')
@ApiBearerAuth()
@Controller('businesses/:businessId/fs-orders')
export class FsOrdersController {
  constructor(private readonly fsOrders: FsOrdersService) {}

  @Get()
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Search/filter FS No records for this business.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: FsOrderQuery,
  ) {
    return this.fsOrders.list(requireUser(request), businessId, query ?? {});
  }

  @Get(':orderId')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'FS No record with linked payment/customer and audit history.' })
  get(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.fsOrders.get(requireUser(request), businessId, orderId);
  }

  @Post()
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOkResponse({ description: 'Creates an FS No record.' })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateFsOrderInput,
  ) {
    return this.fsOrders.create(requireUser(request), businessId, input);
  }

  @Post('import')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Idempotent import/upsert of FS No records.' })
  importOrders(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: ImportFsOrdersInput,
  ) {
    return this.fsOrders.importOrders(requireUser(request), businessId, input);
  }

  @Patch(':orderId')
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Updates/activates/deactivates an FS No record.' })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: UpdateFsOrderInput,
  ) {
    return this.fsOrders.update(requireUser(request), businessId, orderId, input);
  }
}
