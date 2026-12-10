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
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { PaginationQuery } from '../common/dto/pagination.query.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { CreateStaffInput, UpdateStaffStatusInput } from './dto/staff.input.js';
import { CreatedStaffResponse, StaffResponse } from './dto/staff.response.js';
import { StaffManagementService } from './staff-management.service.js';

/** Owner: onboard and deactivate staff for their business. */
@ApiTags('staff-management')
@Controller('businesses/:businessId/staff')
export class StaffManagementController {
  constructor(private readonly staff: StaffManagementService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ description: 'Cursor-paginated staff of this business.' })
  list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: PaginationQuery,
  ) {
    return this.staff.list(requireUser(request), businessId, query.cursor, query.limit);
  }

  @Post()
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: CreatedStaffResponse,
    description: 'User (STAFF) + staff row created; temporaryPassword returned once.',
  })
  create(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Body() input: CreateStaffInput,
  ): Promise<CreatedStaffResponse> {
    return this.staff.create(requireUser(request), businessId, input);
  }

  @Patch(':staffId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: StaffResponse, description: 'ACTIVE or SUSPENDED.' })
  setStatus(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() input: UpdateStaffStatusInput,
  ): Promise<StaffResponse> {
    return this.staff.setStatus(requireUser(request), businessId, staffId, input);
  }

  @Post(':staffId/reset-password')
  @Roles(Role.OWNER)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'New temporary password (shown once).' })
  resetPassword(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Param('staffId', ParseUUIDPipe) staffId: string,
  ): Promise<{ temporaryPassword: string }> {
    return this.staff.resetPassword(requireUser(request), businessId, staffId);
  }
}
