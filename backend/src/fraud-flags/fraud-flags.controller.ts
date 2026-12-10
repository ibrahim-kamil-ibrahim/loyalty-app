import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { FraudFlagQuery, ResolveFraudFlagInput } from './dto/fraud-flag.input.js';
import { FraudFlagResponse } from './dto/fraud-flag.response.js';
import { FraudFlagsService } from './fraud-flags.service.js';

/** Super admin: review and resolve advisory fraud flags. */
@ApiTags('admin-fraud-flags')
@Controller('admin/fraud-flags')
export class FraudFlagsController {
  constructor(private readonly fraudFlags: FraudFlagsService) {}

  @Get()
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ description: 'Cursor-paginated fraud flags (newest first).' })
  list(@Query() query: FraudFlagQuery) {
    return this.fraudFlags.list(query);
  }

  @Patch(':flagId/resolve')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: FraudFlagResponse })
  resolve(
    @Req() request: AuthenticatedRequest,
    @Param('flagId', ParseUUIDPipe) flagId: string,
    @Body() input: ResolveFraudFlagInput,
  ): Promise<FraudFlagResponse> {
    return this.fraudFlags.resolve(requireUser(request), flagId, input);
  }
}
