import { Injectable, Logger } from '@nestjs/common';
import type { SmsProvider } from './sms.provider.js';

/**
 * Development SMS provider: prints the message to the logs so the OTP flow can
 * be exercised without a gateway.
 *
 * The phone number is masked (CLAUDE.md: never log full phone numbers) and the
 * body — which contains the code — is only printed outside production.
 */
@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  private readonly logger = new Logger('ConsoleSms');

  async send(to: string, message: string): Promise<void> {
    const production = process.env.NODE_ENV === 'production';

    if (production) {
      this.logger.warn(
        `SMS_PROVIDER=console in production — message for ${maskPhone(to)} was NOT delivered.`,
      );
      return;
    }

    this.logger.log(`[dev SMS] to ${maskPhone(to)} :: ${message}`);
  }
}

/** `+251911123456` → `+2519****56`. */
function maskPhone(phone: string): string {
  if (phone.length < 8) return '***';
  return `${phone.slice(0, 5)}****${phone.slice(-2)}`;
}
