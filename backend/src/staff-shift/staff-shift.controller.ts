import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import {
  RedemptionLookupQuery,
  RedemptionLookupResponse,
  StaffShiftQuery,
  StaffShiftResponse,
} from './dto/staff-shift.dto.js';
import { StaffShiftService } from './staff-shift.service.js';

/** Staff shell reads: today's shift and the redemption preview. */
@ApiTags('staff-shift')
@Controller('staff')
export class StaffShiftController {
  constructor(private readonly staffShift: StaffShiftService) {}

  @Get('shift')
  @Roles(Role.STAFF)
  @ApiOkResponse({ type: StaffShiftResponse, description: 'Business, coin rule, today totals, my transactions.' })
  shift(
    @Req() request: AuthenticatedRequest,
    @Query() query: StaffShiftQuery,
  ): Promise<StaffShiftResponse> {
    return this.staffShift.shift(requireUser(request), query);
  }

  @Get('redemptions/lookup')
  @Roles(Role.STAFF)
  @ApiOkResponse({ type: RedemptionLookupResponse, description: 'Details of a code before confirming.' })
  lookup(
    @Req() request: AuthenticatedRequest,
    @Query() query: RedemptionLookupQuery,
  ): Promise<RedemptionLookupResponse> {
    return this.staffShift.lookupRedemption(requireUser(request), query.code);
  }

  @Get('services')
  @Roles(Role.STAFF)
  @ApiOkResponse({ description: 'Active services for the staff member’s business.' })
  services(@Req() request: AuthenticatedRequest) {
    return this.staffShift.services(requireUser(request));
  }
}
