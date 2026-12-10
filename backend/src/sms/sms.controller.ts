import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SendTestSmsInput } from './dto/send-test-sms.input.js';
import { SmsSendResponse } from './dto/sms.response.js';
import { SmsService } from './sms.service.js';

/**
 * Operator-only SMS diagnostics.
 *
 * The route is rate-limited by the global throttler and restricted to the
 * Super Admin: an open SMS endpoint would be an SMS-pumping target.
 */
@ApiTags('sms')
@Controller('sms')
export class SmsController {
  constructor(private readonly sms: SmsService) {}

  @Post('test')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SmsSendResponse })
  async test(@Body() input: SendTestSmsInput): Promise<SmsSendResponse> {
    const result = await this.sms.sendSMS(
      input.phone,
      input.message ?? 'Loyalty SMS test',
    );

    return {
      status: result.status,
      chunks: result.chunks,
      reason: result.reason,
      error: result.error,
    };
  }
}
