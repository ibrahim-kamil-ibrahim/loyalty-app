import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeviceController } from './device.controller.js';
import { PUSH_PROVIDER, type PushProvider } from './push.provider.js';
import { createPushProvider } from './push.provider.factory.js';
import { PushService } from './push.service.js';

/**
 * Push notifications.
 *
 * FCM is used when credentials are configured; otherwise the console provider
 * keeps development quiet (same pattern as SMS). Credentials:
 * FCM_SERVICE_ACCOUNT_JSON (JSON string), GOOGLE_APPLICATION_CREDENTIALS
 * (path) or FCM_PROJECT_ID — selection lives in createPushProvider().
 */
@Global()
@Module({
  controllers: [DeviceController],
  providers: [
    PushService,
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): PushProvider => createPushProvider(config),
    },
  ],
  exports: [PushService],
})
export class PushModule {}
