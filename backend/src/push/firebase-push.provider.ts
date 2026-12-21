import { Logger } from '@nestjs/common';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type AppOptions,
} from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { PushMessage, PushProvider, PushSendResult } from './push.provider.js';

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

/**
 * Android notification channel the app creates at startup (keep in sync with
 * `PushService.channelId` in the mobile app). Background/terminated display
 * posts to this channel instead of the SDK's unnamed fallback.
 */
export const ANDROID_NOTIFICATION_CHANNEL_ID = 'loyalty_updates';

/**
 * Firebase Cloud Messaging transport.
 *
 * Credentials, in order of preference:
 *  - `FCM_SERVICE_ACCOUNT_JSON` (the service-account JSON as a string)
 *  - `GOOGLE_APPLICATION_CREDENTIALS` (path to the JSON, via applicationDefault)
 *  - `FCM_PROJECT_ID` alone (workload identity / emulator).
 */
export class FirebasePushProvider implements PushProvider {
  readonly name = 'firebase';
  private readonly logger = new Logger(FirebasePushProvider.name);
  private app: App | null = null;

  constructor(private readonly credentialsJson?: string, private readonly projectId?: string) {}

  private ensureApp(): App {
    if (this.app) return this.app;

    const options: AppOptions = this.credentialsJson
      ? (() => {
          const account = JSON.parse(this.credentialsJson) as ServiceAccount;
          return {
            credential: cert({
              projectId: account.project_id,
              clientEmail: account.client_email,
              privateKey: account.private_key,
            }),
            projectId: account.project_id,
          };
        })()
      : { credential: applicationDefault(), projectId: this.projectId };

    this.app = getApps()[0] ?? initializeApp(options);
    return this.app;
  }

  async send(messages: PushMessage[]): Promise<PushSendResult> {
    if (messages.length === 0) return { invalidTokens: [] };

    const messaging = getMessaging(this.ensureApp());
    const invalidTokens: string[] = [];

    // FCM caps a multicast at 500 tokens.
    for (let offset = 0; offset < messages.length; offset += 500) {
      const batch = messages.slice(offset, offset + 500);
      const result = await messaging.sendEach(
        batch.map((message) => ({
          token: message.token,
          notification: { title: message.title, body: message.body },
          data: message.data,
          android: { notification: { channelId: ANDROID_NOTIFICATION_CHANNEL_ID } },
        })),
      );

      result.responses.forEach((response, index) => {
        if (response.error && DEAD_TOKEN_CODES.has(response.error.code)) {
          invalidTokens.push(batch[index].token);
        } else if (response.error) {
          this.logger.warn(`push failed: ${response.error.code}`);
        }
      });
    }

    return { invalidTokens };
  }
}
