import { Global, Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module.js';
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
 * The legacy SMS ingest endpoint routes through PaymentsService so no SMS can
 * write ledger rows directly.
 */
@Global()
@Module({
  imports: [PaymentsModule],
  controllers: [SmsController, SmsIngestController],
  providers: [SmsService],
  exports: [SmsService],
})
export class SmsModule {}
