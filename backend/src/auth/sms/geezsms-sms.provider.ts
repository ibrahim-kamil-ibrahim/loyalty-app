import { SmsService } from '../../sms/sms.service.js';
import type { SmsProvider } from './sms.provider.js';

/**
 * GeezSMS-backed sender used when `SMS_PROVIDER=geezsms`.
 *
 * Delivery is best-effort: `SmsService.sendSMS` logs provider failures and
 * returns a result instead of throwing, so an OTP request never fails because
 * the gateway is down (same rule as push notifications).
 */
export class GeezSmsProvider implements SmsProvider {
  constructor(private readonly sms: SmsService) {}

  async send(to: string, message: string): Promise<void> {
    await this.sms.sendSMS(to, message);
  }
}
