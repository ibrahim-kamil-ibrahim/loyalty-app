import { Controller, Get, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { AuthService } from './auth.service.js';
import { MeResponse } from './dto/user.response.js';

/**
 * GET /me — the authenticated caller's profile. Any role may call it; the
 * guard derives the user from the token, never from the query string.
 */
@ApiTags('me')
@Controller('me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @ApiOkResponse({ type: MeResponse })
  me(@Req() request: AuthenticatedRequest): Promise<MeResponse> {
    if (!request.user) {
      // Unreachable behind JwtAuthGuard; keeps the type honest.
      throw new Error('request has no authenticated user');
    }
    return this.auth.me(request.user.sub);
  }
}
