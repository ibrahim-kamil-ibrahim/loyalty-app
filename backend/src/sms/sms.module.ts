import { Global, Module } from '@nestjs/common';
import { SmsController } from './sms.controller.js';
import { SmsIngestController } from './sms.ingest.controller.js';
import { SmsService } from './sms.service.js';

/**
 * SMS delivery (GeezSMS) shared by the OTP flow and notification events.
 *
 * Global like `PushModule`/`AuditModule` so feature modules can call
 * `SmsService` without re-importing it. Configuration is read once from:
 * SMS_ENABLED, SMS_PROVIDER, GEEZSMS_TOKEN, GEEZSMS_SENDER,
 * GEEZSMS_SHORTCODE_ID.
 *
 * Ingest endpoint for owner payment SMS auto-award is also part of this module
 * so the SmsService (and its Prisma tenant) is available for coin awards.
 */
@Global()
@Module({
  controllers: [SmsController, SmsIngestController],
  providers: [SmsService],
  exports: [SmsService],
})
export class SmsModule {}
