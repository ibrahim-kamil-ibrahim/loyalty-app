import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsolePushProvider } from './console-push.provider.js';
import { DeviceController } from './device.controller.js';
import { FirebasePushProvider } from './firebase-push.provider.js';
import { PUSH_PROVIDER, type PushProvider } from './push.provider.js';
import { PushService } from './push.service.js';

/**
 * Push notifications.
 *
 * FCM is used when credentials are configured; otherwise the console provider
 * keeps development quiet (same pattern as SMS). Credentials:
 * FCM_SERVICE_ACCOUNT_JSON (JSON string), GOOGLE_APPLICATION_CREDENTIALS
 * (path) or FCM_PROJECT_ID.
 */
@Global()
@Module({
  controllers: [DeviceController],
  providers: [
    PushService,
    {
      provide: PUSH_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): PushProvider => {
        const credentialsJson = config.get<string>('FCM_SERVICE_ACCOUNT_JSON');
        const projectId = config.get<string>('FCM_PROJECT_ID');
        const hasAdc = Boolean(config.get<string>('GOOGLE_APPLICATION_CREDENTIALS'));

        if (!credentialsJson && !projectId && !hasAdc) {
          return new ConsolePushProvider();
        }
        return new FirebasePushProvider(credentialsJson, projectId);
      },
    },
  ],
  exports: [PushService],
})
export class PushModule {}
