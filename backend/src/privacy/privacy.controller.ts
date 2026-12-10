import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { DeleteAccountInput } from './dto/delete-account.input.js';
import { PrivacyService } from './privacy.service.js';

/** Self-service account deletion (any signed-in role). */
@ApiTags('privacy')
@Controller('me')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    description:
      'Account anonymized: personal data erased, sessions revoked, pseudonymous ledger retained.',
  })
  deleteAccount(
    @Req() request: AuthenticatedRequest,
    @Body() input: DeleteAccountInput,
  ): Promise<{ deleted: true }> {
    return this.privacy.deleteAccount(requireUser(request), input);
  }
}
