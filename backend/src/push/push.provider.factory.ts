import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ConsolePushProvider } from './console-push.provider.js';
import { FirebasePushProvider } from './firebase-push.provider.js';
import type { PushProvider } from './push.provider.js';

/** Minimal config surface so the factory is testable without a Nest container. */
type ConfigLike = Pick<ConfigService, 'get'>;

/** Fields `cert()` needs to build a service-account credential. */
const REQUIRED_SERVICE_ACCOUNT_FIELDS = ['project_id', 'client_email', 'private_key'] as const;

function isValidServiceAccount(json: string): boolean {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    return REQUIRED_SERVICE_ACCOUNT_FIELDS.every(
      (field) => typeof parsed[field] === 'string' && (parsed[field] as string).length > 0,
    );
  } catch {
    return false;
  }
}

/**
 * Picks the push transport from configuration (docs/fcm.md), in order:
 *
 *  1. `FCM_SERVICE_ACCOUNT_JSON` — service-account JSON as one line.
 *  2. `GOOGLE_APPLICATION_CREDENTIALS` — path to the JSON file (ADC).
 *  3. `FCM_PROJECT_ID` alone — workload identity / emulator.
 *
 * With none of them the console provider keeps development quiet. Present but
 * unusable credentials (malformed JSON, missing fields) also fall back to the
 * console provider with an error log instead of failing every send at runtime;
 * the JSON itself is never logged.
 */
export function createPushProvider(config: ConfigLike): PushProvider {
  const credentialsJson = config.get<string>('FCM_SERVICE_ACCOUNT_JSON');
  const projectId = config.get<string>('FCM_PROJECT_ID');
  const hasAdc = Boolean(config.get<string>('GOOGLE_APPLICATION_CREDENTIALS'));

  if (!credentialsJson && !projectId && !hasAdc) {
    return new ConsolePushProvider();
  }

  if (credentialsJson && !isValidServiceAccount(credentialsJson)) {
    new Logger('PushModule').error(
      'FCM_SERVICE_ACCOUNT_JSON is not a valid service-account JSON (needs project_id, ' +
        'client_email, private_key); falling back to the console provider.',
    );
    return new ConsolePushProvider();
  }

  return new FirebasePushProvider(credentialsJson, projectId);
}
