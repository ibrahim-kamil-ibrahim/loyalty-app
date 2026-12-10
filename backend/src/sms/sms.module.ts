import { Global, Module } from '@nestjs/common';
import { SmsController } from './sms.controller.js';
import { SmsService } from './sms.service.js';

/**
 * SMS delivery (GeezSMS) shared by the OTP flow and notification events.
 *
 * Global like `PushModule`/`AuditModule` so feature modules can call
 * `SmsService` without re-importing it. Configuration is read once from:
 * SMS_ENABLED, SMS_PROVIDER, GEEZSMS_TOKEN, GEEZSMS_SENDER,
 * GEEZSMS_SHORTCODE_ID.
 */
@Global()
@Module({
  controllers: [SmsController],
  providers: [SmsService],
  exports: [SmsService],
})
export class SmsModule {}
